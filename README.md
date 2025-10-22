# Download-MP3-Youtube
🎧 DownListToMP3 — Descarga masiva de playlists de YouTube con Batch + FFmpeg + IA
🧩 Descripción general

Este proyecto permite automatizar la descarga masiva de videos de YouTube en formato MP3 a partir de una lista contenida en un archivo .dat.
Cada entrada de la lista define los campos necesarios (como título, ID o URL del video), y los scripts se encargan de:

Descargar el audio con yt-dlp y FFmpeg.

Asignar nombres personalizados a los archivos MP3.

(Opcional) Usar Whisper de OpenAI para transcribir el audio a texto automáticamente.

Todo está implementado en Batch para Windows, por lo que no requiere instalación de entornos adicionales: basta con tener FFmpeg, yt-dlp y una clave de API de OpenAI configurada.

⚙️ Estructura del proyecto

DownListToMP3.bat → Lee la lista .dat y procesa cada línea.

Download_Video_Youtube.bat → Descarga el MP3 y lo guarda con el nombre indicado.

playlist.dat → Archivo de datos con los videos a procesar (uno por línea).

🧠 Funcionalidades principales

✅ Descarga automática de videos o playlists completas.
✅ Conversión directa a MP3 con FFmpeg.
✅ Nombres personalizados según los campos del archivo .dat.
✅ Transcripción opcional del audio con Whisper de OpenAI.
✅ Ejecución 100% en Batch — sin Python, sin Node.js, sin dependencias extra.
✅ Fácil de modificar e integrar en otros flujos de automatización.

🚀 Ejemplo de uso

1️⃣ Crea un archivo playlist.dat con este formato (campos separados por |):

Título del video | https://www.youtube.com/watch?v=XXXXXXX
Podcast Tech #1 | https://www.youtube.com/watch?v=YYYYYYY


2️⃣ Ejecuta el script principal:

DownListToMP3.bat


3️⃣ Los archivos MP3 aparecerán en la carpeta de salida, con nombres personalizados.
4️⃣ (Opcional) Si tienes habilitado Whisper, se generarán también los archivos .txt con las transcripciones.

🧰 Requisitos

Windows (cualquier versión moderna).

FFmpeg

yt-dlp

(Opcional) Clave de API de OpenAI Whisper

🧑‍💻 Ideal para

Programadores que trabajan con Batch, automatización o línea de comandos.

Creadores de contenido que necesitan descargar y archivar playlists completas.

Desarrolladores interesados en usar IA para transcribir o analizar audios.
