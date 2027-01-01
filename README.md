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
- **Fichas de las canciones** — cada MP3 lleva dentro, y muestra en Telegram, su
  titulo, artista, album, año, genero y caratula (ver abajo).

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

## Quien puede usarla

Solo esta computadora: escucha en `127.0.0.1` y `::1`, no en la red. No pide
contraseña, asi que tampoco atiende a otras paginas web abiertas en el navegador
(comprueba `Host`, `Origin` y `Sec-Fetch-Site`); de fuera solo se admite un enlace a
la portada. Desde el telefono no se abre: para eso esta el panel.

## Fichas de las canciones (`Interface/fichas.js`)

Un MP3 sacado de YouTube no trae titulo ni artista, y Telegram lo mostraba solo con
el nombre del archivo. Ahora:

- Al descargar se toman los datos que da YouTube y el nombre, se escriben en el MP3
  (sin volver a comprimir el sonido) y se mandan a Telegram en sus campos, con la
  miniatura. El pie lleva album, año, genero y etiquetas para buscar en el chat.
- Lo que ya se habia enviado se corrige con `editMessageMedia`: es el mismo mensaje,
  no uno nuevo. Va a una cada 3 segundos por el limite de Telegram (20 por minuto).
- El album, el año y el genero salen del catalogo publico de Apple Music. Solo viaja
  el nombre de la cancion y solo cuando se pide; para que lo haga en cada descarga hay
  que activarlo. Las que no estan claras se dejan para revisar a mano.
- Los videos se bajan en MP4 para que se vean dentro de Telegram.
- Todo se guarda en `Datos/fichas.json` y `Datos/Portadas`. `Temporal/` es de paso y
  se vacia al arrancar.

Se maneja desde el reproductor del panel Sentinel Phone (red-sms).

Pruebas, sin red ni cuentas (hace falta `ffmpeg`):

```
cd Interface
node --test pruebas/fichas.test.js
```

## Que NO esta en este repo

- `Script/config.env` — claves reales (OpenAI, Gemini, Telegram).
- `Datos/` y `Log/` — biblioteca descargada, bases y registros de ejecucion.
- `node_modules/`.

## Uso responsable

Herramienta de uso personal. Descarga unicamente contenido del que tengas
derechos o permiso; respeta los Terminos de Servicio de YouTube y los derechos
de autor del contenido.
