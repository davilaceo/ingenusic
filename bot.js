require('dotenv').config();

// ============================================
// 🎵 Discord Music Bot - Uso Privado (v3)
// ============================================
// Usa yt-dlp para streaming (más estable que play-dl)
//
// Comandos:
//   !play <url/búsqueda>  - Reproduce o agrega a la cola
//   !skip                 - Salta a la siguiente canción
//   !stop                 - Detiene y limpia la cola
//   !pause                - Pausa la reproducción
//   !resume               - Reanuda la reproducción
//   !queue                - Muestra la cola de reproducción
//   !np                   - Muestra la canción actual
//   !remove <número>      - Elimina una canción de la cola
//   !shuffle              - Mezcla la cola aleatoriamente
//   !loop                 - Activa/desactiva el loop de la canción actual
//   !volume <0-100>       - Ajusta el volumen
//   !leave                - Desconecta el bot del canal de voz
//   !help                 - Muestra los comandos disponibles
// ============================================

const {
  Client,
  GatewayIntentBits,
  EmbedBuilder,
} = require("discord.js");

const {
  joinVoiceChannel,
  createAudioPlayer,
  createAudioResource,
  AudioPlayerStatus,
  VoiceConnectionStatus,
  entersState,
  getVoiceConnection,
  StreamType,
} = require("@discordjs/voice");

const { spawn, execSync } = require("child_process");
const path = require("path");

// ─── Verificar dependencias del sistema ──────────────────
try {
  execSync("yt-dlp --version", { stdio: "pipe" });
  console.log("✅ yt-dlp encontrado");
} catch {
  console.error("❌ yt-dlp no está instalado.");
  console.error("   Instalalo con:  pip install yt-dlp");
  console.error("   O en Windows:   winget install yt-dlp");
  console.error("   Más info: https://github.com/yt-dlp/yt-dlp#installation");
  process.exit(1);
}

try {
  execSync("ffmpeg -version", { stdio: "pipe" });
  console.log("✅ ffmpeg encontrado");
} catch {
  console.error("❌ ffmpeg no está instalado.");
  process.exit(1);
}

// ─── Configuración ───────────────────────────────────────
const PREFIX = process.env.PREFIX || "!";
const TOKEN = process.env.DISCORD_TOKEN;

if (!TOKEN) {
  console.error("❌ Falta DISCORD_TOKEN. Configuralo en el archivo .env");
  process.exit(1);
}

// ─── Cliente de Discord ──────────────────────────────────
const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildVoiceStates,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
  ],
});

// ─── Cola de música por servidor ─────────────────────────
const queues = new Map();

function createQueue() {
  return {
    songs: [],
    player: createAudioPlayer(),
    connection: null,
    currentSong: null,
    volume: 50,
    loop: false,
    textChannel: null,
    _ytdlp: null,
    _ffmpeg: null,
  };
}

// ─── Utilidades ──────────────────────────────────────────

function formatDuration(seconds) {
  if (!seconds || isNaN(seconds)) return "En vivo";
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

function createEmbed(title, description, color = 0x5865f2) {
  return new EmbedBuilder()
    .setTitle(title)
    .setDescription(description)
    .setColor(color)
    .setTimestamp();
}

function killProcesses(queue) {
  try { queue._ytdlp?.kill(); } catch {}
  try { queue._ffmpeg?.kill(); } catch {}
  // Limpiar archivo temporal
  if (queue._currentFile) {
    try { fs.unlinkSync(queue._currentFile); } catch {}
    queue._currentFile = null;
  }
}

// ─── yt-dlp: obtener info del video ──────────────────────

function getVideoInfo(query) {
  return new Promise((resolve, reject) => {
    const isUrl = query.startsWith("http://") || query.startsWith("https://");
    const searchQuery = isUrl ? query : `ytsearch1:${query}`;

    const proc = spawn("yt-dlp", [
      "--dump-json",
      "--no-playlist",
      "--no-warnings",
      "--default-search", "ytsearch",
      searchQuery,
    ]);

    let stdout = "";
    let stderr = "";

    proc.stdout.on("data", (data) => { stdout += data.toString(); });
    proc.stderr.on("data", (data) => { stderr += data.toString(); });

    proc.on("close", (code) => {
      if (code !== 0 || !stdout.trim()) {
        return reject(new Error(stderr || "No se encontraron resultados"));
      }
      try {
        const info = JSON.parse(stdout.trim());
        resolve({
          title: info.title || "Sin título",
          url: info.webpage_url || info.original_url || query,
          duration: info.duration || 0,
          thumbnail: info.thumbnail || null,
          requestedBy: null,
        });
      } catch (e) {
        reject(new Error("Error parseando información del video"));
      }
    });

    setTimeout(() => { proc.kill(); reject(new Error("Timeout buscando el video")); }, 45000);
  });
}

function getPlaylistInfo(url) {
  return new Promise((resolve, reject) => {
    const proc = spawn("yt-dlp", [
      "--dump-json",
      "--flat-playlist",
      "--no-warnings",
      url,
    ]);

    let stdout = "";
    let stderr = "";

    proc.stdout.on("data", (data) => { stdout += data.toString(); });
    proc.stderr.on("data", (data) => { stderr += data.toString(); });

    proc.on("close", (code) => {
      if (code !== 0 || !stdout.trim()) {
        return reject(new Error(stderr || "No se pudo obtener la playlist"));
      }
      try {
        const songs = stdout.trim().split("\n").map((line) => {
          const info = JSON.parse(line);
          return {
            title: info.title || "Sin título",
            url: info.url
              ? `https://www.youtube.com/watch?v=${info.id}`
              : info.webpage_url,
            duration: info.duration || 0,
            thumbnail: info.thumbnail || null,
            requestedBy: null,
          };
        });
        resolve(songs);
      } catch (e) {
        reject(new Error("Error parseando playlist"));
      }
    });

    setTimeout(() => { proc.kill(); reject(new Error("Timeout obteniendo playlist")); }, 60000);
  });
}

// ─── yt-dlp: crear stream de audio ──────────────────────

const fs = require("fs");
const os = require("os");

function createAudioStream(url) {
  // Usar un solo proceso ffmpeg que recibe de yt-dlp via pipe
  // y produce PCM s16le que discord.js puede manejar nativamente
  const ytdlp = spawn("yt-dlp", [
    "-f", "bestaudio/best",
    "--no-playlist",
    "--no-warnings",
    "-o", "-",
    url,
  ], { stdio: ["ignore", "pipe", "ignore"] });

  const ffmpeg = spawn("ffmpeg", [
    "-i", "pipe:0",
    "-analyzeduration", "0",
    "-loglevel", "0",
    "-f", "s16le",
    "-ar", "48000",
    "-ac", "2",
    "pipe:1",
  ], { stdio: ["pipe", "pipe", "ignore"] });

  ytdlp.stdout.pipe(ffmpeg.stdin);

  // Manejar errores silenciosamente
  ytdlp.stdout.on("error", () => {});
  ffmpeg.stdin.on("error", () => {});
  ffmpeg.stdout.on("error", () => {});
  ytdlp.on("error", () => {});
  ffmpeg.on("error", () => {});
  ffmpeg.on("close", () => { try { ytdlp.kill(); } catch {} });
  ytdlp.on("close", () => { try { ffmpeg.stdin.end(); } catch {} });

  return { stream: ffmpeg.stdout, ytdlp, ffmpeg };
}

// Pre-descarga el audio a un archivo temporal para evitar cortes
function downloadAudio(url) {
  return new Promise((resolve, reject) => {
    const tmpFile = path.join(os.tmpdir(), `music_${Date.now()}.opus`);

    const proc = spawn("yt-dlp", [
      "-f", "bestaudio/best",
      "--no-playlist",
      "--no-warnings",
      "-x",
      "--audio-format", "opus",
      "--audio-quality", "128K",
      "-o", tmpFile,
      url,
    ]);

    let stderr = "";
    proc.stderr.on("data", (d) => { stderr += d.toString(); });

    proc.on("close", (code) => {
      // yt-dlp agrega la extensión automáticamente
      const possibleFiles = [tmpFile, tmpFile + ".opus", tmpFile.replace(".opus", ".opus.opus")];
      const actualFile = possibleFiles.find(f => fs.existsSync(f));

      if (code !== 0 || !actualFile) {
        return reject(new Error(stderr || "Error descargando audio"));
      }
      resolve(actualFile);
    });

    setTimeout(() => { proc.kill(); reject(new Error("Timeout descargando")); }, 120000);
  });
}

// ─── Reproducción ────────────────────────────────────────

async function playSong(guildId) {
  const queue = queues.get(guildId);
  if (!queue) return;

  if (queue.songs.length === 0) {
    queue.currentSong = null;
    setTimeout(() => {
      const q = queues.get(guildId);
      if (q && q.songs.length === 0 && q.connection) {
        q.connection.destroy();
        queues.delete(guildId);
      }
    }, 120_000);
    return;
  }

  const song = queue.songs[0];
  queue.currentSong = song;

  try {
    // Notificar que se está descargando
    if (queue.textChannel) {
      queue.textChannel.send(`⏳ Descargando **${song.title}**...`).catch(() => {});
    }

    // Pre-descargar el audio
    const audioFile = await downloadAudio(song.url);
    queue._currentFile = audioFile;

    const resource = createAudioResource(audioFile, {
      inlineVolume: true,
    });
    resource.volume?.setVolume(queue.volume / 100);

    queue.player.play(resource);
    queue.connection.subscribe(queue.player);

    if (queue.textChannel) {
      const embed = new EmbedBuilder()
        .setTitle("🎶 Reproduciendo ahora")
        .setDescription(
          `**[${song.title}](${song.url})**\nDuración: \`${formatDuration(song.duration)}\`\nPedida por: ${song.requestedBy || "Desconocido"}`
        )
        .setColor(0x57f287)
        .setThumbnail(song.thumbnail);

      if (queue.loop) embed.setFooter({ text: "🔁 Loop activado" });

      queue.textChannel.send({ embeds: [embed] }).catch(() => {});
    }
  } catch (error) {
    console.error("Error reproduciendo:", error.message);
    if (queue.textChannel) {
      queue.textChannel
        .send(`❌ Error reproduciendo **${song.title}**: ${error.message}`)
        .catch(() => {});
    }
    queue.songs.shift();
    playSong(guildId);
  }
}

// ─── Comandos ────────────────────────────────────────────

const commands = {
  async play(message, args) {
    const query = args.join(" ");
    if (!query)
      return message.reply("❌ Tenés que darme una URL o un término de búsqueda.");

    const voiceChannel = message.member.voice.channel;
    if (!voiceChannel)
      return message.reply("❌ ¡Tenés que estar en un canal de voz!");

    const permissions = voiceChannel.permissionsFor(message.client.user);
    if (!permissions.has("Connect") || !permissions.has("Speak")) {
      return message.reply("❌ No tengo permisos para unirme o hablar en ese canal de voz.");
    }

    let queue = queues.get(message.guild.id);

    if (!queue) {
      queue = createQueue();
      queue.textChannel = message.channel;

      queue.connection = joinVoiceChannel({
        channelId: voiceChannel.id,
        guildId: message.guild.id,
        adapterCreator: message.guild.voiceAdapterCreator,
      });

      queue.connection.on(VoiceConnectionStatus.Disconnected, async () => {
        try {
          await Promise.race([
            entersState(queue.connection, VoiceConnectionStatus.Signalling, 5_000),
            entersState(queue.connection, VoiceConnectionStatus.Connecting, 5_000),
          ]);
        } catch {
          if (queue.connection.state.status !== VoiceConnectionStatus.Destroyed) {
            killProcesses(queue);
            queue.connection.destroy();
          }
          queues.delete(message.guild.id);
        }
      });

      queue.player.on(AudioPlayerStatus.Idle, () => {
        const q = queues.get(message.guild.id);
        if (!q) return;
        killProcesses(q);
        if (q.loop) {
          playSong(message.guild.id);
        } else {
          q.songs.shift();
          playSong(message.guild.id);
        }
      });

      queue.player.on("error", (error) => {
        console.error("Player error:", error.message);
        const q = queues.get(message.guild.id);
        if (q) {
          killProcesses(q);
          q.songs.shift();
          playSong(message.guild.id);
        }
      });

      queues.set(message.guild.id, queue);
    }

    const searching = await message.reply("🔍 Buscando...");

    try {
      const isPlaylist = query.includes("playlist?list=") || query.includes("&list=");

      if (isPlaylist) {
        const songs = await getPlaylistInfo(query);
        songs.forEach((song) => {
          song.requestedBy = message.author.toString();
          queue.songs.push(song);
        });

        const embed = createEmbed(
          "📋 Playlist agregada",
          `Se agregaron **${songs.length}** canciones a la cola.`,
          0x5865f2
        );
        searching.edit({ content: null, embeds: [embed] });

        if (
          queue.player.state.status !== AudioPlayerStatus.Playing &&
          queue.player.state.status !== AudioPlayerStatus.Paused
        ) {
          playSong(message.guild.id);
        }
        return;
      }

      const result = await getVideoInfo(query);
      if (!result) {
        return searching.edit("❌ No encontré resultados para esa búsqueda.");
      }

      result.requestedBy = message.author.toString();
      queue.songs.push(result);

      if (
        queue.player.state.status === AudioPlayerStatus.Playing ||
        queue.player.state.status === AudioPlayerStatus.Paused
      ) {
        const embed = createEmbed(
          "➕ Agregada a la cola",
          `**[${result.title}](${result.url})**\nDuración: \`${formatDuration(result.duration)}\`\nPosición en cola: **#${queue.songs.length}**`,
          0x5865f2
        ).setThumbnail(result.thumbnail);

        searching.edit({ content: null, embeds: [embed] });
      } else {
        searching.delete().catch(() => {});
        playSong(message.guild.id);
      }
    } catch (error) {
      console.error("Search error:", error);
      searching.edit(`❌ Error: ${error.message}`);
    }
  },

  async skip(message) {
    const queue = queues.get(message.guild.id);
    if (!queue || !queue.currentSong)
      return message.reply("❌ No hay nada reproduciéndose.");
    queue.loop = false;
    killProcesses(queue);
    queue.player.stop();
    message.react("⏭️").catch(() => {});
  },

  async stop(message) {
    const queue = queues.get(message.guild.id);
    if (!queue) return message.reply("❌ No hay nada reproduciéndose.");
    queue.songs = [];
    queue.loop = false;
    killProcesses(queue);
    queue.player.stop();
    if (queue.connection) queue.connection.destroy();
    queues.delete(message.guild.id);
    message.react("⏹️").catch(() => {});
  },

  async pause(message) {
    const queue = queues.get(message.guild.id);
    if (!queue) return message.reply("❌ No hay nada reproduciéndose.");
    if (queue.player.state.status === AudioPlayerStatus.Playing) {
      queue.player.pause();
      message.react("⏸️").catch(() => {});
    } else {
      message.reply("⚠️ La música ya está pausada.");
    }
  },

  async resume(message) {
    const queue = queues.get(message.guild.id);
    if (!queue) return message.reply("❌ No hay nada reproduciéndose.");
    if (queue.player.state.status === AudioPlayerStatus.Paused) {
      queue.player.unpause();
      message.react("▶️").catch(() => {});
    } else {
      message.reply("⚠️ La música no está pausada.");
    }
  },

  async queue(message) {
    const queue = queues.get(message.guild.id);
    if (!queue || queue.songs.length === 0)
      return message.reply("📭 La cola está vacía.");

    const current = queue.currentSong;
    let description = current
      ? `**Ahora:** 🎶 [${current.title}](${current.url}) \`${formatDuration(current.duration)}\`\n\n`
      : "";

    const upcoming = queue.songs.slice(1, 11);
    if (upcoming.length > 0) {
      description += "**Próximas:**\n";
      upcoming.forEach((song, i) => {
        description += `\`${i + 1}.\` [${song.title}](${song.url}) \`${formatDuration(song.duration)}\`\n`;
      });
    }

    if (queue.songs.length > 11) {
      description += `\n...y **${queue.songs.length - 11}** canciones más.`;
    }

    const totalDuration = queue.songs.reduce((acc, s) => acc + (s.duration || 0), 0);
    const embed = createEmbed("📋 Cola de reproducción", description, 0x5865f2);
    embed.setFooter({
      text: `${queue.songs.length} canciones | Duración total: ${formatDuration(totalDuration)}${queue.loop ? " | 🔁 Loop activado" : ""}`,
    });
    message.reply({ embeds: [embed] });
  },

  async np(message) {
    const queue = queues.get(message.guild.id);
    if (!queue || !queue.currentSong)
      return message.reply("❌ No hay nada reproduciéndose.");

    const song = queue.currentSong;
    const embed = new EmbedBuilder()
      .setTitle("🎶 Reproduciendo ahora")
      .setDescription(
        `**[${song.title}](${song.url})**\nDuración: \`${formatDuration(song.duration)}\`\nPedida por: ${song.requestedBy}`
      )
      .setColor(0x57f287)
      .setThumbnail(song.thumbnail);
    if (queue.loop) embed.setFooter({ text: "🔁 Loop activado" });
    message.reply({ embeds: [embed] });
  },

  async remove(message, args) {
    const queue = queues.get(message.guild.id);
    if (!queue || queue.songs.length <= 1)
      return message.reply("❌ No hay canciones en la cola para eliminar.");

    const index = parseInt(args[0]);
    if (isNaN(index) || index < 1 || index >= queue.songs.length) {
      return message.reply(`❌ Número inválido. Usá un número entre 1 y ${queue.songs.length - 1}.`);
    }
    const removed = queue.songs.splice(index, 1)[0];
    message.reply(`🗑️ Se eliminó **${removed.title}** de la cola.`);
  },

  async shuffle(message) {
    const queue = queues.get(message.guild.id);
    if (!queue || queue.songs.length <= 2)
      return message.reply("❌ No hay suficientes canciones para mezclar.");

    const current = queue.songs.shift();
    for (let i = queue.songs.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [queue.songs[i], queue.songs[j]] = [queue.songs[j], queue.songs[i]];
    }
    queue.songs.unshift(current);
    message.react("🔀").catch(() => {});
    message.reply("🔀 ¡Cola mezclada!");
  },

  async loop(message) {
    const queue = queues.get(message.guild.id);
    if (!queue) return message.reply("❌ No hay nada reproduciéndose.");
    queue.loop = !queue.loop;
    message.reply(
      queue.loop
        ? "🔁 Loop **activado** — la canción actual se repetirá."
        : "➡️ Loop **desactivado** — continuará con la siguiente canción."
    );
  },

  async volume(message, args) {
    const queue = queues.get(message.guild.id);
    if (!queue) return message.reply("❌ No hay nada reproduciéndose.");

    if (args.length === 0) {
      return message.reply(`🔊 Volumen actual: **${queue.volume}%**`);
    }

    const vol = parseInt(args[0]);
    if (isNaN(vol) || vol < 0 || vol > 100) {
      return message.reply("❌ El volumen debe ser un número entre 0 y 100.");
    }

    queue.volume = vol;
    if (
      queue.player.state.status === AudioPlayerStatus.Playing &&
      queue.player.state.resource?.volume
    ) {
      queue.player.state.resource.volume.setVolume(vol / 100);
    }

    const emoji = vol === 0 ? "🔇" : vol < 30 ? "🔈" : vol < 70 ? "🔉" : "🔊";
    message.reply(`${emoji} Volumen ajustado a **${vol}%**`);
  },

  async leave(message) {
    const queue = queues.get(message.guild.id);
    if (queue) {
      queue.songs = [];
      killProcesses(queue);
      queue.player.stop();
      if (queue.connection) queue.connection.destroy();
      queues.delete(message.guild.id);
    } else {
      const connection = getVoiceConnection(message.guild.id);
      if (connection) connection.destroy();
    }
    message.react("👋").catch(() => {});
  },

  async help(message) {
    const embed = new EmbedBuilder()
      .setTitle("🎵 Bot de Música — Comandos")
      .setColor(0x5865f2)
      .setDescription(
        [
          `\`${PREFIX}play <url/búsqueda>\` — Reproduce o agrega a la cola`,
          `\`${PREFIX}skip\` — Salta a la siguiente canción`,
          `\`${PREFIX}stop\` — Detiene todo y limpia la cola`,
          `\`${PREFIX}pause\` — Pausa la reproducción`,
          `\`${PREFIX}resume\` — Reanuda la reproducción`,
          `\`${PREFIX}queue\` — Muestra la cola`,
          `\`${PREFIX}np\` — Muestra la canción actual`,
          `\`${PREFIX}remove <n>\` — Elimina canción #n de la cola`,
          `\`${PREFIX}shuffle\` — Mezcla la cola`,
          `\`${PREFIX}loop\` — Activa/desactiva loop`,
          `\`${PREFIX}volume <0-100>\` — Ajusta el volumen`,
          `\`${PREFIX}leave\` — Desconecta el bot`,
        ].join("\n")
      )
      .setFooter({ text: "🎶 ¡Disfrutá la música!" });
    message.reply({ embeds: [embed] });
  },
};

// ─── Event Handlers ──────────────────────────────────────

client.on("messageCreate", async (message) => {
  if (message.author.bot) return;
  if (!message.content.startsWith(PREFIX)) return;
  if (!message.guild) return;

  const args = message.content.slice(PREFIX.length).trim().split(/\s+/);
  const commandName = args.shift().toLowerCase();

  const command = commands[commandName];
  if (command) {
    try {
      await command(message, args);
    } catch (error) {
      console.error(`Error en comando ${commandName}:`, error);
      message.reply("❌ Hubo un error ejecutando el comando.").catch(() => {});
    }
  }
});

client.once("ready", () => {
  console.log("═══════════════════════════════════════");
  console.log(`🎵 Bot de música conectado como ${client.user.tag}`);
  console.log(`📡 Servidores: ${client.guilds.cache.size}`);
  console.log(`🔧 Prefijo: ${PREFIX}`);
  console.log("═══════════════════════════════════════");

  client.user.setActivity(`${PREFIX}help | 🎵 Música`, { type: 2 });
});

// ─── Prevenir crashes por errores no manejados ──────────
process.on("unhandledRejection", (error) => {
  console.error("Unhandled rejection:", error.message);
});
process.on("uncaughtException", (error) => {
  console.error("Uncaught exception:", error.message);
});

client.login(TOKEN);
