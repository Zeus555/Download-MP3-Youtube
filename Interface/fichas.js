// Las fichas de las canciones (2026-12-27): título, artista, álbum, año, género y carátula.
//
// Un MP3 sacado de YouTube no trae nada de eso, y Telegram lo enseñaba solo con el
// nombre del archivo. Aquí se averigua (lo que dice YouTube, el nombre del archivo y,
// si el dueño lo activa, el catálogo público de Apple Music, al que solo viaja el
// nombre de la canción), se escribe dentro del MP3 y se manda junto con él.
//
// Se guarda en Datos/fichas.json, y las carátulas en Datos/Portadas.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const CATALOGO = process.env.CATALOGO_URL || 'https://itunes.apple.com';
const PAUSA_CATALOGO = Number(process.env.CATALOGO_PAUSA ?? 3000);   // Apple admite unas 20 consultas por minuto
const MAX_CANCION = 12 * 60;   // más largo no es una canción: ni se busca en el catálogo
const CAMPOS = ['titulo', 'artista', 'album', 'anio', 'genero'];
const duerme = ms => new Promise(r => setTimeout(r, ms));

// ------------------------------------------------------------ el nombre del archivo
const ANCHAS = { '｜': '|', '：': ':', '＂': '"', '？': '?', '＊': '*', '＜': '<', '＞': '>', '⧸': '/', '⧹': '\\' };
const FEAT = /\s*[([]?\s*\b(?:feat|ft|featuring)\b\.?\s+([^)\]]+)[)\]]?/i;
const PUBLI = /\s*[([][^)\]]*\b(?:official|oficial|video ?clip|lyrics?|letra|visuali[sz]er|hd|hq|4k|audio|explicit|m\/?v|(?:music|lyric) video)\b[^)\]]*[)\]]/gi;
const plano = s => String(s || '').replace(/[｜：＂？＊＜＞⧸⧹]/g, c => ANCHAS[c]).replace(/[\p{Extended_Pictographic}\uFE0F\u200D]/gu, '').replace(/_+/g, ' ').replace(/\s+/g, ' ').trim();

// «Artista - Título (Official Video) - 20261117» → sus partes
function delNombre(nombre) {
    let t = plano(String(nombre || '').replace(/^.*\//, '').replace(/\.(mp3|mp4|txt)$/i, '').replace(/\s*\[[\w-]{11}\]\s*$/, ''));
    const o = { artista: '', titulo: '', fecha: '', cortada: false };
    t = t.replace(/\s*\(primeros \d+ min\)/i, () => { o.cortada = true; return ''; });
    t = t.replace(/[\s\-–—]*\b(20\d\d)(\d\d)(\d\d)$/, (m, a, me, d) => { if (+me < 1 || +me > 12 || +d < 1 || +d > 31) return m; o.fecha = `${a}-${me}-${d}`; return ''; });
    t = t.replace(PUBLI, '').replace(/\s+/g, ' ').trim();
    const corte = /^(.{1,90}?)\s+[-–—]\s+(.+)$/.exec(t);
    if (corte) { o.artista = corte[1].trim(); o.titulo = corte[2].trim(); } else o.titulo = t.split(/\s+\|\s+/)[0].trim();
    if (o.artista) o.titulo = o.titulo.split(/\s+\|\s+/)[0].trim();
    return o;
}
const principal = a => plano(a).replace(FEAT, '').trim();
const sinAdornos = t => plano(t).replace(FEAT, '').replace(/\s*[([][^)\]]*[)\]]/g, m => (/^\s*\(/.test(m) && plano(t).startsWith(m.trim()) ? m : '')).replace(/\s+-\s+(?:radio edit|remaster(?:ed)?.*|single version|live.*)$/i, '').trim();

// ------------------------------------------------------------ parecidos
const VACIAS = new Set(['the', 'and', 'y', 'feat', 'ft', 'featuring', 'x', 'con', 'with', 'vs']);
const llano = s => plano(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\$/g, 's').replace(/['’´`"“”]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const palabras = s => { const l = llano(s).split(' ').filter(Boolean), u = l.filter(p => !VACIAS.has(p)); return new Set(u.length ? u : l); };
function dado(a, b) { if (!a.size || !b.size) return 0; let n = 0; for (const x of a) if (b.has(x)) n++; return 2 * n / (a.size + b.size); }
const parejas = s => { const t = llano(s).replace(/ /g, ''), r = new Set(); for (let i = 0; i < t.length - 1; i++) r.add(t.slice(i, i + 2)); return r; };
const parecidoTitulo = (a, b) => Math.max(llano(a) && llano(a) === llano(b) ? 1 : 0, dado(palabras(a), palabras(b)), dado(parejas(a), parejas(b)) * 0.97);
function parecidoArtista(a, b) {
    const x = palabras(a), y = palabras(b); if (!x.size || !y.size) return 0;
    let n = 0; for (const p of x) if (y.has(p)) n++;
    return Math.max(0.75 * n / Math.min(x.size, y.size) + 0.25 * dado(x, y), llano(a).replace(/ /g, '') === llano(b).replace(/ /g, '') ? 1 : 0);
}
// ¿Son la misma gente? «Pitbull Kesha» y «Pitbull & Kesha» sí; dos orquestas que solo comparten «National Symphony Orchestra», no.
function mismaGente(a, b) { const x = palabras(a), y = palabras(b), [p, g] = x.size <= y.size ? [x, y] : [y, x]; return p.size > 0 && ([...p].every(w => g.has(w)) || dado(parejas(a), parejas(b)) >= 0.8); }
const VERSIONES = [[/\bremix\b/, 0.14], [/\blive\b|\ben vivo\b|\bdirecto\b/, 0.14], [/\bacoustic\b|\bacustic[ao]\b|\bstripped\b/, 0.14], [/\bslowed\b|\bsped up\b|\breverb\b/, 0.14], [/\binstrumental\b/, 0.2], [/\bdemo\b|\breprise\b/, 0.1], [/\bextended\b/, 0.08], [/\bmix\b|\bedit\b|\bversion\b/, 0.05]];
const FALSAS = /\b(karaoke|tribute|tributo|made famous|in the style of|cover band|originally performed|lullaby|8 ?bit)\b/i;
const RECOPILA = /\b(hits|best of|greatest|lo mejor|exitos|essentials?|party|now that|playlist|anthems|compilation|collection|workout|throwback|decade|[5-9]0s|fiesta|verano|summer)\b/;

// De lo que contesta el catálogo, la que es. seguro: se puede aplicar sin mirarla.
function elegir(base, lista) {
    const { artista, titulo, seg = 0, cortada } = base, mio = sinAdornos(titulo), suyo = principal(artista), dicho = llano(titulo + ' ' + artista);
    let mejor = null; const buenos = [];
    for (const c of lista) {
        if (!c.trackName || !c.artistName || FALSAS.test(`${c.artistName} ${c.trackName} ${c.collectionName || ''}`)) continue;
        const nom = sinAdornos(c.trackName), dur = (c.trackTimeMillis || 0) / 1000;
        const de = (t, a) => [parecidoTitulo(t, nom), a ? parecidoArtista(a, c.artistName) : 0];
        let [pt, pa] = de(mio, suyo), alReves = false;
        if (suyo) { const [qt, qa] = de(suyo, mio); if (qt + qa > pt + pa + 0.2) { pt = qt; pa = qa; alReves = true; } }   // «Título - Artista»
        let nota = suyo ? 0.6 * pt + 0.4 * pa : 0.8 * pt;
        const cand = llano(c.trackName + ' ' + (c.collectionName || ''));
        for (const [re, pena] of VERSIONES) { const a = re.test(cand), b = re.test(dicho); if (a && !b) nota -= pena; else if (b && !a) nota -= pena / 2; }
        const dif = seg && dur && !cortada ? Math.abs(seg - dur) : null;
        if (dif !== null) nota += dif <= 3 ? 0.08 : dif <= 8 ? 0.05 : dif > 90 ? -0.15 : dif > 30 ? -0.06 : 0;
        const album = llano(c.collectionName || '');
        if (RECOPILA.test(album) || /varios artistas|various artists/i.test(c.collectionArtistName || '')) nota -= 0.05;
        if (/ - single$/i.test(c.collectionName || '')) nota -= 0.02;
        if (/[([]/.test(c.trackName) && !/[([]/.test(titulo)) nota -= 0.02;
        const x = { c, nota, pt, pa, dif, misma: !!suyo && mismaGente(alReves ? mio : suyo, c.artistName) };
        if (pt >= 0.8 && (pa >= 0.7 || !suyo)) buenos.push(x);
        if (!mejor || nota > mejor.nota + 1e-9) mejor = x;
    }
    if (!mejor) return null;
    const { c, nota, pt, pa, dif, misma } = mejor;
    const seguro = misma && pt >= 0.8 && pa >= 0.7 && nota >= 0.8, quiza = suyo ? pt >= 0.6 && pa >= 0.5 : pt >= 0.95 && dif !== null && dif <= 3;
    if (!seguro && !quiza) return null;
    // El año es el de la primera vez que salió, no el del recopilatorio.
    const anios = buenos.filter(b => parecidoArtista(b.c.artistName, c.artistName) >= 0.7).map(b => +String(b.c.releaseDate || '').slice(0, 4)).filter(a => a > 1900);
    const anio = Math.min(...anios, +String(c.releaseDate || '').slice(0, 4) || 9999);
    // «(slowed)» y parecidos se quedan: la que tiene no es la del disco.
    const extra = (/[([](?:[^)\]]*\b(?:slowed|sped up|remix|en vivo|live|extended|radio edit|acoustic|acústic[ao]|mix)\b[^)\]]*)[)\]]/i.exec(titulo) || [''])[0];
    const tituloC = plano(c.trackName), nombre = extra && parecidoTitulo(extra, tituloC) < 0.3 && !llano(tituloC).includes(llano(extra)) ? `${tituloC} ${extra}` : tituloC;
    return { seguro, titulo: nombre, artista: plano(c.artistName), album: plano(c.collectionName || '').replace(/ - (?:Single|EP)$/i, ''), anio: anio < 9999 ? String(anio) : '', genero: c.primaryGenreName || '', portada: String(c.artworkUrl100 || '').replace(/\/\d+x\d+(bb)?\.(jpg|png|webp)$/, '/600x600bb.jpg') };
}

// ------------------------------------------------------------ lo que se escribe en Telegram
function etiqueta(s) {   // «Hip-Hop/Rap» → #HipHopRap: en Telegram se toca y salen todas las del mismo artista o género
    const t = plano(s).replace(/\$/g, 's').replace(/['’]/g, '').split(/[^\p{L}\p{N}]+/u).filter(Boolean).map(p => p[0].toUpperCase() + p.slice(1)).join('');
    return t && !/^\d+$/.test(t) ? '#' + t : '';
}
function pie(f) {   // el reproductor del panel lee estas dos líneas: no cambiar el orden sin cambiarlo allí
    const sin = s => String(s || '').replace(/\s*·\s*/g, ' - ');
    return [[sin(f.album), f.anio, sin(f.genero)].filter(Boolean).join(' · '), [etiqueta(principal(f.artista)), etiqueta(f.genero)].filter(Boolean).join(' ')].filter(Boolean).join('\n').slice(0, 1000);
}
function nombreDeArchivo(f) {
    const n = plano([f.artista, f.titulo].filter(Boolean).join(' - ')).replace(/[<>:"/\\|?*\x00-\x1f]/g, c => ({ ':': ' ', '"': "'", '/': '-', '\\': '-', '|': '-' })[c] || '').replace(/\s+/g, ' ').trim().slice(0, 150).replace(/[. ]+$/, '');
    return /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(n) ? n + '_' : n;
}
const firma = f => crypto.createHash('sha1').update([...CAMPOS.map(k => f[k] || ''), f.portada || ''].join('\u0001')).digest('hex').slice(0, 12);

// ------------------------------------------------------------ ffmpeg
function correr(programa, args, { bruto = false, minutos = 5 } = {}) {
    return new Promise((bien, mal) => {
        const p = spawn(programa, args, { windowsHide: true }), out = []; let err = '';
        const reloj = setTimeout(() => p.kill(), minutos * 60000);
        p.stdout.on('data', d => out.push(d)); p.stderr.on('data', d => { err = (err + d).slice(-3000); });
        p.on('error', e => { clearTimeout(reloj); mal(e.code === 'ENOENT' ? new Error(`No encuentro ${programa} en esta laptop.`) : e); });
        p.on('close', c => { clearTimeout(reloj); const b = Buffer.concat(out); if (c === 0) bien(bruto ? b : b.toString('utf8')); else mal(new Error(`${programa}: ${err.trim().split('\n').slice(-2).join(' ') || 'código ' + c}`)); });
    });
}
async function sondear(fichero) {
    const j = JSON.parse(await correr('ffprobe', ['-v', 'error', '-show_entries', 'format=duration:format_tags:stream=codec_type,width,height:stream_side_data=rotation', '-of', 'json', fichero]));
    const v = (j.streams || []).find(s => s.codec_type === 'video'), t = Object.fromEntries(Object.entries((j.format && j.format.tags) || {}).map(([k, x]) => [k.toLowerCase(), x]));
    const girado = v && (v.side_data_list || []).some(d => Math.abs(d.rotation || 0) % 180 === 90);
    return { seg: Math.round(parseFloat(j.format && j.format.duration) || 0), ancho: v ? (girado ? v.height : v.width) : 0, alto: v ? (girado ? v.width : v.height) : 0, tags: t };
}
const huellaDelSonido = f => correr('ffmpeg', ['-v', 'error', '-i', f, '-map', '0:a:0', '-c', 'copy', '-f', 'md5', '-']);
async function reemplazar(de, a) {   // en Windows, un archivo que se está escuchando no se deja cambiar
    for (let i = 0; ; i++) { try { fs.renameSync(de, a); return; } catch (e) { if (i >= 8 || !['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) throw ['EPERM', 'EBUSY', 'EACCES'].includes(e.code) ? new Error('El archivo está en uso. Si se está reproduciendo, páralo y repite.') : e; await duerme(400); } }
}
// Escribe la ficha dentro del MP3. El sonido no se toca, y se comprueba antes de cambiar el archivo.
async function escribirEnMp3(fichero, f, portada) {
    const nuevo = fichero + '.' + crypto.randomBytes(4).toString('hex') + '.parte', st = fs.statSync(fichero);
    const datos = { title: f.titulo, artist: f.artista, album_artist: principal(f.artista), album: f.album, date: f.anio, genre: f.genero };
    try {
        await correr('ffmpeg', ['-v', 'error', '-y', '-i', fichero, ...(portada ? ['-i', portada] : []), '-map', '0:a:0', ...(portada ? ['-map', '1:v:0', '-disposition:v', 'attached_pic', '-metadata:s:v', 'title=Album cover', '-metadata:s:v', 'comment=Cover (front)'] : []),
            '-c', 'copy', '-map_metadata', '-1', ...Object.entries(datos).filter(([, v]) => v).flatMap(([k, v]) => ['-metadata', `${k}=${v}`]), '-id3v2_version', '3', '-write_id3v1', '1', '-f', 'mp3', nuevo]);
        const [a, b] = await Promise.all([huellaDelSonido(fichero), huellaDelSonido(nuevo)]);
        if (a !== b) throw new Error('Al escribir los datos cambió el sonido: se deja el archivo como estaba.');
        fs.utimesSync(nuevo, st.atime, st.mtime);
        await reemplazar(nuevo, fichero);
    } finally { fs.rmSync(nuevo, { force: true }); }
}

// ------------------------------------------------------------ la libreta
class Fichas {
    constructor({ datos }) {
        this.datos = datos; this.donde = path.join(datos, 'fichas.json'); this.dirPortadas = path.join(datos, 'Portadas');
        this.turno = Promise.resolve(); this.ultima = 0; this.sondeos = new Map();
        try { this.t = JSON.parse(fs.readFileSync(this.donde, 'utf8')); } catch (e) { if (fs.existsSync(this.donde)) { fs.copyFileSync(this.donde, this.donde + '.dañado'); console.error('[fichas] fichas.json no se puede leer; se guardó una copia:', e.message); } this.t = {}; }
        this.t.ajustes = { catalogo: false, ...this.t.ajustes }; this.t.canciones ||= {};
    }
    guardar() { const tmp = this.donde + '.parte'; fs.writeFileSync(tmp, JSON.stringify(this.t, null, 1), 'utf8'); fs.renameSync(tmp, this.donde); }
    de(nombre) { return this.t.canciones[nombre] || null; }
    pon(nombre, f) { const v = this.t.canciones[nombre]; this.t.canciones[nombre] = { ...f, hecha: (v && v.hecha) || f.hecha || {} }; this.guardar(); return this.t.canciones[nombre]; }
    renombrar(a, b) { if (this.t.canciones[a]) { this.t.canciones[b] = this.t.canciones[a]; delete this.t.canciones[a]; this.guardar(); } }
    quitar(n) { if (this.t.canciones[n]) { delete this.t.canciones[n]; this.guardar(); } }
    ruta(nombre) { return path.join(this.datos, nombre); }
    async medir(nombre) {
        const st = fs.statSync(this.ruta(nombre)), k = nombre + '|' + st.size + '|' + st.mtimeMs;
        if (!this.sondeos.has(k)) this.sondeos.set(k, await sondear(this.ruta(nombre)));
        return this.sondeos.get(k);
    }

    // Una consulta cada tanto, en fila, para no cansar al catálogo.
    preguntar(texto) {
        const va = this.turno.then(async () => {
            for (let i = 0; ; i++) {
                await duerme(Math.max(0, this.ultima + PAUSA_CATALOGO - Date.now())); this.ultima = Date.now();
                const r = await fetch(`${CATALOGO}/search?` + new URLSearchParams({ term: texto, media: 'music', entity: 'song', limit: '15', country: 'MX' }), { signal: AbortSignal.timeout(20000) });
                if (r.ok) return (await r.json()).results || [];
                await r.body?.cancel();
                if (![403, 429, 503].includes(r.status) || i >= 3) throw new Error(`El catálogo no contesta (${r.status}). Prueba en unos minutos.`);
                await duerme(PAUSA_CATALOGO * 7 * (i + 1));
            }
        });
        this.turno = va.catch(() => {}); return va;
    }
    async enCatalogo(base) {
        const a = principal(base.artista), t = sinAdornos(base.titulo);
        let r = elegir(base, await this.preguntar(`${a} ${t}`.trim()));
        // «Pitbull Kesha - Timber»: con todos los nombres juntos no sale nada; con el primero sí.
        if (!r && a) { const corto = a.split(/\s*(?:,|&|\by\b| x )\s*/i)[0].split(' ').slice(0, 2).join(' '); r = elegir(base, await this.preguntar(corto !== a ? `${corto} ${t}` : t)); }
        return r;
    }

    async guardarPortada(url) {
        if (!url) return '';
        const n = crypto.createHash('sha1').update(url).digest('hex').slice(0, 16) + '.jpg', fin = path.join(this.dirPortadas, n);
        if (fs.existsSync(fin)) return n;
        const r = await fetch(url, { signal: AbortSignal.timeout(20000) }); if (!r.ok) throw new Error('HTTP ' + r.status);
        const b = Buffer.from(await r.arrayBuffer()); if (b.length > 12 * 1048576) throw new Error('imagen enorme');
        return this.portadaDe(b, n);
    }
    async portadaDe(bytes, n = crypto.createHash('sha1').update(bytes).digest('hex').slice(0, 16) + '.jpg') {
        fs.mkdirSync(this.dirPortadas, { recursive: true });
        const fin = path.join(this.dirPortadas, n), tmp = fin + '.' + crypto.randomBytes(3).toString('hex') + '.parte';
        try { fs.writeFileSync(tmp, bytes); await correr('ffmpeg', ['-v', 'error', '-y', '-i', tmp, '-frames:v', '1', '-vf', "crop='min(iw,ih)':'min(iw,ih)',scale=600:600", '-q:v', '3', '-f', 'mjpeg', tmp + '2']); fs.renameSync(tmp + '2', fin); } finally { fs.rmSync(tmp, { force: true }); fs.rmSync(tmp + '2', { force: true }); }
        return n;
    }
    rutaPortada(n) { const p = n && /^[0-9a-f]{16}\.jpg$/.test(n) ? path.join(this.dirPortadas, n) : ''; return p && fs.existsSync(p) ? p : ''; }
    // Telegram quiere la carátula de 320 como mucho; de un video, un cuadro.
    async miniatura(nombre, f) {
        const p = f && this.rutaPortada(f.portada), video = /\.mp4$/i.test(nombre);
        if (!p && !video) return null;
        const seg = video && !p ? Math.min(20, (await this.medir(nombre)).seg * 0.2) : 0;
        try { return await correr('ffmpeg', ['-v', 'error', ...(seg ? ['-ss', String(seg)] : []), '-i', p || this.ruta(nombre), '-frames:v', '1', '-vf', "scale='min(320,iw)':'min(320,ih)':force_original_aspect_ratio=decrease", '-q:v', '4', '-f', 'mjpeg', '-'], { bruto: true }); } catch (e) { console.warn('[fichas] sin miniatura:', e.message); return null; }
    }

    // Averigua la ficha de un archivo. info: lo que dijo YouTube al bajarlo. musica: si es una canción (se busca en el catálogo).
    async averiguar(nombre, { info = null, musica = true, catalogo = this.t.ajustes.catalogo } = {}) {
        const m = await this.medir(nombre), n = delNombre(info ? info.title : nombre), dentro = m.tags;
        const canal = info ? plano(info.channel).replace(/\s*-\s*Topic$|\s*VEVO$|\s+(?:Official|Oficial)$/i, '').trim() : '', suyo = !!info && /- Topic$|VEVO$/i.test(info.channel || '');
        const f = { titulo: n.titulo, artista: n.artista, album: '', anio: '', genero: '', portada: '', de: 'nombre', seguro: !!n.artista, seg: m.seg, ...(info ? { video: info.id } : {}) };
        if (info && info.track && info.artist) Object.assign(f, { titulo: plano(info.track), artista: plano(info.artist), album: plano(info.album), anio: info.release_year ? String(info.release_year) : '', de: 'youtube', seguro: true });
        else if (!info && dentro.title && dentro.artist) Object.assign(f, { titulo: plano(dentro.title), artista: plano(dentro.artist), album: plano(dentro.album), anio: (/\d{4}/.exec(dentro.date || dentro.year || '') || [''])[0], genero: plano(dentro.genre), de: 'archivo', seguro: true });
        else if (info && !f.artista) Object.assign(f, { artista: canal, de: 'youtube', seguro: suyo || !musica });
        if (n.fecha) {   // lo que grabó o fechó él mismo: no es una canción de catálogo
            f.titulo += ` (${new Intl.DateTimeFormat('es', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(n.fecha))})`; if (musica) f.genero ||= 'Mis audios'; f.seguro = true; f.de = 'nombre';
        } else if (musica && catalogo && m.seg <= MAX_CANCION) {
            try { const r = await this.enCatalogo({ artista: f.artista, titulo: f.titulo, seg: m.seg, cortada: n.cortada }); if (r) { const { portada, ...x } = r; Object.assign(f, x, { de: 'catalogo' }); try { f.portada = await this.guardarPortada(portada); } catch (e) { console.warn('[fichas] carátula del catálogo:', e.message); } } else if (f.de === 'nombre') f.seguro = false; } catch (e) { f.aviso = e.message; f.seguro = false; }
        }
        if (!f.portada && info && info.thumbnail) try { f.portada = await this.guardarPortada(info.thumbnail); } catch { try { f.portada = await this.guardarPortada(`https://i.ytimg.com/vi/${info.id}/mqdefault.jpg`); } catch (e) { console.warn('[fichas] carátula de YouTube:', e.message); } }
        if (catalogo && !f.aviso) f.mirada = true;   // ya se le preguntó al catálogo: no volver a proponerla
        for (const k of CAMPOS) f[k] = String(f[k] || '').trim().slice(0, 200);
        return f;
    }
    // La que ya hay, o una nueva. No falla nunca: enviar una canción no puede depender de esto.
    async asegurar(nombre, o) {
        const ya = this.de(nombre); if (ya && !(o && o.info)) return ya;
        try { return this.pon(nombre, await this.averiguar(nombre, o)); } catch (e) { console.warn('[fichas]', e.message); const n = delNombre(nombre); return { titulo: n.titulo, artista: n.artista, album: '', anio: '', genero: '', portada: '', de: 'nombre', seguro: false, seg: 0, hecha: {} }; }
    }
    editar(nombre, c) {
        const f = this.de(nombre) || { portada: '', seg: 0 }, l = {};
        for (const k of CAMPOS) if (c[k] !== undefined) l[k] = plano(c[k]).slice(0, 200);
        if (l.titulo === '') throw new Error('El título no puede quedar vacío.');
        if (l.anio && !/^(19|20)\d\d$/.test(l.anio)) throw new Error('El año son cuatro números, por ejemplo 2001.');
        if (c.portada === '') l.portada = '';
        const { aviso, error, ...resto } = f;
        return this.pon(nombre, { ...resto, ...l, de: 'mano', seguro: true });
    }
    async alArchivo(nombre) {   // la ficha, dentro del MP3 (si no estaba ya la misma)
        const f = this.de(nombre); if (!f || !/\.mp3$/i.test(nombre) || f.hecha.archivo === firma(f)) return;
        await escribirEnMp3(this.ruta(nombre), f, this.rutaPortada(f.portada)); f.hecha.archivo = firma(f); this.guardar();
    }
    anotarEnviada(nombre) { const f = this.de(nombre); if (f) { f.hecha.telegram = firma(f); delete f.error; this.guardar(); } }
    anotarFallo(nombre, m) { const f = this.de(nombre); if (f) { f.error = m; this.guardar(); } }
    estado(nombre, enTelegram) {
        const f = this.de(nombre); if (!f) return 'sin';
        const s = firma(f); if (f.hecha.archivo === s && (!enTelegram || f.hecha.telegram === s)) return 'hecha';
        return f.seguro ? 'lista' : 'dudosa';
    }
}
module.exports = { Fichas, delNombre, elegir, etiqueta, pie, nombreDeArchivo, firma, principal, sinAdornos, llano, sondear, escribirEnMp3, huellaDelSonido, correr, duerme };
