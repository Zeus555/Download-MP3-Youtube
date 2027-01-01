const express = require('express');
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const PDFDocument = require('pdfkit');
require('dotenv').config({ path: path.resolve(__dirname, '../Script/config.env') });

const { Fichas, pie, nombreDeArchivo, principal, llano, elegir, duerme } = require('./fichas');

const app = express();
const port = Number(process.env.TECHNO_PORT) || 3333;

// Solo desde esta laptop (2026-12-27). Aquí se borran archivos y se cambian claves, y antes lo
// podía hacer cualquier equipo de la WiFi o cualquier página abierta en el navegador. Ahora no
// escucha en la red (ver app.listen, al final) y solo atiende a su propia página y a programas
// de aquí, como el panel. Desde otra web solo se puede llegar con un enlace a la portada.
const DE_AQUI = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i;
app.use((req, res, next) => {
    const casa = req.headers.host || '', sitio = req.headers['sec-fetch-site'], origen = req.headers.origin;
    const enlace = req.method === 'GET' && req.path === '/' && req.headers['sec-fetch-mode'] === 'navigate' && req.headers['sec-fetch-dest'] === 'document';
    const ajena = (sitio && sitio !== 'same-origin' && sitio !== 'none') || (origen && origen !== `http://${casa}`);
    if (!DE_AQUI.test(casa) || (ajena && !enlace)) return res.status(403).json({ error: 'No permitido.' });
    next();
});
app.use(express.json());
app.use(express.static('public'));

// TECHNO_DATOS, para probar sin tocar la biblioteca de verdad
const DIR_DATOS = path.resolve(process.env.TECHNO_DATOS || path.join(__dirname, '../Datos'));
const DIR_SCRIPT = path.resolve(__dirname, '../Script');
// Lo que se está bajando va aparte: a la biblioteca solo llegan archivos enteros.
const DIR_TEMPORAL = path.resolve(DIR_DATOS, '../Temporal');
if (!fs.existsSync(DIR_DATOS)) fs.mkdirSync(DIR_DATOS, { recursive: true });
fs.rmSync(DIR_TEMPORAL, { recursive: true, force: true });

// Título, artista, álbum, año, género y carátula de cada canción (ver fichas.js)
const fichas = new Fichas({ datos: DIR_DATOS });

// Servir la biblioteca de medios como archivos estáticos
app.use('/library-files', express.static(DIR_DATOS));

// Registro local de archivos enviados a Telegram
const LOG_TELEGRAM_ENVIADOS = path.join(DIR_DATOS, 'telegram_sent_log.json');

function getTelegramSentLog() {
    try {
        if (fs.existsSync(LOG_TELEGRAM_ENVIADOS)) {
            const data = fs.readFileSync(LOG_TELEGRAM_ENVIADOS, 'utf8');
            return JSON.parse(data);
        }
    } catch (e) {
        console.error("Error al leer telegram_sent_log.json:", e);
    }
    return {};
}

function markFileAsSentToTelegram(filename, chatId, messageId) {
    try {
        const log = getTelegramSentLog();
        log[filename] = {
            chat_id: chatId,
            message_id: messageId,
            sent_at: new Date()
        };
        fs.writeFileSync(LOG_TELEGRAM_ENVIADOS, JSON.stringify(log, null, 2), 'utf8');
    } catch (e) {
        console.error("Error al escribir telegram_sent_log.json:", e);
    }
}

function removeFileFromTelegramLog(filename) {
    try {
        const log = getTelegramSentLog();
        if (log[filename]) {
            delete log[filename];
            fs.writeFileSync(LOG_TELEGRAM_ENVIADOS, JSON.stringify(log, null, 2), 'utf8');
        }
    } catch (e) {
        console.error("Error al eliminar del log de Telegram:", e);
    }
}

function isFilenameRegularized(filename) {
    const ext = path.extname(filename);
    const nameWithoutExt = path.basename(filename, ext);
    if (!nameWithoutExt.includes(' - ')) return false;
    if (/\[[a-zA-Z0-9_-]{11}\]/.test(nameWithoutExt)) return false;
    const parts = nameWithoutExt.split(' - ');
    if (parts.length < 2) return false;
    if (parts[0].trim().length === 0 || parts[1].trim().length === 0) return false;
    return true;
}


// Cola de trabajos (Jobs) en memoria
const jobs = new Map();
const jobQueue = [];
let activeCount = 0;
const MAX_CONCURRENT_DOWNLOADS = 1; // Limitar para evitar bloqueos y saturación

function addJob(job) {
    if (jobs.size > 80) {
        const firstKey = jobs.keys().next().value;
        jobs.delete(firstKey);
    }
    jobs.set(job.id, job);
    jobQueue.push(job);
    runNextJob();
}

function runNextJob() {
    if (activeCount >= MAX_CONCURRENT_DOWNLOADS) return;
    const nextJob = jobQueue.find(j => j.status === 'pending');
    if (!nextJob) return;

    activeCount++;
    executeJob(nextJob).finally(() => {
        activeCount--;
        runNextJob();
    });
}

// Función auxiliar para transcribir audio con OpenAI Whisper
async function transcribeAudio(filePath, job) {
    const apiKey = process.env.OPENAI_API_KEY;
    if (!apiKey) {
        throw new Error('API Key de OpenAI no configurada. Por favor, añádela en Ajustes.');
    }

    const stats = fs.statSync(filePath);
    const fileSizeInBytes = stats.size;
    const fileSizeInMegabytes = fileSizeInBytes / (1024 * 1024);

    console.log(`Iniciando transcripción para ${filePath} (${fileSizeInMegabytes.toFixed(2)} MB)`);

    if (fileSizeInMegabytes < 24.5) {
        job.progress = 30;
        job.status = 'transcribing';
        
        const fileBuffer = fs.readFileSync(filePath);
        const fileBlob = new Blob([fileBuffer], { type: 'audio/mp3' });
        const formData = new FormData();
        formData.append('file', fileBlob, path.basename(filePath));
        formData.append('model', 'whisper-1');
        if (job.idioma !== 'auto') formData.append('language', job.idioma || 'es');

        const response = await fetch('https://api.openai.com/v1/audio/transcriptions', {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${apiKey}`
            },
            body: formData
        });

        if (!response.ok) {
            const errText = await response.text();
            throw new Error(`Error API OpenAI: ${response.statusText} - ${errText}`);
        }

        const resData = await response.json();
        const textPath = filePath.replace(/\.[^/.]+$/, "") + ".txt";
        fs.writeFileSync(textPath, resData.text, 'utf8');
    } else {
        job.status = 'transcribing';
        job.progress = 15;
        
        const tempDir = path.join(path.dirname(filePath), `transcribe_tmp_${job.id}`);
        fs.mkdirSync(tempDir, { recursive: true });

        const segmentTemplate = path.join(tempDir, 'part_%03d.mp3');
        console.log(`Segmentando archivo grande en: ${tempDir}`);

        await new Promise((resolve, reject) => {
            const ffmpegProcess = spawn('ffmpeg', [
                '-y',
                '-i', filePath,
                '-f', 'segment',
                '-segment_time', '600', // 10 minutos
                '-c', 'copy',
                segmentTemplate
            ], { windowsHide: true });

            ffmpegProcess.on('close', (code) => {
                if (code === 0) resolve();
                else reject(new Error('ffmpeg falló al segmentar el audio.'));
            });
        });

        const files = fs.readdirSync(tempDir)
            .filter(f => f.endsWith('.mp3'))
            .sort();

        console.log(`Se crearon ${files.length} segmentos. Iniciando envío...`);
        let fullTranscript = '';

        for (let i = 0; i < files.length; i++) {
            const segmentFile = path.join(tempDir, files[i]);
            job.progress = Math.floor(20 + (70 * (i / files.length)));

            const segmentBuffer = fs.readFileSync(segmentFile);
            const segmentBlob = new Blob([segmentBuffer], { type: 'audio/mp3' });
            const formData = new FormData();
            formData.append('file', segmentBlob, files[i]);
            formData.append('model', 'whisper-1');
            if (job.idioma !== 'auto') formData.append('language', job.idioma || 'es');

            const response = await fetch('https://api.openai.com/v1/audio/transcriptions', {
                method: 'POST',
                headers: {
                    'Authorization': `Bearer ${apiKey}`
                },
                body: formData
            });

            if (!response.ok) {
                const errText = await response.text();
                throw new Error(`Error API OpenAI en segmento ${i}: ${response.statusText} - ${errText}`);
            }

            const resData = await response.json();
            fullTranscript += resData.text + ' ';
        }

        fs.rmSync(tempDir, { recursive: true, force: true });

        const textPath = filePath.replace(/\.[^/.]+$/, "") + ".txt";
        fs.writeFileSync(textPath, fullTranscript.trim(), 'utf8');
    }
}

// ---- Telegram
const TELEGRAM_API = process.env.TELEGRAM_API_URL || 'https://api.telegram.org';
const PAUSA_TELEGRAM = Number(process.env.TELEGRAM_PAUSA ?? 3100);   // un bot no puede pasar de 20 mensajes por minuto en un mismo canal
const MAX_BOT = 49.9 * 1024 * 1024;
let turnoTelegram = Promise.resolve();
let ultimoEnvio = 0;

// De uno en uno y sin prisa. Si Telegram pide esperar, se espera y se repite.
// armar() hace el cuerpo de nuevo en cada intento, porque solo se puede mandar una vez.
function pedirTelegram(metodo, armar) {
    const va = turnoTelegram.then(async () => {
        for (let i = 0; ; i++) {
            await duerme(Math.max(0, ultimoEnvio + PAUSA_TELEGRAM - Date.now()));
            let r;
            try {
                r = await fetch(`${TELEGRAM_API}/bot${process.env.TELEGRAM_BOT_TOKEN}/${metodo}`, { method: 'POST', body: armar(), signal: AbortSignal.timeout(15 * 60000) });
            } catch (e) {
                throw new Error('No se pudo hablar con Telegram: ' + ((e.cause && e.cause.code) || e.name));
            } finally { ultimoEnvio = Date.now(); }
            const j = await r.json().catch(() => ({}));
            if (r.ok && j.ok) return j.result;
            if (r.status === 429 && i < 6) { await duerme((((j.parameters && j.parameters.retry_after) ?? 20) + 1) * 1000); continue; }
            const m = String(j.description || r.statusText);
            throw new Error(/message to edit not found/i.test(m) ? 'Ese mensaje ya no está en el canal.' : /can't be edited/i.test(m) ? 'Telegram no deja cambiar ese mensaje: no lo envió este bot.' : 'Telegram respondió: ' + m);
        }
    });
    turnoTelegram = va.catch(() => {});
    return va;
}

function hacerPdf(filename, filePath) {
    return new Promise((bien, mal) => {
        const doc = new PDFDocument({ margin: 50, size: 'A4' });
        const partes = [];
        doc.on('data', d => partes.push(d));
        doc.on('end', () => bien(Buffer.concat(partes)));
        doc.on('error', mal);
        doc.font('Helvetica-Bold').fontSize(18).text(path.basename(filename, '.txt'), { align: 'center' });
        doc.moveDown(1.5);
        doc.font('Helvetica').fontSize(11).lineGap(4).text(fs.readFileSync(filePath, 'utf8'), { align: 'justify', paragraphGap: 10 });
        doc.end();
    });
}

function rutaEnBiblioteca(filename) {
    const filePath = path.resolve(DIR_DATOS, String(filename || ''));
    if (!filePath.startsWith(DIR_DATOS + path.sep) || !fs.existsSync(filePath)) throw new Error('El archivo no existe en el servidor.');
    return filePath;
}

// Lo que Telegram necesita para enseñarlo como música (o como video) y no como un archivo suelto.
async function prepararEnvio(filename) {
    const filePath = rutaEnBiblioteca(filename);
    const ext = path.extname(filename).toLowerCase();
    if (ext === '.txt') {
        const nombre = path.basename(filename).replace(/\.txt$/i, '.pdf');
        return { tipo: 'document', bytes: await hacerPdf(filename, filePath), mime: 'application/pdf', nombre, pie: `Transcripción en PDF: ${path.basename(filename, '.txt')}`, datos: {} };
    }
    if (ext !== '.mp3' && ext !== '.mp4') return { tipo: 'document', bytes: leerParaEnviar(filePath), mime: 'application/octet-stream', nombre: path.basename(filename), pie: '', datos: {} };
    const f = await fichas.asegurar(filename, { musica: ext === '.mp3' });
    if (ext === '.mp3') {
        // Si el MP3 está sonando no se deja escribir: los datos viajan igual, aparte.
        try { await fichas.alArchivo(filename); } catch (e) { console.warn('[Fichas]', filename, e.message); }
        const { seg } = await fichas.medir(filename);
        return { tipo: 'audio', bytes: leerParaEnviar(filePath), mime: 'audio/mpeg', nombre: (nombreDeArchivo(f) || path.basename(filename, ext)) + ext, pie: pie(f), mini: await fichas.miniatura(filename, f),
            datos: { title: f.titulo, ...(f.artista ? { performer: f.artista } : {}), duration: seg } };
    }
    const m = await fichas.medir(filename);
    return { tipo: 'video', bytes: leerParaEnviar(filePath), mime: 'video/mp4', nombre: path.basename(filename), pie: f.titulo, mini: await fichas.miniatura(filename, null),
        datos: { duration: m.seg, width: m.ancho, height: m.alto, supports_streaming: true } };
}
function leerParaEnviar(filePath) {
    const { size } = fs.statSync(filePath);
    if (size > MAX_BOT) throw Object.assign(new Error(`El archivo supera el límite de 50MB de Telegram (${(size / 1048576).toFixed(1)}MB).`), { grande: true });
    return fs.readFileSync(filePath);
}

async function sendFileToTelegram(filename) {
    const chatId = process.env.TELEGRAM_CHAT_ID;
    if (!process.env.TELEGRAM_BOT_TOKEN || !chatId) throw new Error('Telegram Bot Token o Chat ID no configurados.');
    const e = await prepararEnvio(filename);
    const r = await pedirTelegram({ audio: 'sendAudio', video: 'sendVideo', document: 'sendDocument' }[e.tipo], () => {
        const b = new FormData();
        b.append('chat_id', chatId);
        if (e.pie) b.append('caption', e.pie);
        for (const [k, v] of Object.entries(e.datos)) b.append(k, String(v));
        b.append(e.tipo, new Blob([e.bytes], { type: e.mime }), e.nombre);
        if (e.mini) b.append('thumbnail', new Blob([e.mini], { type: 'image/jpeg' }), 'portada.jpg');
        return b;
    });
    markFileAsSentToTelegram(filename, chatId, r.message_id);
    fichas.anotarEnviada(filename);
    return { chatId, messageId: r.message_id };
}

// Pone los datos a una canción que ya está en el canal, en su mismo mensaje: ni se repite ni cambia de sitio.
async function corregirEnTelegram(filename, entry) {
    const e = await prepararEnvio(filename);
    await pedirTelegram('editMessageMedia', () => {
        const b = new FormData();
        b.append('chat_id', String(entry.chat_id));
        b.append('message_id', String(entry.message_id));
        b.append('media', JSON.stringify({ type: e.tipo, media: 'attach://archivo', caption: e.pie, ...e.datos, ...(e.mini ? { thumbnail: 'attach://portada' } : {}) }));
        b.append('archivo', new Blob([e.bytes], { type: e.mime }), e.nombre);
        if (e.mini) b.append('portada', new Blob([e.mini], { type: 'image/jpeg' }), 'portada.jpg');
        return b;
    });
    fichas.anotarEnviada(filename);
}

// ---- Bajar de YouTube
// El cliente normal da el video en 1080p y el sonido en su mejor calidad. Los otros dos son por si
// YouTube pide iniciar sesión; el último usa las cookies de Firefox.
const INTENTOS_YT = [
    [],
    ['--extractor-args', 'youtube:player_client=tv_simply'],
    ['--cookies-from-browser', 'firefox', '--extractor-args', 'youtube:player_client=mweb,web_creator']
];
const bajando = new Map();   // id de trabajo -> proceso
function errorDeYoutube(m) {
    if (/unavailable|private video|has been removed|not available in your country/i.test(m)) return 'Ese video ya no está disponible en YouTube (borrado, privado o bloqueado aquí).';
    if (/sign in|not a bot|cookies/i.test(m)) return 'YouTube pide iniciar sesión para este video. Prueba con otro resultado; si pasa con todos, actualiza yt-dlp: winget upgrade yt-dlp.yt-dlp';
    return 'YouTube no dejó bajarlo: ' + (m.replace(/^ERROR:\s*/, '').slice(0, 200) || 'sin detalle');
}
function ytDlp(job, args) {
    return new Promise((bien, mal) => {
        // En UTF-8: si no, en Windows los nombres con acentos vuelven cambiados.
        const p = spawn('yt-dlp', args, { windowsHide: true, env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' } });
        bajando.set(job.id, p);
        let err = '', parte = 0;
        const reloj = setTimeout(() => p.kill(), 60 * 60000);
        p.stdout.on('data', data => {
            for (const line of data.toString().split(/\r?\n|\r/)) {
                if (/^\[download\] Destination:/.test(line)) parte++;
                const m = line.match(/^\[download\]\s+([\d.]+)%(?:.*?\bat\s+(\S+))?(?:.*?\bETA\s+(\S+))?/);
                // Un video llega en dos partes: la imagen y luego el sonido.
                if (m) { job.progress = job.action !== 'mp4' ? m[1] * 0.95 : parte < 2 ? m[1] * 0.85 : 85 + m[1] * 0.1; job.speed = m[2] || ''; job.eta = m[3] || ''; }
                if (/^\[(ExtractAudio|Merger|FixupM4a|VideoConvertor)\]/.test(line)) { job.status = 'converting'; job.fase = 'convirtiendo'; job.speed = job.eta = ''; }
            }
        });
        p.stderr.on('data', d => { err = (err + d).slice(-4000); });
        p.on('error', e => { clearTimeout(reloj); bajando.delete(job.id); mal(Object.assign(new Error(e.code === 'ENOENT' ? 'No encuentro yt-dlp en esta laptop.' : e.message), { fatal: true })); });
        p.on('close', code => {
            clearTimeout(reloj); bajando.delete(job.id);
            if (code === 0) bien(); else mal(new Error(err.split(/\r?\n/).filter(l => l.startsWith('ERROR')).join(' ') || 'código ' + code));
        });
    });
}
async function bajarDeYoutube(job, dir) {
    if (!/^[\w-]{11}$/.test(job.videoId || '')) throw new Error('Ese enlace no es de un video.');
    const ficha = path.join(dir, 'info.json'), alto = [480, 720, 1080].includes(+job.calidad) ? `[height<=${+job.calidad}]` : '';
    const comunes = ['--no-update', '--no-playlist', '--newline', '--progress', '-o', path.join(dir, '%(title).150B.%(ext)s'),
        '--print-to-file', 'after_move:%(.{id,title,track,artist,album,release_year,channel,duration,thumbnail,filepath})j', ficha,
        ...(job.action === 'mp4'
            ? ['-f', `bestvideo[vcodec^=avc1]${alto}+bestaudio[ext=m4a]/best[vcodec^=avc1]${alto}/best${alto}/best`, '--merge-output-format', 'mp4', '--remux-video', 'mp4', '--postprocessor-args', 'Merger+ffmpeg_o:-movflags +faststart']
            : ['-f', 'bestaudio/best', '-x', '--audio-format', 'mp3'])];
    const errores = [];
    for (const extra of INTENTOS_YT) {
        job.status = 'downloading'; job.fase = 'bajando'; job.progress = 0;
        try {
            await ytDlp(job, [...comunes, ...extra, `https://www.youtube.com/watch?v=${job.videoId}`]);
            const info = JSON.parse(fs.readFileSync(ficha, 'utf8').trim().split('\n').pop());
            if (!info.filepath || !fs.existsSync(info.filepath)) throw new Error('no encuentro el archivo que bajó');
            return info;
        } catch (e) {
            if (job.cancelado) throw new Error('Cancelada.');
            if (e.fatal) throw e;
            errores.push(e.message); console.warn('[yt-dlp]', job.videoId, extra.join(' ') || '(normal)', '→', e.message);
        }
    }
    throw new Error(errorDeYoutube([...new Set(errores)].join(' ')));
}
// De la carpeta temporal a la biblioteca, ya con su nombre y sus datos.
async function archivar(job, info) {
    const ext = path.extname(info.filepath).toLowerCase(), musica = job.action === 'mp3';
    const f = await fichas.averiguar(path.relative(DIR_DATOS, info.filepath), { info, musica });
    let nombre = (musica && f.seguro && f.artista && nombreDeArchivo(f)) || nombreDeArchivo({ titulo: path.basename(info.filepath, ext) }) || info.id;
    for (let i = 2, base = nombre; fs.existsSync(path.join(DIR_DATOS, nombre + ext)); i++) {
        if (Math.abs((await fichas.medir(nombre + ext)).seg - f.seg) <= 2) { job.yaEstaba = true; return nombre + ext; }   // es la misma: se queda la que había
        nombre = `${base} (${i})`;
    }
    nombre += ext;
    fs.renameSync(info.filepath, path.join(DIR_DATOS, nombre));
    fs.utimesSync(path.join(DIR_DATOS, nombre), new Date(), new Date());
    fichas.pon(nombre, f);
    if (ext === '.mp3') try { await fichas.alArchivo(nombre); } catch (e) { console.warn('[Fichas]', e.message); }
    return nombre;
}

// Ejecución del trabajo
function executeJob(job) {
    return new Promise((resolve) => {
        // ACCIÓN ESPECIAL: Enviar archivo existente a Telegram
        if (job.action === 'telegram_send') {
            job.status = 'downloading'; // visualmente "Enviando..." en la UI
            job.progress = 20;
            job.speed = 'Enviando...';
            job.eta = 'Telegram';
            
            console.log(`[Cola Trabajos] Enviando archivo local a Telegram: ${job.file}`);
            sendFileToTelegram(job.file)
                .then(r => {
                    job.telegram = { ok: true, messageId: r.messageId };
                    job.status = 'completed';
                    job.progress = 100;
                    resolve();
                })
                .catch(err => {
                    job.status = 'failed';
                    job.error = err.message;
                    resolve();
                });
            return;
        }

        ejecutarDescarga(job).catch(err => {
            job.status = 'failed';
            job.error = err.message;
        }).then(resolve);
    });
}

async function ejecutarDescarga(job) {
    const dir = path.join(DIR_TEMPORAL, job.id);
    try {
        fs.mkdirSync(dir, { recursive: true });
        const info = await bajarDeYoutube(job, dir);
        job.status = 'converting'; job.fase = 'datos'; job.progress = 96; job.speed = job.eta = '';
        job.file = await archivar(job, info);
    } finally { fs.rm(dir, { recursive: true, force: true }, () => {}); }

    if (job.action === 'transcribe') {
        job.status = 'transcribing'; job.fase = 'transcribiendo'; job.progress = 20;
        await transcribeAudio(path.join(DIR_DATOS, job.file), job);
        job.texto = job.file.replace(/\.[^/.]+$/, '') + '.txt';
    }

    // AUTO-ENVIAR A TELEGRAM SI EL TRABAJO TIENE EL FLAG ACTIVO
    if (job.sendToTelegram) {
        const ya = job.yaEstaba && getTelegramSentLog()[job.file];
        if (ya && ya.message_id) job.telegram = { ok: true, messageId: ya.message_id, yaEstaba: true };
        else {
            job.status = 'converting'; job.fase = 'enviando'; job.progress = 98;
            try {
                console.log(`[Auto-Telegram] Enviando descarga de trabajo finalizado: ${job.file}`);
                job.telegram = { ok: true, messageId: (await sendFileToTelegram(job.file)).messageId };
            } catch (tgErr) {
                console.error(`[Auto-Telegram Error] Fallo al enviar archivo ${job.file}:`, tgErr.message);
                job.telegram = { ok: false, error: tgErr.message, grande: !!tgErr.grande };
            }
        }
    }
    job.status = 'completed'; job.fase = 'listo'; job.progress = 100;
}

// Helpers de Duplicados locales
function normalizeString(str) {
    if (!str) return '';
    return str
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "") // remover acentos
        .toLowerCase()
        .replace(/[^\w\s]/g, ' ') // remover símbolos
        .replace(/\s+/g, ' ') // colapsar espacios
        .trim();
}

function isSongAlreadyDownloaded(query, localFiles) {
    let artistKeywords = [];
    let songKeywords = [];

    if (query.includes('-')) {
        const [artistPart, songPart] = query.split('-');
        const cleanSong = songPart.replace(/(official video|official audio|music video|vevo|lyrics|lyric video|hq|remix|audio)/gi, '');
        artistKeywords = normalizeString(artistPart).split(' ').filter(w => w.length > 1);
        songKeywords = normalizeString(cleanSong).split(' ').filter(w => w.length > 1);
    } else {
        const cleanQuery = query.replace(/(official video|official audio|music video|vevo|lyrics|lyric video|hq|remix|audio)/gi, '');
        songKeywords = normalizeString(cleanQuery).split(' ').filter(w => w.length > 2);
    }

    for (const file of localFiles) {
        const normalizedFilename = normalizeString(file.name);

        if (artistKeywords.length > 0 && songKeywords.length > 0) {
            const hasArtist = artistKeywords.every(kw => normalizedFilename.includes(kw));
            const hasSong = songKeywords.every(kw => normalizedFilename.includes(kw));
            if (hasArtist && hasSong) return true;
        } else {
            if (songKeywords.length > 0 && songKeywords.every(kw => normalizedFilename.includes(kw))) {
                return true;
            }
        }
    }
    return false;
}

// Helper para escanear recursivamente
function getFilesRecursively(dir, relativeTo = dir) {
    let results = [];
    if (!fs.existsSync(dir)) return results;
    
    const list = fs.readdirSync(dir);
    list.forEach(file => {
        const filePath = path.join(dir, file);
        const stat = fs.statSync(filePath);
        if (stat && stat.isDirectory()) {
            if (file !== 'Backup' && file !== 'Descarga Personalizada') {
                results = results.concat(getFilesRecursively(filePath, relativeTo));
            }
        } else {
            const ext = path.extname(file).toLowerCase();
            if (['.mp3', '.mp4', '.txt'].includes(ext)) {
                results.push({
                    name: path.relative(relativeTo, filePath).replace(/\\/g, '/'),
                    size: stat.size,
                    mtime: stat.mtime,
                    ext: ext
                });
            }
        }
    });
    return results;
}

// Bucle en segundo plano para búsqueda masiva
async function resolveAndQueueSongs(songsList) {
    for (const song of songsList) {
        try {
            console.log(`[Búsqueda Masiva] Buscando en YouTube: "${song}"`);
            
            const videoInfo = await new Promise((resolve, reject) => {
                const ytProcess = spawn('yt-dlp', [`ytsearch1:${song} official audio`, '--dump-json', '--flat-playlist'], { windowsHide: true });
                let stdout = '';
                ytProcess.stdout.on('data', (d) => stdout += d.toString());
                ytProcess.on('close', (code) => {
                    if (code !== 0) return reject(new Error('yt-dlp falló'));
                    try {
                        const parsed = JSON.parse(stdout.trim());
                        resolve(parsed);
                    } catch (e) {
                        reject(new Error('Error parseando json'));
                    }
                });
            });

            if (videoInfo && videoInfo.id) {
                const jobId = `job_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`;
                const job = {
                    id: jobId,
                    videoId: videoInfo.id,
                    title: videoInfo.title || song,
                    action: 'mp3',
                    status: 'pending',
                    progress: 0,
                    speed: '',
                    eta: '',
                    error: null,
                    file: null,
                    sendToTelegram: true, 
                    addedAt: new Date()
                };
                addJob(job);
                console.log(`[Búsqueda Masiva] Encolado trabajo: "${videoInfo.title}" ID: ${videoInfo.id}`);
            }
        } catch (err) {
            console.error(`[Búsqueda Masiva Error] No se pudo procesar "${song}":`, err.message);
            const jobId = `job_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`;
            const job = {
                id: jobId,
                videoId: 'error',
                title: song,
                action: 'mp3',
                status: 'failed',
                progress: 0,
                speed: '',
                eta: '',
                error: `Búsqueda fallida en YouTube: ${err.message}`,
                file: null,
                addedAt: new Date()
            };
            jobs.set(job.id, job);
        }
        await new Promise(r => setTimeout(r, 1500));
    }
}

// Devuelve el ID si el texto es un enlace directo a un video de YouTube (shorts, watch, youtu.be, embed, live)
function extractYoutubeVideoId(text) {
    let parsed;
    try {
        parsed = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
    } catch (e) {
        return null;
    }

    const host = parsed.hostname.toLowerCase().replace(/^(www|m|music)\./, '');
    const segments = parsed.pathname.split('/').filter(Boolean);
    let id = null;

    if (host === 'youtu.be') {
        id = segments[0];
    } else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
        if (segments[0] === 'watch') id = parsed.searchParams.get('v');
        else if (['shorts', 'embed', 'live', 'v'].includes(segments[0])) id = segments[1];
    }

    return id && /^[\w-]{11}$/.test(id) ? id : null;
}

// --- Endpoints de API ---

// 1. Buscar videos en Youtube
app.get('/api/search', (req, res) => {
    const query = req.query.q;
    if (!query) return res.status(400).json({ error: 'Búsqueda requerida' });

    console.log(`Buscando en YouTube: ${query}`);
    // Un enlace directo se consulta tal cual: como texto de búsqueda YouTube no devuelve nada
    const videoId = extractYoutubeVideoId(query);
    const searchArgs = videoId
        ? ['--dump-json', '--no-playlist', `https://www.youtube.com/watch?v=${videoId}`]
        : [`ytsearch15:${query}`, '--dump-json', '--flat-playlist'];
    const process = spawn('yt-dlp', searchArgs, { windowsHide: true });

    let stdout = '';
    let stderr = '';

    process.stdout.on('data', (data) => { stdout += data.toString(); });
    process.stderr.on('data', (data) => { stderr += data.toString(); });

    process.on('close', (code) => {
        if (code !== 0) {
            return res.status(500).json({ error: 'La búsqueda falló', details: stderr });
        }

        try {
            const locales = getFilesRecursively(DIR_DATOS);
            const results = stdout.trim().split('\n')
                .filter(line => line.trim().startsWith('{'))
                .map(line => {
                    const data = JSON.parse(line);
                    return {
                        id: data.id,
                        title: data.title,
                        thumbnail: data.thumbnail || ((data.thumbnails && data.thumbnails.length > 0) ? data.thumbnails[0].url : `https://i.ytimg.com/vi/${data.id}/hqdefault.jpg`),
                        url: data.url || `https://www.youtube.com/watch?v=${data.id}`,
                        duration: data.duration_string || 'N/A',
                        channel: data.channel || data.uploader || '',
                        seconds: Math.round(data.duration || 0),
                        owned: isSongAlreadyDownloaded(data.title || '', locales),
                        isPlaylist: data._type === 'playlist' || data.webpage_url_basename === 'playlist' || (data.url && data.url.includes('list='))
                    };
                });
            res.json(results);
        } catch (e) {
            res.status(500).json({ error: 'Error parseando resultados de búsqueda' });
        }
    });
});

// 2. Obtener lista de reproducción
app.get('/api/playlist-details', (req, res) => {
    const url = req.query.url;
    if (!url) return res.status(400).json({ error: 'URL requerida' });

    console.log(`Obteniendo lista de reproducción: ${url}`);
    const process = spawn('yt-dlp', ['--dump-json', '--flat-playlist', '--playlist-items', '1-30', url], { windowsHide: true });

    let stdout = '';
    let stderr = '';

    process.stdout.on('data', (data) => { stdout += data.toString(); });
    process.stderr.on('data', (data) => { stderr += data.toString(); });

    process.on('close', (code) => {
        if (code !== 0) {
            return res.status(500).json({ error: 'Fallo al leer la lista', details: stderr });
        }

        try {
            const lines = stdout.trim().split('\n').filter(line => line.trim().startsWith('{'));
            const videos = lines.map(line => {
                const data = JSON.parse(line);
                return {
                    id: data.id,
                    title: data.title,
                    thumbnail: (data.thumbnails && data.thumbnails.length > 0) ? data.thumbnails[0].url : `https://i.ytimg.com/vi/${data.id}/hqdefault.jpg`,
                    duration: data.duration_string || 'N/A',
                    channel: data.channel || data.uploader || '',
                    seconds: Math.round(data.duration || 0)
                };
            });
            res.json({ title: 'Lista de Reproducción', videos });
        } catch (e) {
            res.status(500).json({ error: 'Error parseando la lista de reproducción' });
        }
    });
});

// 3. Crear trabajos de descarga/transcripción
app.post('/api/action', (req, res) => {
    const { id, ids, action, title, videos, playlistTitle } = req.body;
    // Opcionales: enviarlo al terminar, idioma de la transcripción ('auto', 'es', 'en') y calidad del video
    const extra = { sendToTelegram: req.body.sendToTelegram === true, idioma: ['auto', 'es', 'en'].includes(req.body.idioma) ? req.body.idioma : undefined, calidad: +req.body.calidad || undefined };
    const creados = [];

    if (videos && Array.isArray(videos)) {
        console.log(`Añadiendo a la cola: ${videos.length} videos en acción: ${action}`);
        videos.forEach(v => {
            const jobId = `job_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`;
            const job = {
                id: jobId,
                videoId: v.id,
                title: v.title || `Video_${v.id}`,
                action: action,
                status: 'pending',
                progress: 0,
                speed: '',
                eta: '',
                error: null,
                file: null,
                ...extra,
                addedAt: new Date()
            };
            addJob(job);
            creados.push(jobId);
        });
        return res.json({ message: 'Lote añadido a la cola de descargas', count: videos.length, jobs: creados });
    }

    const actionIds = ids || [id];

    if (!actionIds || actionIds.length === 0 || !action) {
        return res.status(400).json({ error: 'ID de video y acción requerida' });
    }

    console.log(`Añadiendo a la cola: ${actionIds.length} ítems en acción: ${action}`);

    actionIds.forEach(vidId => {
        const jobId = `job_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`;
        const job = {
            id: jobId,
            videoId: vidId,
            title: title || `Video_${vidId}`,
            action: action,
            status: 'pending',
            progress: 0,
            speed: '',
            eta: '',
            error: null,
            file: null,
            ...extra,
            addedAt: new Date()
        };
        addJob(job);
        creados.push(jobId);
    });

    res.json({ message: 'Lote añadido a la cola de descargas', count: actionIds.length, jobs: creados });
});

// 4. Obtener estado de trabajos
app.get('/api/jobs', (req, res) => {
    const jobsList = Array.from(jobs.values()).sort((a, b) => b.addedAt - a.addedAt);
    res.json(jobsList);
});

// 4b. Cancelar un trabajo que espera o que se está bajando
app.post('/api/jobs/cancel', (req, res) => {
    const job = jobs.get(String((req.body && req.body.id) || ''));
    if (!job || !['pending', 'downloading'].includes(job.status) || job.action === 'telegram_send') return res.status(409).json({ error: 'Ese trabajo ya no se puede cancelar.' });
    job.cancelado = true;
    if (job.status === 'pending') { job.status = 'failed'; job.error = 'Cancelada.'; }
    else if (bajando.has(job.id)) bajando.get(job.id).kill();
    res.json({ ok: true });
});

// 5. Biblioteca local: Listar archivos
app.get('/api/library', (req, res) => {
    try {
        const files = getFilesRecursively(DIR_DATOS);
        res.json(files);
    } catch (e) {
        res.status(500).json({ error: 'Fallo al escanear la biblioteca local', details: e.message });
    }
});

// 6. Biblioteca local: Borrar archivo
app.delete('/api/library', (req, res) => {
    const relPath = req.query.file;
    if (!relPath) return res.status(400).json({ error: 'Ruta de archivo requerida' });

    try {
        const safePath = path.resolve(DIR_DATOS, relPath);
        
        if (!safePath.startsWith(DIR_DATOS)) {
            return res.status(403).json({ error: 'Acceso denegado' });
        }

        if (fs.existsSync(safePath)) {
            fs.unlinkSync(safePath);
            
            // ELIMINAR DEL REGISTRO DE TELEGRAM TAMBIÉN SI EXISTE
            removeFileFromTelegramLog(relPath);
            fichas.quitar(relPath);

            res.json({ message: 'Archivo eliminado correctamente' });
        } else {
            res.status(404).json({ error: 'El archivo no existe' });
        }
    } catch (e) {
        res.status(500).json({ error: 'Error al eliminar el archivo', details: e.message });
    }
});

// 7. Ajustes: Obtener configuración
app.get('/api/settings', (req, res) => {
    const key = process.env.OPENAI_API_KEY || '';
    const maskedKey = key ? (key.substring(0, 7) + '••••••••' + key.substring(key.length - 4)) : '';
    
    const tgToken = process.env.TELEGRAM_BOT_TOKEN || '';
    const maskedTgToken = tgToken ? (tgToken.substring(0, 6) + '••••••••' + tgToken.substring(tgToken.length - 4)) : '';
    const tgChatId = process.env.TELEGRAM_CHAT_ID || '';
    const maskedTgChatId = tgChatId ? (tgChatId.substring(0, 3) + '••••••••' + tgChatId.substring(tgChatId.length - 2)) : '';
    
    const geminiKey = process.env.GEMINI_API_KEY || '';
    const maskedGeminiKey = geminiKey ? (geminiKey.substring(0, 7) + '••••••••' + geminiKey.substring(geminiKey.length - 4)) : '';

    res.json({ 
        hasApiKey: !!key, 
        maskedKey: maskedKey,
        hasTgToken: !!tgToken,
        maskedTgToken: maskedTgToken,
        hasTgChatId: !!tgChatId,
        maskedTgChatId: maskedTgChatId,
        hasGeminiKey: !!geminiKey,
        maskedGeminiKey: maskedGeminiKey
    });
});

// 8. Ajustes: Guardar configuración
app.post('/api/settings', (req, res) => {
    const { apiKey, tgToken, tgChatId, geminiKey } = req.body;

    try {
        if (apiKey !== undefined && apiKey !== '') process.env.OPENAI_API_KEY = apiKey;
        if (tgToken !== undefined && tgToken !== '') process.env.TELEGRAM_BOT_TOKEN = tgToken;
        if (tgChatId !== undefined && tgChatId !== '') process.env.TELEGRAM_CHAT_ID = tgChatId;
        if (geminiKey !== undefined && geminiKey !== '') process.env.GEMINI_API_KEY = geminiKey;
        
        if (!fs.existsSync(DIR_SCRIPT)) {
            fs.mkdirSync(DIR_SCRIPT, { recursive: true });
        }
        
        let envContent = '';
        envContent += `OPENAI_API_KEY=${process.env.OPENAI_API_KEY || ''}\n`;
        envContent += `TELEGRAM_BOT_TOKEN=${process.env.TELEGRAM_BOT_TOKEN || ''}\n`;
        envContent += `TELEGRAM_CHAT_ID=${process.env.TELEGRAM_CHAT_ID || ''}\n`;
        envContent += `GEMINI_API_KEY=${process.env.GEMINI_API_KEY || ''}\n`;
        
        fs.writeFileSync(path.join(DIR_SCRIPT, 'config.env'), envContent, 'utf8');
        res.json({ message: 'Configuración guardada correctamente' });
    } catch (e) {
        res.status(500).json({ error: 'Fallo al escribir la configuración', details: e.message });
    }
});

// 9. Telegram: Enviar archivo
app.post('/api/telegram/send', async (req, res) => {
    const { filename } = req.body;
    if (!filename) return res.status(400).json({ error: 'Nombre de archivo requerido' });

    try {
        const r = await sendFileToTelegram(filename);
        res.json({ messageId: r.messageId, message: 'Archivo enviado correctamente a Telegram.' });
    } catch (e) {
        res.status(500).json({ error: 'Fallo al enviar a Telegram', details: e.message, grande: !!e.grande });
    }
});

// 10. Procesamiento Masivo: Validar y encolar
app.post('/api/action/bulk', (req, res) => {
    const { songs } = req.body;
    if (!songs || !Array.isArray(songs) || songs.length === 0) {
        return res.status(400).json({ error: 'Listado de canciones requerido' });
    }

    console.log(`[Búsqueda Masiva] Recibidas ${songs.length} canciones.`);

    try {
        const localFiles = getFilesRecursively(DIR_DATOS);
        const skippedSongs = [];
        const songsToProcess = [];

        songs.forEach(song => {
            if (isSongAlreadyDownloaded(song, localFiles)) {
                skippedSongs.push(song);
            } else {
                songsToProcess.push(song);
            }
        });

        if (songsToProcess.length > 0) {
            resolveAndQueueSongs(songsToProcess);
        }

        res.json({
            queuedCount: songsToProcess.length,
            skippedSongs: skippedSongs
        });
    } catch (e) {
        console.error("Fallo en procesamiento masivo:", e);
        res.status(500).json({ error: 'Fallo interno al procesar el lote masivo', details: e.message });
    }
});

// 11. Telegram Sync: Obtener estado de sincronización
app.get('/api/telegram/sync-status', (req, res) => {
    try {
        const localFiles = getFilesRecursively(DIR_DATOS);
        const log = getTelegramSentLog();
        const sent = [];
        const unsent = [];
        const unregularized = [];

        localFiles.forEach(file => {
            if (log[file.name]) {
                sent.push(file.name);
            } else {
                if (isFilenameRegularized(file.name)) {
                    unsent.push(file.name);
                } else {
                    unregularized.push(file.name);
                }
            }
        });

        res.json({ sent, unsent, unregularized });
    } catch (e) {
        res.status(500).json({ error: 'Error al escanear la sincronización', details: e.message });
    }
});

// 12. Telegram Sync: Marcar como enviado
app.post('/api/telegram/sync-mark-sent', (req, res) => {
    const { filenames, messageId } = req.body;
    if (!filenames || !Array.isArray(filenames)) {
        return res.status(400).json({ error: 'Nombres de archivos requeridos' });
    }

    try {
        const chatId = process.env.TELEGRAM_CHAT_ID || 'sync_manual';
        // message_id = 0 para marcas manuales. El panel sí sabe el número cuando sube él un video grande.
        const numero = filenames.length === 1 && Number.isInteger(messageId) && messageId > 0 ? messageId : 0;
        filenames.forEach(filename => {
            markFileAsSentToTelegram(filename, chatId, numero);
        });
        res.json({ message: 'Archivos marcados como enviados localmente.' });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// 13. Telegram Sync: Encolar envíos masivos
app.post('/api/telegram/sync-send-batch', (req, res) => {
    const { filenames } = req.body;
    if (!filenames || !Array.isArray(filenames)) {
        return res.status(400).json({ error: 'Nombres de archivos requeridos' });
    }

    console.log(`[Telegram Sync] Encolando lote de envío de ${filenames.length} archivos.`);

    filenames.forEach(filename => {
        const jobId = `job_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`;
        const job = {
            id: jobId,
            videoId: 'local',
            title: path.basename(filename),
            action: 'telegram_send',
            status: 'pending',
            progress: 0,
            speed: 'Cola...',
            eta: 'Telegram',
            error: null,
            file: filename,
            addedAt: new Date()
        };
        addJob(job);
    });

    res.json({ message: 'Archivos agregados a la cola de procesamiento.', count: filenames.length });
});

// 14. Telegram Sync: Borrar de Telegram
app.post('/api/telegram/delete', async (req, res) => {
    const { filename } = req.body;
    if (!filename) return res.status(400).json({ error: 'Nombre de archivo requerido' });

    const log = getTelegramSentLog();
    const entry = log[filename];

    if (!entry) {
        return res.status(400).json({ error: 'El archivo no está registrado en el historial de envíos de Telegram.' });
    }

    const botToken = process.env.TELEGRAM_BOT_TOKEN;
    if (!botToken) {
        return res.status(400).json({ error: 'Token del Bot no configurado.' });
    }

    const { chat_id, message_id } = entry;

    // Si fue marcado manual (message_id = 0), solo quitamos del log
    if (message_id === 0 || !chat_id) {
        removeFileFromTelegramLog(filename);
        return res.json({ message: 'Registro de envío manual eliminado correctamente.' });
    }

    try {
        console.log(`[Telegram Delete] Borrando mensaje de Telegram: Chat: ${chat_id}, Msg: ${message_id}`);
        const response = await fetch(`https://api.telegram.org/bot${botToken}/deleteMessage`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                chat_id: chat_id,
                message_id: message_id
            })
        });

        if (!response.ok) {
            const errText = await response.text();
            // Si el mensaje no existe o ya fue eliminado, procedemos de todos modos a limpiar el registro local
            if (response.status === 400 && (errText.includes("message to delete not found") || errText.includes("message can't be deleted"))) {
                console.warn(`[Telegram Delete] Mensaje no encontrado en Telegram, limpiando registro local.`);
            } else {
                throw new Error(`Telegram API deleteMessage error: ${response.statusText} - ${errText}`);
            }
        }

        removeFileFromTelegramLog(filename);
        res.json({ message: 'Archivo eliminado correctamente de Telegram.' });
    } catch (e) {
        console.error("Error al borrar en Telegram:", e);
        res.status(500).json({ error: 'Error al borrar de Telegram', details: e.message });
    }
});

// 15. Telegram Sync: Sugerir nombre regularizado usando Gemini API
app.post('/api/telegram/regularize', async (req, res) => {
    const { filename } = req.body;
    if (!filename) return res.status(400).json({ error: 'Nombre de archivo requerido.' });

    const geminiKey = process.env.GEMINI_API_KEY;
    if (!geminiKey) {
        return res.status(400).json({ error: 'Clave API de Gemini no configurada. Por favor, configúrala en Ajustes.' });
    }

    try {
        console.log(`[Gemini Regularize] Solicitando sugerencia para: ${filename}`);
        const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${geminiKey}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                contents: [{
                    parts: [{
                        text: `Identify the artist and the song title from this filename: "${filename}".
Return ONLY the cleaned and standardized name in the format "Artist - Song Title".
Do not include any file extension, markdown formatting, quotes, explanation, conversational text, or extra symbols.
If you cannot identify the artist and song title, reply with "UNKNOWN".`
                    }]
                }]
            })
        });

        if (!response.ok) {
            const errText = await response.text();
            throw new Error(`Gemini API error: ${response.statusText} - ${errText}`);
        }

        const resJson = await response.json();
        let text = '';
        if (resJson.candidates && resJson.candidates[0] && resJson.candidates[0].content && resJson.candidates[0].content.parts && resJson.candidates[0].content.parts[0]) {
            text = resJson.candidates[0].content.parts[0].text.trim();
        }

        // Limpiar comillas innecesarias
        text = text.replace(/^["']|["']$/g, '').trim();

        console.log(`[Gemini Regularize] Respuesta de Gemini: ${text}`);
        res.json({ suggestedName: text === 'UNKNOWN' ? '' : text });
    } catch (e) {
        console.error("Error al regularizar con Gemini:", e);
        res.status(500).json({ error: 'Fallo al conectar con Gemini API', details: e.message });
    }
});

// 16. Biblioteca: Renombrar archivo y mantener integridad
app.post('/api/library/rename', (req, res) => {
    const { oldFilename, newFilename } = req.body;
    if (!oldFilename || !newFilename) {
        return res.status(400).json({ error: 'Nombre de archivo actual y nuevo son requeridos.' });
    }

    try {
        renombrarArchivo(oldFilename, newFilename);
        // Un video no tiene otro sitio donde corregir su título, y es lo que Telegram pone debajo: pasa a ser su nombre nuevo.
        if (/\.mp4$/i.test(newFilename) && fichas.de(newFilename)) fichas.editar(newFilename, { titulo: path.basename(newFilename, path.extname(newFilename)), artista: '' });
        res.json({ message: 'Archivo renombrado correctamente.', newFilename });
    } catch (e) {
        if (!e.http) console.error("Error al renombrar archivo:", e);
        res.status(e.http || 500).json(e.http ? { error: e.message } : { error: 'Fallo al renombrar el archivo', details: e.message });
    }
});
const falloHttp = (http, m) => Object.assign(new Error(m), { http });
function renombrarArchivo(oldFilename, newFilename) {
    {
        const safeOldPath = path.resolve(DIR_DATOS, oldFilename);
        const safeNewPath = path.resolve(DIR_DATOS, newFilename);

        if (!safeOldPath.startsWith(DIR_DATOS) || !safeNewPath.startsWith(DIR_DATOS)) {
            throw falloHttp(403, 'Acceso denegado.');
        }

        if (!fs.existsSync(safeOldPath)) {
            throw falloHttp(404, 'El archivo original no existe.');
        }

        if (fs.existsSync(safeNewPath) && safeOldPath.toLowerCase() !== safeNewPath.toLowerCase()) {
            throw falloHttp(400, 'Ya existe un archivo con el nuevo nombre.');
        }

        // Físicamente renombrar el archivo principal
        fs.renameSync(safeOldPath, safeNewPath);
        console.log(`[Rename] Archivo principal renombrado: ${oldFilename} -> ${newFilename}`);

        // Renombrar archivos asociados (.mp3, .mp4, .txt) con el mismo nombre base
        const oldExt = path.extname(oldFilename);
        const oldBase = oldFilename.substring(0, oldFilename.length - oldExt.length);
        const newExt = path.extname(newFilename);
        const newBase = newFilename.substring(0, newFilename.length - newExt.length);

        const extensions = ['.mp3', '.mp4', '.txt'];
        const log = getTelegramSentLog();
        let logUpdated = false;

        // Actualizar el log del archivo principal si existía
        if (log[oldFilename]) {
            log[newFilename] = log[oldFilename];
            delete log[oldFilename];
            logUpdated = true;
        }

        extensions.forEach(ext => {
            if (ext === oldExt) return;
            const potentialOldPath = path.resolve(DIR_DATOS, oldBase + ext);
            const potentialNewPath = path.resolve(DIR_DATOS, newBase + ext);

            if (fs.existsSync(potentialOldPath)) {
                fs.renameSync(potentialOldPath, potentialNewPath);
                console.log(`[Rename] Archivo asociado renombrado: ${oldBase + ext} -> ${newBase + ext}`);

                const relPotentialOld = (oldBase + ext).replace(/\\/g, '/');
                const relPotentialNew = (newBase + ext).replace(/\\/g, '/');
                if (log[relPotentialOld]) {
                    log[relPotentialNew] = log[relPotentialOld];
                    delete log[relPotentialOld];
                    logUpdated = true;
                }
            }
        });

        if (logUpdated) {
            fs.writeFileSync(LOG_TELEGRAM_ENVIADOS, JSON.stringify(log, null, 2), 'utf8');
            console.log(`[Rename] Registro de Telegram actualizado.`);
        }

        fichas.renombrar(oldFilename, newFilename);
    }
}

// ---- Fichas: ordenar la música (2026-12-27) ----------------------------------------
// Las usa el reproductor del panel Sentinel Phone, de servidor a servidor.
app.get('/api/estado', (req, res) => {
    res.json({ ok: true, fichas: true, chat: process.env.TELEGRAM_CHAT_ID || '', telegram: !!(process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID), openai: !!process.env.OPENAI_API_KEY,
        catalogo: fichas.t.ajustes.catalogo, activos: [...jobs.values()].filter(j => !['completed', 'failed'].includes(j.status)).length });
});

// Una sola tarea larga a la vez, en segundo plano. Lo hecho queda guardado: si se corta, se sigue por donde iba.
const tarea = { que: '', total: 0, hechas: 0, mal: 0, ahora: '', aviso: '', parar: false };
function empezarTarea(que, nombres, paso) {
    if (tarea.que) throw falloHttp(409, 'Ya hay una tarea en marcha. Espera a que termine o párala.');
    Object.assign(tarea, { que, total: nombres.length, hechas: 0, mal: 0, ahora: '', aviso: '', parar: false });
    (async () => {
        let seguidos = 0;
        for (const n of nombres) {
            if (tarea.parar) break;
            tarea.ahora = n;
            try { await paso(n); seguidos = 0; } catch (e) {
                console.warn(`[Fichas] ${que}: ${n}:`, e.message);
                tarea.mal++; fichas.anotarFallo(e.nombre || n, e.message);
                if (++seguidos >= 4) { tarea.aviso = `Se paró después de cuatro fallos seguidos. El último: ${e.message}`; break; }
            }
            tarea.hechas++;
        }
        tarea.que = ''; tarea.ahora = '';
    })();
}
const rutaFicha = fn => async (req, res) => {
    try { res.json((await fn(req.body || {}, req)) || { ok: true }); } catch (e) { if (!e.http) console.warn('[Fichas]', e.message); res.status(e.http || 400).json({ error: e.message }); }
};
const mp3s = () => getFilesRecursively(DIR_DATOS).filter(f => f.ext === '.mp3');
const pedidos = l => { const hay = new Set(mp3s().map(f => f.name)); return (Array.isArray(l) ? l : []).map(String).filter(n => hay.has(n)); };

app.get('/api/fichas', rutaFicha(() => {
    const log = getTelegramSentLog(), veces = new Map();
    const canciones = mp3s().map(a => {
        const f = fichas.de(a.name), id = (log[a.name] && log[a.name].message_id) || 0, { hecha, ...x } = f || {};
        const k = f && f.artista ? llano(principal(f.artista)) + '|' + llano(principal(f.titulo)) : ''; if (k) veces.set(k, (veces.get(k) || 0) + 1);
        return { ...x, nombre: a.name, id, mtime: +a.mtime, estado: fichas.estado(a.name, id > 0), k };
    });
    for (const c of canciones) { if (c.k && veces.get(c.k) > 1) c.repetida = true; delete c.k; }
    return { canciones, tarea, catalogo: fichas.t.ajustes.catalogo, chat: process.env.TELEGRAM_CHAT_ID || '' };
}));
app.post('/api/fichas/ajustes', rutaFicha(({ catalogo }) => { fichas.t.ajustes.catalogo = catalogo === true; fichas.guardar(); }));
// Averiguar los datos. Pulsar el botón es el permiso para consultar el catálogo; solo viaja el nombre de cada canción.
app.post('/api/fichas/buscar', rutaFicha(({ nombres }) => {
    const l = nombres ? pedidos(nombres) : mp3s().map(f => f.name).filter(n => { const f = fichas.de(n); return !f || f.aviso || (f.de !== 'mano' && !f.seguro); });
    if (!l.length) throw falloHttp(400, 'No queda ninguna canción por buscar.');
    empezarTarea('buscar', l, async n => { const antes = fichas.de(n), f = await fichas.averiguar(n, { catalogo: true }); if (antes) { f.portada ||= antes.portada || ''; if (antes.video) f.video ||= antes.video; } fichas.pon(n, f); if (f.aviso) throw new Error(f.aviso); });
    return { ok: true, total: l.length };
}));
app.post('/api/fichas/aplicar', rutaFicha(({ nombres, renombrar }) => {
    const l = pedidos(nombres).filter(n => fichas.de(n));
    if (!l.length) throw falloHttp(400, 'Elige al menos una canción.');
    empezarTarea('aplicar', l, async n => {
        const f = fichas.de(n);
        if (renombrar !== false && f.artista) {
            const nuevo = path.posix.join(path.posix.dirname(n), nombreDeArchivo(f) + '.mp3').replace(/^\.\//, '');
            if (nuevo !== n && (nuevo.toLowerCase() === n.toLowerCase() || !fs.existsSync(path.join(DIR_DATOS, nuevo)))) { renombrarArchivo(n, nuevo); n = nuevo; }
        }
        try {
            await fichas.alArchivo(n);
            const envio = getTelegramSentLog()[n];
            if (envio && envio.message_id && fichas.estado(n, true) !== 'hecha') await corregirEnTelegram(n, envio);
        } catch (e) { throw Object.assign(e, { nombre: n }); }
    });
    return { ok: true, total: l.length };
}));
app.post('/api/fichas/parar', rutaFicha(() => { tarea.parar = true; }));
const deApple = u => /^https:\/\/[\w-]+\.mzstatic\.com\/[^\s"'<>]+$/.test(u) || (!!process.env.CATALOGO_URL && u.startsWith(process.env.CATALOGO_URL + '/'));   // lo segundo, solo en las pruebas
app.post('/api/fichas/guardar', rutaFicha(async ({ nombre, portadaUrl, ...c }) => {
    if (!pedidos([nombre]).length) throw falloHttp(404, 'Esa canción no está en la biblioteca.');
    const f = fichas.editar(nombre, c);
    if (portadaUrl) { if (!deApple(String(portadaUrl))) throw falloHttp(400, 'Esa imagen no vale.'); f.portada = await fichas.guardarPortada(portadaUrl); }
    fichas.guardar();
    return { ok: true, ficha: f };
}));
// Para las dudosas: lo que ofrece el catálogo, y elige el dueño.
app.post('/api/fichas/candidatas', rutaFicha(async ({ texto }) => {
    const t = String(texto || '').trim().slice(0, 150); if (!t) throw falloHttp(400, 'Escribe el artista y el título.');
    const vistas = new Set();
    return { lista: (await fichas.preguntar(t)).map(c => ({ ...elegir({ artista: c.artistName || '', titulo: c.trackName || '' }, [c]), seg: Math.round((c.trackTimeMillis || 0) / 1000) })).filter(c => { const k = [c.titulo, c.artista, c.album].join('|'); return c.titulo && !vistas.has(k) && vistas.add(k); }).slice(0, 8) };
}));
app.get('/api/fichas/imagen', async (req, res) => {
    const u = String(req.query.u || ''); if (!deApple(u)) return res.status(400).end();
    try { const r = await fetch(u, { signal: AbortSignal.timeout(15000), redirect: 'error' }); if (!r.ok || !/^image\//.test(r.headers.get('content-type') || '')) return res.status(404).end(); res.type(r.headers.get('content-type')).set('Cache-Control', 'private, max-age=86400').send(Buffer.from(await r.arrayBuffer())); } catch { res.status(404).end(); }
});
app.get('/api/fichas/portada/:n', (req, res) => {
    const p = fichas.rutaPortada(req.params.n); if (!p) return res.status(404).end();
    res.set('Cache-Control', 'private, max-age=31536000, immutable').sendFile(p);
});
// Lo que hace falta para que el panel suba un video que al bot no le cabe.
app.get('/api/fichas/envio', rutaFicha(async (_b, req) => {
    const n = String(req.query.f || ''); rutaEnBiblioteca(n); if (!/\.mp4$/i.test(n)) throw falloHttp(400, 'Solo para videos.');
    const f = await fichas.asegurar(n, { musica: false }), m = await fichas.medir(n), mini = await fichas.miniatura(n, null);
    return { titulo: f.titulo, seg: m.seg, ancho: m.ancho, alto: m.alto, mini: mini ? mini.toString('base64') : '' };
}));


// En las dos direcciones locales: «localhost» puede ser cualquiera de ellas. Sin IPv6 basta la primera.
for (const casa of ['127.0.0.1', '::1']) app.listen(port, casa, e => {
    if (!e) { if (casa === '127.0.0.1') console.log(`YouTube Pro Server running at http://localhost:${port}`); return; }
    if (casa === '127.0.0.1') throw e;
    console.warn('Sin IPv6 local:', e.message);
});
