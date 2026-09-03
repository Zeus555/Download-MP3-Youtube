# Techno Beat (Download MP3/Video YouTube)

Aplicacion web personal para buscar y descargar musica y video de YouTube,
gestionar la biblioteca resultante y sincronizarla con Telegram.

## Que hace

- **Buscar y descargar** — servidor Express (`Interface/server.js`, puerto 3333)
  con frontend propio (`Interface/public/`): busqueda, cola de descargas con
  estado, y descarga de audio (MP3) o video via `yt-dlp`.
- **Biblioteca** — listado de lo descargado, reproductor de audio integrado y
  renombrado/normalizacion de archivos (con ayuda de IA para regularizar
  nombres).
- **Sincronizacion con Telegram** — envio de lo descargado a un chat personal
  via bot, con registro de enviados y lotes pendientes.

La primera generacion de este proyecto (scripts `.bat` con `yt-dlp` puros) se
conserva en el historial de este repositorio.

## Configuracion

Las credenciales viven en `Script/config.env` (fuera del repo; ver
`.gitignore`). Variables usadas:

```
OPENAI_API_KEY=...
GEMINI_API_KEY=...
TELEGRAM_BOT_TOKEN=...
TELEGRAM_CHAT_ID=...
```

Requisitos: Node.js, `yt-dlp` y `ffmpeg` disponibles en el PATH.

```
cd Interface
node server.js        # o: pm2 start ecosystem.config.js
```

## Que NO esta en este repo

- `Script/config.env` — claves reales (OpenAI, Gemini, Telegram).
- `Datos/` y `Log/` — biblioteca descargada, bases y registros de ejecucion.
- `node_modules/`.

## Uso responsable

Herramienta de uso personal. Descarga unicamente contenido del que tengas
derechos o permiso; respeta los Terminos de Servicio de YouTube y los derechos
de autor del contenido.
