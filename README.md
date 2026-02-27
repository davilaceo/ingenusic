# 🎵 Discord Music Bot

Bot de música para Discord con cola de reproducción, loop, shuffle y más. Para uso privado.

---

## 📋 Requisitos previos

- **Node.js** v18 o superior → [Descargar](https://nodejs.org/)
- **FFmpeg** instalado en el sistema
- Una cuenta de Discord y un servidor donde tengas permisos de administrador

---

## 🚀 Instalación paso a paso

### 1. Crear el Bot en Discord

1. Andá a [Discord Developer Portal](https://discord.com/developers/applications)
2. Clic en **"New Application"** → ponele un nombre → **Create**
3. En el menú izquierdo, andá a **"Bot"**
4. Clic en **"Reset Token"** → copiá el token (¡guardalo en un lugar seguro!)
5. Activá estos **Privileged Gateway Intents**:
   - ✅ MESSAGE CONTENT INTENT
   - ✅ SERVER MEMBERS INTENT (opcional)
6. En **"OAuth2" → "URL Generator"**:
   - Scopes: `bot`, `applications.commands`
   - Bot Permissions: `Send Messages`, `Embed Links`, `Connect`, `Speak`, `Read Message History`
7. Copiá la URL generada y abrila en el navegador para invitar el bot a tu servidor

### 2. Instalar FFmpeg

**Windows:**
```bash
# Con Chocolatey
choco install ffmpeg

# O descargá de https://ffmpeg.org/download.html y agregalo al PATH
```

**macOS:**
```bash
brew install ffmpeg
```

**Linux (Ubuntu/Debian):**
```bash
sudo apt update && sudo apt install ffmpeg
```

### 3. Configurar el Bot

```bash
# Cloná o copiá los archivos del bot
cd discord-music-bot

# Instalá las dependencias
npm install

# Copiá el archivo de configuración
cp .env.example .env

# Editá .env y pegá tu token de Discord
nano .env   # o usá tu editor preferido
```

### 4. Iniciar el Bot

```bash
npm start
```

Deberías ver:
```
═══════════════════════════════════════
🎵 Bot de música conectado como TuBot#1234
📡 Servidores: 1
🔧 Prefijo: !
═══════════════════════════════════════
```

---

## 🎮 Comandos

| Comando | Descripción |
|---|---|
| `!play <url o búsqueda>` | Reproduce una canción o la agrega a la cola |
| `!skip` | Salta a la siguiente canción |
| `!stop` | Detiene todo y limpia la cola |
| `!pause` | Pausa la reproducción |
| `!resume` | Reanuda la reproducción |
| `!queue` | Muestra la cola de reproducción |
| `!np` | Muestra la canción actual |
| `!remove <número>` | Elimina una canción de la cola |
| `!shuffle` | Mezcla la cola aleatoriamente |
| `!loop` | Activa/desactiva repetición de la canción actual |
| `!volume <0-100>` | Ajusta el volumen |
| `!leave` | Desconecta el bot del canal |
| `!help` | Muestra todos los comandos |

### Ejemplos de uso

```
!play https://www.youtube.com/watch?v=dQw4w9WgXcQ
!play never gonna give you up
!play https://www.youtube.com/playlist?list=PLxxxxxxx
!volume 75
!remove 3
```

---

## 🔧 Solución de problemas

**El bot no reproduce audio:**
- Verificá que FFmpeg esté instalado: `ffmpeg -version`
- Asegurate de estar en un canal de voz antes de usar `!play`

**Error de permisos:**
- Verificá que el bot tenga permisos de `Connect` y `Speak` en el canal de voz

**Error de token:**
- Verificá que el token en `.env` sea correcto y no tenga espacios extra

**"No encontré resultados":**
- Intentá con la URL directa del video en lugar de buscar por texto

---

## 📝 Notas

- Este bot es para **uso privado** únicamente
- El bot se desconecta automáticamente después de 2 minutos de inactividad
- Soporta URLs de videos individuales, playlists de YouTube, y búsqueda por texto
