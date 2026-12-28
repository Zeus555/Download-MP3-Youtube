// Lo que se cambia para probar sin red (2026-12-27). Se carga con «node --require».
// yt-dlp de mentira: crea un audio o un video corto con ffmpeg y contesta como el de verdad.
const cp = require('child_process'), path = require('path');
const real = cp.spawn;
cp.spawn = (prog, args, o) => (prog === 'yt-dlp' ? real(process.execPath, [path.join(__dirname, 'yt-falso.cjs'), ...args], o) : real(prog, args, o));
