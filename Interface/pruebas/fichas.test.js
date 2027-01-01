// node --test pruebas/   (sin red y con datos inventados; hace falta ffmpeg)
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
const { spawn, execFileSync } = require('child_process');
const F = require('../fichas');

test('el nombre del archivo se parte bien', () => {
    const p = n => { const o = F.delNombre(n); return [o.artista, o.titulo]; };
    assert.deepEqual(p('Los Faroles - Luna de Papel (Official Video).mp3'), ['Los Faroles', 'Luna de Papel']);
    assert.deepEqual(p('Los Faroles - (Casi) Luna [Official Music Video] (HQ).mp3'), ['Los Faroles', '(Casi) Luna']);
    assert.deepEqual(p('Trío Marea - Ola 2 (feat. Nía) [Official Video].mp3'), ['Trío Marea', 'Ola 2 (feat. Nía)']);
    assert.deepEqual(p('Canto del Río 🕊️ ｜ En Vivo ｜ Coro.mp3'), ['', 'Canto del Río']);
    assert.deepEqual(p('Los Faroles - Sal [dQw4w9WgXcQ].mp3'), ['Los Faroles', 'Sal']);
    assert.deepEqual([F.delNombre('Mi nota - 20261117.mp3').titulo, F.delNombre('Mi nota - 20261117.mp3').fecha], ['Mi nota', '2026-11-17']);
    assert.equal(F.delNombre('Suma 20269999.mp3').fecha, '');
    assert.equal(F.delNombre('Roco - Eco (primeros 5 min).mp3').cortada, true);
});
const c = (artistName, trackName, collectionName, anio, seg, primaryGenreName = 'Pop') => ({ artistName, trackName, collectionName, releaseDate: anio + '-01-01T00:00:00Z', trackTimeMillis: seg * 1000, primaryGenreName, artworkUrl100: 'https://is1-ssl.mzstatic.com/image/thumb/x/100x100bb.jpg' });
test('elige la del disco, no el remix, el recopilatorio ni el karaoke', () => {
    const r = F.elegir({ artista: 'Los Faroles', titulo: 'Luna de Papel', seg: 200 }, [c('Karaoke Star', 'Luna de Papel (Karaoke)', 'K', 2015, 200), c('Los Faroles', 'Luna de Papel (Remix)', 'Luna - Single', 2004, 240), c('Los Faroles', 'Luna de Papel', 'Greatest Hits', 2010, 200), c('Los Faroles', 'Luna de Papel', 'Barrio', 2003, 201, 'Rock')]);
    assert.deepEqual([r.titulo, r.album, r.anio, r.genero, r.seguro], ['Luna de Papel', 'Barrio', '2003', 'Rock', true]);
    assert.match(r.portada, /600x600bb\.jpg$/);
});
test('entiende «Título - Artista», varios artistas y los «(slowed)»', () => {
    const l = [c('Los Faroles & Nía', 'Luna de Papel', 'Barrio', 2003, 200)];
    assert.deepEqual((r => [r.artista, r.titulo, r.seguro])(F.elegir({ artista: 'Luna de Papel', titulo: 'Los Faroles', seg: 200 }, l)), ['Los Faroles & Nía', 'Luna de Papel', true]);
    assert.equal(F.elegir({ artista: 'Los Faroles Nía', titulo: 'Luna de Papel (slowed)', seg: 230 }, l).titulo, 'Luna de Papel (slowed)');
});
test('otra gente con un nombre parecido queda por revisar, y otra canción no vale', () => {
    const r = F.elegir({ artista: 'Orquesta Sinfónica Nacional de Marte', titulo: 'El Duelo', seg: 200 }, [c('Pérez & Orquesta Sinfónica Nacional de Venus', 'El Duelo', 'Cine', 2016, 200)]);
    assert.ok(!r || !r.seguro);
    assert.equal(F.elegir({ artista: 'Los Faroles', titulo: 'Sal', seg: 200 }, [c('Los Faroles', 'Luna de Papel', 'Barrio', 2003, 200)]), null);
    assert.equal(F.elegir({ artista: '', titulo: 'Sal', seg: 200 }, [c('Otro', 'Sal', 'X', 2003, 160)]), null);
});
test('etiquetas, pie y nombre de archivo', () => {
    assert.equal(F.etiqueta('Hip-Hop/Rap'), '#HipHopRap'); assert.equal(F.etiqueta('112'), ''); assert.equal(F.etiqueta('Urbano latino'), '#UrbanoLatino');
    assert.equal(F.pie({ titulo: 'Luna', artista: 'Los Faroles feat. Nía', album: 'Barrio · Uno', anio: '2003', genero: 'Rock' }), 'Barrio - Uno · 2003 · Rock\n#LosFaroles #Rock');
    assert.equal(F.pie({ titulo: 'Luna' }), '');
    assert.equal(F.nombreDeArchivo({ artista: 'AC/DC', titulo: '¿Qué? "Hoy": sí...' }), "AC-DC - ¿Qué 'Hoy' sí");
    assert.equal(F.nombreDeArchivo({ titulo: 'CON' }), 'CON_');
});

// ------------------------------------------------------------ el servidor entero, con YouTube, Apple y Telegram de mentira
const espera = async (fn, ms = 20000) => { const t = Date.now(); for (;;) { const r = await fn(); if (r) return r; if (Date.now() - t > ms) throw new Error('tardó demasiado'); await new Promise(r => setTimeout(r, 120)); } };
const cuerpoDe = req => new Promise(r => { const l = []; req.on('data', d => l.push(d)); req.on('end', () => r(Buffer.concat(l))); });
const abre = s => new Promise(r => s.listen(0, '127.0.0.1', () => r(s.address().port)));

test('de YouTube a Telegram, y ordenar lo que ya estaba', { timeout: 90000 }, async t => {
    const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'techno-')), datos = path.join(raiz, 'Datos'); fs.mkdirSync(datos);
    const tono = (n, hz, seg = 4) => execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', `sine=frequency=${hz}:duration=${seg}`, '-b:a', '64k', path.join(datos, n)]);
    tono('Los Faroles - Luna de Papel (Official Video).mp3', 300); tono('Mi nota - 20261117.mp3', 400); tono('Raro.mp3', 500); fs.writeFileSync(path.join(datos, 'Mi nota - 20261117.txt'), 'hola');
    fs.writeFileSync(path.join(datos, 'telegram_sent_log.json'), JSON.stringify({ 'Los Faroles - Luna de Papel (Official Video).mp3': { chat_id: '-100777', message_id: 51 }, 'Mi nota - 20261117.mp3': { chat_id: '-100777', message_id: 52 }, 'Raro.mp3': { chat_id: '-100777', message_id: 53 } }));
    const jpg = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=640x360', '-frames:v', '1', '-f', 'mjpeg', '-']);
    const llego = []; let frena = 1, n = 60;
    const tg = http.createServer(async (req, res) => {
        const f = await new Response(await cuerpoDe(req), { headers: { 'content-type': req.headers['content-type'] } }).formData(), o = { metodo: req.url.split('/').pop() };
        for (const [k, v] of f) o[k] = typeof v === 'string' ? v.replaceAll('\r\n', '\n') : { nombre: v.name, tipo: v.type, bytes: Buffer.from(await v.arrayBuffer()) };
        if (frena-- === 1) { res.writeHead(429, { 'content-type': 'application/json' }); return res.end('{"ok":false,"description":"Too Many Requests","parameters":{"retry_after":0}}'); }
        if (o.message_id === '53') { res.writeHead(400, { 'content-type': 'application/json' }); return res.end('{"ok":false,"description":"Bad Request: message to edit not found"}'); }
        llego.push(o); res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ ok: true, result: { message_id: +o.message_id || ++n } }));
    });
    const preguntas = [], apple = http.createServer((req, res) => {
        const q = new URL(req.url, 'http://x'); if (q.pathname !== '/search') { res.writeHead(200, { 'content-type': 'image/jpeg' }); return res.end(jpg); }
        preguntas.push(q.searchParams.get('term')); const x = { ...c('Los Faroles', 'Luna de Papel', 'Barrio', 2003, 4, 'Rock'), artworkUrl100: `http://127.0.0.1:${apple.address().port}/100x100bb.jpg` };
        res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ results: /Luna/.test(q.searchParams.get('term')) ? [x] : [] }));
    });
    const pTg = await abre(tg), pAp = await abre(apple), puerto = 3400 + Math.floor(Math.random() * 500), url = `http://127.0.0.1:${puerto}`;
    const yt = { aaaaaaaaaa1: { title: 'Dúo Salitre - "Mar" (Official Audio)', channel: 'Dúo Salitre - Topic', track: 'Mar', artist: 'Dúo Salitre', album: 'Costa', release_year: 2020, nota: 600, pide: 'tv_simply' }, aaaaaaaaaa2: { title: 'Rutina: piernas y pecho', channel: 'Gimnasio Casa' }, aaaaaaaaaa3: { title: 'Los Faroles - Luna de Papel [Video Oficial]', channel: 'x', nota: 300 }, aaaaaaaaaa4: { title: 'Muy largo', channel: 'x', lento: true } };
    for (const v of Object.values(yt)) v.thumbnail = `http://127.0.0.1:${pAp}/mini.jpg`;
    const hijo = spawn(process.execPath, ['--require', path.join(__dirname, 'falsos.cjs'), path.join(__dirname, '..', 'server.js')], { cwd: path.join(__dirname, '..'), stdio: ['ignore', 'ignore', 'pipe'],
        env: { ...process.env, TECHNO_PORT: puerto, TECHNO_DATOS: datos, TELEGRAM_API_URL: `http://127.0.0.1:${pTg}`, TELEGRAM_BOT_TOKEN: 'prueba', TELEGRAM_CHAT_ID: '-100777', OPENAI_API_KEY: '', GEMINI_API_KEY: '', TELEGRAM_PAUSA: '5', CATALOGO_URL: `http://127.0.0.1:${pAp}`, CATALOGO_PAUSA: '5', YT_FALSO: JSON.stringify(yt) } });
    let errores = ''; hijo.stderr.on('data', d => { errores += d; });
    t.after(() => { hijo.kill(); tg.close(); apple.close(); fs.rmSync(raiz, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); });
    const pide = async (r, b, cab = {}) => { const x = await fetch(url + r, b ? { method: 'POST', headers: { 'content-type': 'application/json', ...cab }, body: JSON.stringify(b) } : { headers: cab }); return Object.assign(await x.json(), { http: x.status }); };
    await espera(() => pide('/api/estado').catch(() => null));
    const quieta = () => espera(async () => { const f = await pide('/api/fichas'); return f.tarea.que ? null : f; }), trabajo = id => espera(async () => (await pide('/api/jobs')).find(j => j.id === id && ['completed', 'failed'].includes(j.status)));

    await t.test('un mp3 baja, se nombra, lleva sus datos y llega como música', async () => {
        const { jobs } = await pide('/api/action', { id: 'aaaaaaaaaa1', action: 'mp3', title: 'Mar', sendToTelegram: true }), j = await trabajo(jobs[0]);
        assert.deepEqual([j.status, j.error, j.file, j.telegram], ['completed', null, 'Dúo Salitre - Mar.mp3', { ok: true, messageId: 61 }]);   // y el primer 429 se esperó
        const m = llego.at(-1); assert.deepEqual([m.metodo, m.title, m.performer, m.duration, m.caption, m.audio.nombre, m.audio.tipo], ['sendAudio', 'Mar', 'Dúo Salitre', '4', 'Costa · 2020\n#DúoSalitre', 'Dúo Salitre - Mar.mp3', 'audio/mpeg']);
        assert.ok(m.thumbnail.bytes.length > 500 && m.thumbnail.bytes.length < 200000 && m.thumbnail.bytes.readUInt16BE(0) === 0xffd8);
        const s = await F.sondear(path.join(datos, j.file)); assert.deepEqual([s.tags.title, s.tags.artist, s.tags.album, s.tags.date, s.ancho], ['Mar', 'Dúo Salitre', 'Costa', '2020', 600]);
        assert.equal(preguntas.length, 0, 'sin activarlo no se consulta el catálogo');
        assert.deepEqual(fs.readdirSync(path.join(raiz, 'Temporal')), []);
    });
    await t.test('un video baja y llega con su tamaño; uno que ya está no se repite', async () => {
        const v = await trabajo((await pide('/api/action', { id: 'aaaaaaaaaa2', action: 'mp4', calidad: 720, sendToTelegram: true })).jobs[0]);
        assert.deepEqual([v.status, v.file, v.telegram.ok], ['completed', 'Rutina piernas y pecho.mp4', true]);
        const m = llego.at(-1); assert.deepEqual([m.metodo, m.width, m.height, m.supports_streaming, m.caption], ['sendVideo', '640', '360', 'true', 'Rutina: piernas y pecho']); assert.ok(m.thumbnail.bytes.length > 500);
        fs.copyFileSync(path.join(datos, 'Los Faroles - Luna de Papel (Official Video).mp3'), path.join(datos, 'Los Faroles - Luna de Papel.mp3'));
        const antes = llego.length, r = await trabajo((await pide('/api/action', { id: 'aaaaaaaaaa3', action: 'mp3' })).jobs[0]);
        assert.deepEqual([r.status, r.yaEstaba, r.file, llego.length], ['completed', true, 'Los Faroles - Luna de Papel.mp3', antes]); fs.rmSync(path.join(datos, 'Los Faroles - Luna de Papel.mp3'));
    });
    await t.test('un video renombrado se envía con su nombre nuevo', async () => {
        await pide('/api/library/rename', { oldFilename: 'Rutina piernas y pecho.mp4', newFilename: 'Gimnasio Casa - Piernas.mp4' });
        await pide('/api/telegram/send', { filename: 'Gimnasio Casa - Piernas.mp4' });
        const m = llego.at(-1); assert.deepEqual([m.metodo, m.caption, m.video.nombre], ['sendVideo', 'Gimnasio Casa - Piernas', 'Gimnasio Casa - Piernas.mp4']);
    });
    await t.test('se cancela, y lo que YouTube no da se explica', async () => {
        const { jobs } = await pide('/api/action', { id: 'aaaaaaaaaa4', action: 'mp4' }); await espera(async () => (await pide('/api/jobs')).find(j => j.id === jobs[0] && j.progress > 3));
        assert.equal((await pide('/api/jobs/cancel', { id: jobs[0] })).ok, true); assert.equal((await trabajo(jobs[0])).error, 'Cancelada.');
        assert.match((await trabajo((await pide('/api/action', { id: 'zzzzzzzzzzz', action: 'mp3' })).jobs[0])).error, /ya no está disponible/);
        assert.match((await trabajo((await pide('/api/action', { id: '--exec=mal', action: 'mp3' })).jobs[0])).error, /no es de un video/);
    });
    await t.test('buscar los datos de las que ya estaban', async () => {
        await pide('/api/fichas/buscar', {}); const f = await quieta(), de = n => f.canciones.find(x => x.nombre.startsWith(n));
        assert.deepEqual((x => [x.estado, x.artista, x.titulo, x.album, x.anio, x.genero, !!x.portada])(de('Los Faroles')), ['lista', 'Los Faroles', 'Luna de Papel', 'Barrio', '2003', 'Rock', true]);
        assert.deepEqual((x => [x.estado, x.titulo, x.genero])(de('Mi nota')), ['lista', 'Mi nota (17 nov 2026)', 'Mis audios']);
        assert.equal(de('Raro').estado, 'dudosa'); assert.ok(!preguntas.some(p => /Mi nota/.test(p)), 'lo suyo no sale fuera');
    });
    await t.test('se aplican en el mismo mensaje y sin tocar el sonido', async () => {
        const viejo = path.join(datos, 'Los Faroles - Luna de Papel (Official Video).mp3'), h = await F.huellaDelSonido(viejo), fecha = fs.statSync(viejo).mtimeMs;
        const antes = llego.length; await pide('/api/fichas/aplicar', { nombres: (await quieta()).canciones.map(x => x.nombre) }); const f = await quieta();
        const eds = llego.slice(antes); assert.deepEqual(eds.map(e => [e.metodo, e.chat_id, e.message_id]).sort(), [['editMessageMedia', '-100777', '51'], ['editMessageMedia', '-100777', '52']]);
        const e = eds.find(x => x.message_id === '51'), m = JSON.parse(e.media); assert.deepEqual([m.type, m.title, m.performer, m.caption, m.thumbnail, e.archivo.nombre], ['audio', 'Luna de Papel', 'Los Faroles', 'Barrio · 2003 · Rock\n#LosFaroles #Rock', 'attach://portada', 'Los Faroles - Luna de Papel.mp3']);
        const nuevo = path.join(datos, 'Los Faroles - Luna de Papel.mp3'); assert.ok(!fs.existsSync(viejo) && fs.existsSync(nuevo)); assert.equal(await F.huellaDelSonido(nuevo), h); assert.ok(Math.abs(fs.statSync(nuevo).mtimeMs - fecha) < 2);
        const log = JSON.parse(fs.readFileSync(path.join(datos, 'telegram_sent_log.json'))); assert.equal(log['Los Faroles - Luna de Papel.mp3'].message_id, 51);
        const de = n => f.canciones.find(x => x.nombre.startsWith(n)); assert.deepEqual([de('Los Faroles').estado, de('Mi nota').estado, de('Mi nota').nombre], ['hecha', 'hecha', 'Mi nota - 20261117.mp3']);
        assert.match(de('Raro').error, /ya no está en el canal/); assert.equal(f.tarea.mal, 1);
        const n = llego.length; await pide('/api/fichas/aplicar', { nombres: ['Los Faroles - Luna de Papel.mp3'] }); await quieta(); assert.equal(llego.length, n, 'lo hecho no se repite');
    });
    await t.test('corregir a mano, y lo que no se deja', async () => {
        assert.equal((await pide('/api/fichas/guardar', { nombre: 'Raro.mp3', titulo: 'Raro', artista: 'Nía', anio: '1999' })).ficha.seguro, true);
        assert.match((await pide('/api/fichas/guardar', { nombre: 'Raro.mp3', anio: 'ayer' })).error, /cuatro números/); assert.equal((await pide('/api/fichas/guardar', { nombre: '../x.mp3', titulo: 'a' })).http, 404);
        assert.equal((await pide('/api/fichas/guardar', { nombre: 'Raro.mp3', portadaUrl: 'http://127.0.0.1/x.jpg' })).http, 400); for (const u of ['http://127.0.0.1:' + pTg + '/a.mzstatic.com/', 'https://a.mzstatic.com.ejemplo.net/x.jpg', 'http://a.mzstatic.com/x.jpg', 'file:///x']) assert.equal((await fetch(url + '/api/fichas/imagen?u=' + encodeURIComponent(u))).status, 400, u);
        assert.equal((await pide('/api/fichas', null, { 'sec-fetch-site': 'cross-site' })).http, 403);
    });
    await t.test('solo se deja usar desde esta laptop', async () => {
        const cruda = (casa, ruta, cab = {}, metodo = 'GET') => new Promise(b => { const r = http.request({ host: casa, port: puerto, path: ruta, method: metodo, timeout: 4000, headers: cab }, x => { x.resume(); b(x.statusCode); }); r.on('timeout', () => r.destroy()); r.on('error', () => b('cerrado')); r.end(); });
        const archivo = path.join(datos, 'Gimnasio Casa - Piernas.mp4'), borrar = '/api/library?file=' + encodeURIComponent(path.basename(archivo)), web = { origin: 'https://ejemplo.net', 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'cors', 'sec-fetch-dest': 'empty' }, enlace = { 'sec-fetch-site': 'same-site', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' };
        assert.ok(fs.existsSync(archivo));
        for (const cab of [web, { origin: 'https://ejemplo.net' }, { origin: 'null' }, { origin: 'http://127.0.0.1:3014', 'sec-fetch-site': 'same-site' }, { host: 'ejemplo.net:' + puerto }, { host: 'localhost.ejemplo.net' }]) assert.equal(await cruda('127.0.0.1', borrar, cab, 'DELETE'), 403, JSON.stringify(cab));
        assert.ok(fs.existsSync(archivo), 'nadie de fuera borra nada');
        for (const [ruta, cab, da] of [['/', enlace, 200], ['/?q=mar', enlace, 200], ['/', { ...enlace, 'sec-fetch-dest': 'iframe' }, 403], ['/library-files/x.mp3', enlace, 403], ['/api/library', enlace, 403], ['/api/library', web, 403], ['/api/library', { 'sec-fetch-site': 'same-origin' }, 200], ['/api/library', { host: 'localhost:' + puerto }, 200]]) assert.equal(await cruda('127.0.0.1', ruta, cab), da, ruta + JSON.stringify(cab));
        const suyas = Object.values(os.networkInterfaces()).flat(); if (suyas.some(x => x.address === '::1')) assert.equal(await cruda('::1', '/'), 200);
        for (const x of suyas.filter(x => !x.internal && x.family === 'IPv4')) assert.equal(await cruda(x.address, '/', { host: 'localhost' }), 'cerrado', 'desde la red no contesta');
        assert.equal(await cruda('127.0.0.1', borrar, { origin: url, 'sec-fetch-site': 'same-origin' }, 'DELETE'), 200); assert.ok(!fs.existsSync(archivo), 'su página sí');
    });
    assert.ok(!/TypeError|ReferenceError/.test(errores), errores);
});
