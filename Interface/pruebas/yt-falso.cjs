// yt-dlp de mentira. Los videos que «hay» en YouTube están en YT_FALSO (JSON: id → datos).
const { execFileSync } = require('child_process'), fs = require('fs'), path = require('path');
const a = process.argv.slice(2), hay = JSON.parse(process.env.YT_FALSO || '{}'), tras = k => a[a.indexOf(k) + 1], ultimo = a[a.length - 1];
const ficha = (id, v) => ({ id, title: v.title, channel: v.channel, duration: v.duration || 4, duration_string: '0:0' + (v.duration || 4), thumbnail: v.thumbnail, track: v.track, artist: v.artist, album: v.album, release_year: v.release_year });
if (a.includes('--dump-json')) { for (const [id, v] of Object.entries(hay)) console.log(JSON.stringify(ficha(id, v))); process.exit(0); }
const id = (/v=([\w-]{11})/.exec(ultimo) || [])[1], v = hay[id];
if (!v) { console.error('ERROR: [youtube] ' + id + ': Video unavailable'); process.exit(1); }
if (v.pide && !a.includes('youtube:player_client=' + v.pide)) { console.error('ERROR: [youtube] ' + id + ': Sign in to confirm you’re not a bot'); process.exit(1); }
(async () => {
    const limpio = v.title.replace(/\|/g, '｜').replace(/"/g, '＂').replace(/\?/g, '？').replace(/:/g, '：').replace(/</g, '＜').replace(/>/g, '＞').replace(/\//g, '⧸'), video = a.includes('mp4');
    const fin = path.join(path.dirname(tras('-o')), limpio + (video ? '.mp4' : '.mp3')), seg = String(v.real || v.duration || 4);
    for (let p = 0; p <= 100; p += v.lento ? 5 : 50) { if (!p) console.log('[download] Destination: x'); console.log(`[download]  ${p}.0% of ~  3.00MiB at    1.20MiB/s ETA 00:0${p < 100 ? 3 : 0} (frag 1/2)`); await new Promise(r => setTimeout(r, v.lento ? 250 : 20)); }
    console.log(video ? '[Merger] Merging formats into "x"' : '[ExtractAudio] Destination: x');
    execFileSync('ffmpeg', ['-v', 'error', '-y', ...(video ? ['-f', 'lavfi', '-i', `testsrc=size=640x360:rate=10:duration=${seg}`] : []), '-f', 'lavfi', '-i', `sine=frequency=${v.nota || 330}:duration=${seg}`, ...(video ? ['-pix_fmt', 'yuv420p', '-shortest'] : ['-b:a', '64k']), fin]);
    fs.appendFileSync(a[a.indexOf('--print-to-file') + 2], JSON.stringify({ ...ficha(id, v), filepath: fin }) + '\n', 'utf8');
})();
