const express = require('express');
const cors = require('cors');
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const PDFDocument = require('pdfkit');
require('dotenv').config({ path: path.resolve(__dirname, '../Script/config.env') });

const app = express();
const port = 3333;

app.use(cors());
app.use(express.json());
app.use(express.static('public'));

const DIR_DATOS = path.resolve(__dirname, '../Datos');
const DIR_SCRIPT = path.resolve(__dirname, '../Script');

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
        formData.append('language', 'es');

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
            formData.append('language', 'es');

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

// Envío a Telegram Helper
async function sendFileToTelegram(filename) {
    const botToken = process.env.TELEGRAM_BOT_TOKEN;
    const chatId = process.env.TELEGRAM_CHAT_ID;

    if (!botToken || !chatId) {
        throw new Error('Telegram Bot Token o Chat ID no configurados.');
    }

    const filePath = path.resolve(DIR_DATOS, filename);
    if (!filePath.startsWith(DIR_DATOS) || !fs.existsSync(filePath)) {
        throw new Error('El archivo no existe en el servidor.');
    }

    const stats = fs.statSync(filePath);
    const fileSizeMB = stats.size / (1024 * 1024);
    
    if (fileSizeMB > 49.9) {
        throw new Error(`El archivo supera el límite de 50MB de Telegram (${fileSizeMB.toFixed(1)}MB).`);
    }

    const ext = path.extname(filename).toLowerCase();
    let apiMethod = 'sendDocument';
    let paramName = 'document';
    let finalFilePath = filePath;
    let isTempFile = false;

    if (ext === '.mp3') {
        apiMethod = 'sendAudio';
        paramName = 'audio';
    } else if (ext === '.mp4') {
        apiMethod = 'sendVideo';
        paramName = 'video';
    } else if (ext === '.txt') {
        apiMethod = 'sendDocument';
        paramName = 'document';
        
        const pdfFilename = filename.replace(/\.txt$/i, '.pdf');
        finalFilePath = path.resolve(DIR_DATOS, `temp_${Date.now()}_${path.basename(pdfFilename)}`);
        isTempFile = true;

        await new Promise((resolvePDF, rejectPDF) => {
            const doc = new PDFDocument({ margin: 50, size: 'A4' });
            const writeStream = fs.createWriteStream(finalFilePath);
            
            doc.pipe(writeStream);
            
            const title = path.basename(filename, '.txt');
            doc.font('Helvetica-Bold').fontSize(18).text(title, { align: 'center' });
            doc.moveDown(1.5);
            
            const textContent = fs.readFileSync(filePath, 'utf8');
            doc.font('Helvetica').fontSize(11).lineGap(4).text(textContent, {
                align: 'justify',
                paragraphGap: 10
            });
            
            doc.end();
            
            writeStream.on('finish', () => resolvePDF());
            writeStream.on('error', (err) => rejectPDF(err));
        });
    }

    const fileBuffer = fs.readFileSync(finalFilePath);
    let mimeType = 'application/octet-stream';
    if (ext === '.mp3') mimeType = 'audio/mp3';
    else if (ext === '.mp4') mimeType = 'video/mp4';
    else if (ext === '.txt') mimeType = 'application/pdf';

    const fileBlob = new Blob([fileBuffer], { type: mimeType });
    const formData = new FormData();
    
    const tgFilename = ext === '.txt' ? path.basename(filename).replace(/\.txt$/i, '.pdf') : path.basename(filename);
    
    formData.append(paramName, fileBlob, tgFilename);
    formData.append('chat_id', chatId);

    if (ext === '.txt') {
        formData.append('caption', `Transcripción en PDF: ${path.basename(filename, '.txt')}`);
    } else {
        formData.append('caption', `Archivo enviado desde Techno Beat: ${tgFilename}`);
    }

    const tgResponse = await fetch(`https://api.telegram.org/bot${botToken}/${apiMethod}`, {
        method: 'POST',
        body: formData
    });

    if (isTempFile && fs.existsSync(finalFilePath)) {
        fs.unlinkSync(finalFilePath);
    }

    if (!tgResponse.ok) {
        const errText = await tgResponse.text();
        throw new Error(`Error API Telegram: ${tgResponse.statusText} - ${errText}`);
    }

    const resJson = await tgResponse.json();
    const messageId = resJson.result.message_id;

    // Guardar en log local
    markFileAsSentToTelegram(filename, chatId, messageId);

    return { chatId, messageId };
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
                .then(() => {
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

        const downloadFolder = DIR_DATOS;
        job.status = 'downloading';
        job.progress = 0;

        let cmdArgs = [];
        let filePath = '';
        const url = `https://www.youtube.com/watch?v=${job.videoId}`;

        if (job.action === 'mp4') {
            cmdArgs = [
                '-f', 'bestvideo[vcodec^=avc1]+bestaudio[ext=m4a]/best[vcodec^=avc1]/best',
                '--merge-output-format', 'mp4',
                '-o', `${downloadFolder}/%(title)s.%(ext)s`,
                '--cookies-from-browser', 'firefox',
                '--extractor-args', 'youtube:player_client=mweb,web_creator',
                url
            ];
        } else {
            cmdArgs = [
                '-x',
                '--audio-format', 'mp3',
                '-o', `${downloadFolder}/%(title)s.%(ext)s`,
                '--cookies-from-browser', 'firefox',
                '--extractor-args', 'youtube:player_client=mweb,web_creator',
                url
            ];
        }

        console.log(`Ejecutando yt-dlp con argumentos:`, cmdArgs);
        const ytProcess = spawn('yt-dlp', cmdArgs, { windowsHide: true });

        ytProcess.stdout.on('data', (data) => {
            const lines = data.toString().split('\n');
            for (const line of lines) {
                const progressRegex = /\[download\]\s+(\d+\.\d+)%\s+of\s+\S+\s+at\s+(\S+)\s+ETA\s+(\S+)/;
                const match = line.match(progressRegex);
                if (match) {
                    job.progress = parseFloat(match[1]);
                    job.speed = match[2];
                    job.eta = match[3];
                }

                const destMatch = line.match(/Destination:\s+(.+)/);
                if (destMatch) {
                    filePath = destMatch[1].trim();
                }

                const alreadyMatch = line.match(/(?:\[download\]\s+)?(.+?)\s+has already been downloaded/);
                if (alreadyMatch) {
                    filePath = alreadyMatch[1].trim();
                }

                const mergerMatch = line.match(/\[Merger\]\s+Merging\s+formats\s+into\s+(.+)/);
                if (mergerMatch) {
                    filePath = mergerMatch[1].replace(/^["']|["']$/g, '').trim();
                }
            }
        });

        ytProcess.stderr.on('data', (data) => {
            const line = data.toString();
            if (line.includes('ERROR:')) {
                console.error(`[yt-dlp error] ${line}`);
            }
        });

        ytProcess.on('close', async (code) => {
            if (code !== 0) {
                job.status = 'failed';
                job.error = `yt-dlp falló con código ${code}`;
                resolve();
                return;
            }

            if (!filePath || !fs.existsSync(filePath)) {
                try {
                    const ext = (job.action === 'mp4') ? '.mp4' : '.mp3';
                    const files = fs.readdirSync(downloadFolder);
                    const candidateFiles = files.map(f => {
                        const fp = path.join(downloadFolder, f);
                        const stat = fs.statSync(fp);
                        return { fp, mtime: stat.mtimeMs };
                    })
                    .filter(f => f.fp.endsWith(ext))
                    .sort((a, b) => b.mtime - a.mtime);

                    if (candidateFiles.length > 0) {
                        filePath = candidateFiles[0].fp;
                    }
                } catch (e) {
                    console.error("Fallo buscando archivo en fallback:", e);
                }
            }

            if (!filePath || !fs.existsSync(filePath)) {
                job.status = 'failed';
                job.error = 'No se encontró el archivo descargado en el servidor.';
                resolve();
                return;
            }

            job.file = path.basename(filePath);

            if (job.action === 'transcribe') {
                try {
                    job.status = 'transcribing';
                    job.progress = 20;
                    await transcribeAudio(filePath, job);
                    job.status = 'completed';
                    job.progress = 100;
                } catch (err) {
                    job.status = 'failed';
                    job.error = err.message;
                }
            } else {
                job.status = 'completed';
                job.progress = 100;
            }

            // AUTO-ENVIAR A TELEGRAM SI EL TRABAJO TIENE EL FLAG ACTIVO
            if (job.status === 'completed' && job.sendToTelegram) {
                try {
                    console.log(`[Auto-Telegram] Enviando descarga de trabajo finalizado: ${job.file}`);
                    await sendFileToTelegram(job.file);
                } catch (tgErr) {
                    console.error(`[Auto-Telegram Error] Fallo al enviar archivo ${job.file}:`, tgErr.message);
                }
            }

            resolve();
        });
    });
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
                    duration: data.duration_string || 'N/A'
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
                addedAt: new Date()
            };
            addJob(job);
        });
        return res.json({ message: 'Lote añadido a la cola de descargas', count: videos.length });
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
            addedAt: new Date()
        };
        addJob(job);
    });

    res.json({ message: 'Lote añadido a la cola de descargas', count: actionIds.length });
});

// 4. Obtener estado de trabajos
app.get('/api/jobs', (req, res) => {
    const jobsList = Array.from(jobs.values()).sort((a, b) => b.addedAt - a.addedAt);
    res.json(jobsList);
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
        await sendFileToTelegram(filename);
        res.json({ message: 'Archivo enviado correctamente a Telegram.' });
    } catch (e) {
        res.status(500).json({ error: 'Fallo al enviar a Telegram', details: e.message });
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
    const { filenames } = req.body;
    if (!filenames || !Array.isArray(filenames)) {
        return res.status(400).json({ error: 'Nombres de archivos requeridos' });
    }

    try {
        const chatId = process.env.TELEGRAM_CHAT_ID || 'sync_manual';
        filenames.forEach(filename => {
            markFileAsSentToTelegram(filename, chatId, 0); // message_id = 0 para marcas manuales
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
        const safeOldPath = path.resolve(DIR_DATOS, oldFilename);
        const safeNewPath = path.resolve(DIR_DATOS, newFilename);

        if (!safeOldPath.startsWith(DIR_DATOS) || !safeNewPath.startsWith(DIR_DATOS)) {
            return res.status(403).json({ error: 'Acceso denegado.' });
        }

        if (!fs.existsSync(safeOldPath)) {
            return res.status(404).json({ error: 'El archivo original no existe.' });
        }

        if (fs.existsSync(safeNewPath) && safeOldPath.toLowerCase() !== safeNewPath.toLowerCase()) {
            return res.status(400).json({ error: 'Ya existe un archivo con el nuevo nombre.' });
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

        res.json({ message: 'Archivo renombrado correctamente.', newFilename });
    } catch (e) {
        console.error("Error al renombrar archivo:", e);
        res.status(500).json({ error: 'Fallo al renombrar el archivo', details: e.message });
    }
});

app.listen(port, () => {
    console.log(`YouTube Pro Server running at http://localhost:${port}`);
});
