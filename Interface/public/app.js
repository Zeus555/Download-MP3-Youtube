// ELEMENTOS DEL DOM
const searchInput = document.getElementById('searchInput');
const searchBtn = document.getElementById('searchBtn');
const resultsContainer = document.getElementById('results');
const dynamicHeader = document.getElementById('dynamicHeader');
const viewTitle = document.getElementById('viewTitle');
const viewCount = document.getElementById('viewCount');
const queueBar = document.getElementById('queueBar');
const queueCount = document.getElementById('queueCount');
const playerModal = document.getElementById('playerModal');
const playerContainer = document.getElementById('playerContainer');
const closeModal = document.getElementById('closeModal');
const notification = document.getElementById('notification');
const notificationText = document.getElementById('notificationText');

// Elementos de Navegación y Pestañas
const navButtons = document.querySelectorAll('.nav-btn');
const tabContents = document.querySelectorAll('.tab-content');
const activeJobsBadge = document.getElementById('activeJobsBadge');

// Elementos de la Biblioteca
const libraryGrid = document.getElementById('libraryGrid');
const librarySearchInput = document.getElementById('librarySearchInput');
const audioPlayerPanel = document.getElementById('audioPlayerPanel');
const audioPlayingTitle = document.getElementById('audioPlayingTitle');
const audioTime = document.getElementById('audioTime');
const localAudio = document.getElementById('localAudio');

// Elementos de Descargas
const jobsList = document.getElementById('jobsList');
const jobsStatusSummary = document.getElementById('jobsStatusSummary');

// Elementos de Ajustes
const apiKeyInput = document.getElementById('apiKeyInput');
const apiKeyStatus = document.getElementById('apiKeyStatus');

// Elementos del Modal de Transcripción
const transcribeModal = document.getElementById('transcribeModal');
const transcribeModalTitle = document.getElementById('transcribeModalTitle');
const transcribeModalBody = document.getElementById('transcribeModalBody');

// Elementos del Modal de Regularización de Nombres
const regularizeModal = document.getElementById('regularizeModal');
const regCurrentFilename = document.getElementById('regCurrentFilename');
const regNewNameInput = document.getElementById('regNewNameInput');
const btnRegSuggest = document.getElementById('btnRegSuggest');
const btnRegSave = document.getElementById('btnRegSave');

let currentFileToRegularize = '';

// ESTADO GLOBAL DEL CLIENTE
let downloadQueue = new Map();
let hoverTimers = {}; 
let activePlayers = {}; // cache videoId -> YT.Player
let libraryFiles = [];
let currentLibraryFilter = 'all';
let jobsPollingInterval = null;
let lastActiveJobsCount = 0;

// --- INICIALIZACIÓN Y NAVEGACIÓN ---
document.addEventListener('DOMContentLoaded', () => {
    // Configurar Navegación de Pestañas
    navButtons.forEach(btn => {
        btn.addEventListener('click', () => {
            const targetTab = btn.getAttribute('data-tab');
            
            navButtons.forEach(b => b.classList.remove('active'));
            tabContents.forEach(c => c.classList.remove('active'));
            
            btn.classList.add('active');
            document.getElementById(targetTab).classList.add('active');
        });
    });

    // Iniciar polling discreto de trabajos al cargar
    startJobsPolling();
    // Cargar clave de API en segundo plano
    checkApiKeyStatus();

    // El reproductor de Sentinel Phone abre esta página con lo que se estaba buscando
    const pedido = new URLSearchParams(location.search).get('q');
    if (pedido) { searchInput.value = pedido; performSearch(); }
});

// Cambiar de pestaña programáticamente
function switchTab(tabId) {
    const targetBtn = document.querySelector(`.nav-btn[data-tab="${tabId}"]`);
    if (targetBtn) {
        targetBtn.click();
    }
}

// --- BÚSQUEDA Y RESULTADOS (YOUTUBE) ---
async function performSearch() {
    closePlayer();
    const query = searchInput.value.trim();
    if (!query) return;

    searchBtn.disabled = true;
    const ytRegex = /^(https?:\/\/)?(www\.)?(youtube\.com|youtu\.be)\/.+$/;
    if (ytRegex.test(query) && query.includes('list=')) {
        loadPlaylist(query);
        searchBtn.disabled = false;
        return;
    }

    resultsContainer.innerHTML = '<div class="placeholder-text"><div class="spinner"></div>Analizando YouTube...</div>';
    dynamicHeader.classList.add('hidden');

    try {
        const response = await fetch(`/api/search?q=${encodeURIComponent(query)}`);
        const results = await response.json();
        renderGrid(results, 'search');
    } catch (error) {
        resultsContainer.innerHTML = '<div class="placeholder-text">Error al buscar resultados de YouTube.</div>';
    } finally {
        searchBtn.disabled = false;
    }
}

function renderGrid(items, mode = 'search') {
    resultsContainer.innerHTML = '';
    if (!items || items.length === 0) {
        resultsContainer.innerHTML = '<div class="placeholder-text">No se encontraron resultados.</div>';
        return;
    }

    if (mode === 'playlist') dynamicHeader.classList.remove('hidden');

    items.forEach(item => {
        const card = document.createElement('div');
        const isInQueue = downloadQueue.has(item.id);
        
        card.className = `video-card ${isInQueue ? 'selected' : ''}`;
        card.id = `card-${item.id}`;
        
        card.onmouseenter = () => handleMouseEnter(item.id, card);
        card.onmouseleave = () => handleMouseLeave(item.id, card);

        const isPlaylist = item.isPlaylist;
        const duration = item.duration && item.duration !== 'N/A' ? `<span class="duration-badge">${item.duration}</span>` : '';
        const badge = isPlaylist ? '<span class="badge-playlist">LISTA</span>' : '';
        const checkedAttr = isInQueue ? 'checked' : '';

        // Escapar caracteres del título
        const escapedTitle = item.title.replace(/'/g, "\\'").replace(/"/g, '&quot;');

        card.innerHTML = `
            <input type="checkbox" class="card-checkbox" data-id="${item.id}" ${checkedAttr} onclick="handleCheckboxClick(event, ${JSON.stringify(item).replace(/"/g, '&quot;')})">
            <div class="thumb-container">
                <img src="${item.thumbnail}" class="video-thumb" alt="${item.title}" onclick="${isPlaylist ? `loadPlaylist('${item.url}')` : `openPlayer('${item.id}')`}">
                <div id="preview-${item.id}" class="preview-overlay"></div>
                ${duration}
                ${badge}
            </div>
            <div class="video-info">
                <h3 title="${item.title}">${item.title}</h3>
                <div class="video-actions">
                    ${isPlaylist ? `
                        <button class="btn-action featured" onclick="loadPlaylist('${item.url}')">Explorar Lista</button>
                    ` : `
                        <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 5px;">
                            <button class="btn-action" onclick="handleAction('${item.id}', 'mp3', '${escapedTitle}')">MP3</button>
                            <button class="btn-action" onclick="handleAction('${item.id}', 'mp4', '${escapedTitle}')">MP4</button>
                        </div>
                        <button class="btn-action featured" onclick="handleAction('${item.id}', 'transcribe', '${escapedTitle}')">Transcripción</button>
                    `}
                </div>
            </div>
        `;
        resultsContainer.appendChild(card);
    });
}

// Previsualización al pasar el mouse
async function handleMouseEnter(id, cardElement) {
    if (cardElement.querySelector('.badge-playlist')) return;

    hoverTimers[id] = setTimeout(() => {
        const overlay = cardElement.querySelector('.preview-overlay');
        overlay.classList.add('visible');

        if (activePlayers[id]) {
            try { activePlayers[id].playVideo(); } catch (e) {}
        } else {
            activePlayers[id] = new YT.Player(`preview-${id}`, {
                height: '100%',
                width: '100%',
                videoId: id,
                playerVars: {
                    'autoplay': 1,
                    'controls': 0,
                    'modestbranding': 1,
                    'rel': 0,
                    'start': 0,
                    'mute': 1 // Mudo por defecto para evitar molestias al usuario
                },
                events: {
                    'onReady': (event) => event.target.playVideo(),
                    'onError': (event) => {
                        console.warn(`Error en reproducción embebida del video ${id}:`, event.data);
                        if (overlay) overlay.classList.remove('visible');
                        try { event.target.stopVideo(); } catch (e) {}
                    }
                }
            });
        }
    }, 1200);
}

function handleMouseLeave(id, cardElement) {
    if (hoverTimers[id]) {
        clearTimeout(hoverTimers[id]);
        delete hoverTimers[id];
    }
    
    const overlay = cardElement.querySelector('.preview-overlay');
    if (overlay) overlay.classList.remove('visible');

    if (activePlayers[id] && activePlayers[id].pauseVideo) {
        try { activePlayers[id].pauseVideo(); } catch (e) {}
    }
}

async function loadPlaylist(url) {
    resultsContainer.innerHTML = '<div class="placeholder-text"><div class="spinner"></div>Analizando lista de reproducción...</div>';
    dynamicHeader.classList.remove('hidden');
    try {
        const response = await fetch(`/api/playlist-details?url=${encodeURIComponent(url)}`);
        const data = await response.json();
        viewTitle.innerText = data.title || 'Lista de Reproducción';
        viewCount.innerText = `Mostrando ${data.videos.length} videos`;
        renderGrid(data.videos, 'playlist');
    } catch (e) {
        showNotification('Error al cargar detalles de la lista.', true);
        resultsContainer.innerHTML = '<div class="placeholder-text">Fallo al obtener la lista de reproducción.</div>';
    }
}

function openPlayer(id) {
    let startTime = 0;
    if (activePlayers[id] && activePlayers[id].getCurrentTime) {
        startTime = Math.floor(activePlayers[id].getCurrentTime());
        try { activePlayers[id].pauseVideo(); } catch (e) {}
    }

    playerContainer.innerHTML = `<iframe src="https://www.youtube.com/embed/${id}?autoplay=1&start=${startTime}" allow="autoplay; encrypted-media" allowfullscreen></iframe>`;
    playerModal.classList.remove('hidden');
}

function closePlayer() {
    playerContainer.innerHTML = '';
    playerModal.classList.add('hidden');
}

// --- GESTIÓN DE LA COLA LOCAL ---
function handleCheckboxClick(event, item) {
    event.stopPropagation();
    const checkbox = event.target;
    const card = document.getElementById(`card-${item.id}`);
    if (checkbox.checked) {
        downloadQueue.set(item.id, item);
        if (card) card.classList.add('selected');
    } else {
        downloadQueue.delete(item.id);
        if (card) card.classList.remove('selected');
    }
    updateQueueBar();
}

function updateQueueBar() {
    const count = downloadQueue.size;
    queueCount.innerText = count;
    if (count > 0) queueBar.classList.remove('hidden');
    else queueBar.classList.add('hidden');
}

function clearQueue() {
    downloadQueue.clear();
    document.querySelectorAll('.card-checkbox').forEach(c => c.checked = false);
    document.querySelectorAll('.video-card').forEach(c => c.classList.remove('selected'));
    updateQueueBar();
}

// --- ACCIONES DE PROCESAMIENTO ---
async function handleAction(id, action, title) {
    showNotification(`Añadiendo "${title}" a la cola...`);
    try {
        const response = await fetch('/api/action', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id, action, title })
        });
        const data = await response.json();
        
        if (response.ok) {
            showNotification(`Procesando: ${title}`);
            switchTab('downloadsTab');
            startJobsPolling();
        } else {
            showNotification(data.error || 'Error al procesar acción', true);
        }
    } catch (e) {
        showNotification('Error de conexión con el servidor.', true);
    }
}

async function startBatchProcess(action) {
    const items = Array.from(downloadQueue.values());
    if (items.length === 0) return;
    
    const ids = items.map(item => item.id);
    // Tomamos el primer título para la notificación principal
    const firstTitle = items[0].title;
    const label = items.length === 1 ? `"${firstTitle}"` : `Lote de ${items.length} videos`;
    
    showNotification(`Añadiendo ${label} a la cola...`);
    
    try {
        const videos = items.map(item => ({ id: item.id, title: item.title }));
        const response = await fetch('/api/action', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ videos, action, playlistTitle: 'Descarga Personalizada' })
        });
        
        if (response.ok) {
            showNotification(`Lote de descargas iniciado.`);
            clearQueue();
            switchTab('downloadsTab');
            startJobsPolling();
        } else {
            const data = await response.json();
            showNotification(data.error || 'Fallo en proceso por lotes', true);
        }
    } catch (e) {
        showNotification('Error de red al procesar el lote.', true);
    }
}

function closePlaylistView() {
    dynamicHeader.classList.add('hidden');
    resultsContainer.innerHTML = '<div class="placeholder-text">Búsqueda restaurada. Busca algo de nuevo.</div>';
    searchInput.value = '';
}

// --- GESTIÓN DE DESCARGAS Y TRABAJOS (POLLING) ---
async function loadJobs() {
    try {
        const response = await fetch('/api/jobs');
        const jobs = await response.json();
        renderJobs(jobs);
    } catch (e) {
        console.error("Error cargando trabajos", e);
    }
}

function renderJobs(jobs) {
    jobsList.innerHTML = '';
    
    if (!jobs || jobs.length === 0) {
        jobsList.innerHTML = '<div class="placeholder-text">No hay descargas recientes. ¡Busca y descarga algo!</div>';
        jobsStatusSummary.innerText = 'No hay trabajos activos';
        activeJobsBadge.classList.add('hidden');
        return;
    }

    let activeCount = 0;
    
    jobs.forEach(job => {
        const isActive = ['pending', 'downloading', 'transcribing', 'converting'].includes(job.status);
        if (isActive) activeCount++;

        const jobCard = document.createElement('div');
        jobCard.className = `job-card status-${job.status}`;

        // Determinar icono del tipo de acción
        let actionIcon = '🎵';
        if (job.action === 'mp4') actionIcon = '🎥';
        if (job.action === 'transcribe') actionIcon = '📝';
        if (job.action === 'telegram_send') actionIcon = '📤';

        // Mapeo de estados legibles
        let statusText = 'En cola...';
        let progressVal = job.progress || 0;
        let detailsText = '';

        if (job.status === 'downloading') {
            if (job.action === 'telegram_send') {
                statusText = 'Enviando...';
                detailsText = 'Subiendo a Telegram...';
            } else {
                statusText = 'Descargando...';
                detailsText = `${job.speed || ''} - ETA: ${job.eta || ''}`;
            }
        } else if (job.status === 'converting') {
            statusText = { datos: 'Poniendo título, artista y carátula...', enviando: 'Enviando a Telegram...' }[job.fase] || 'Procesando audio...';
            progressVal = 95;
        } else if (job.status === 'transcribing') {
            statusText = 'Generando Transcripción...';
            detailsText = 'Llamando a Whisper OpenAI API';
        } else if (job.status === 'completed') {
            statusText = 'Finalizado';
            progressVal = 100;
            if (job.telegram) detailsText = job.telegram.ok ? 'Enviado a Telegram' : `No se envió a Telegram: ${job.telegram.error}`;
        } else if (job.status === 'failed') {
            statusText = 'Fallo';
            detailsText = job.error || 'Error desconocido';
        }

        jobCard.innerHTML = `
            <div class="job-meta">
                <div class="job-main-info">
                    <span class="job-action-badge">${actionIcon} ${job.action.toUpperCase()}</span>
                    <h3 class="job-title" title="${job.title}">${job.title}</h3>
                </div>
                <span class="job-status-badge status-${job.status}">${statusText}</span>
            </div>
            
            <div class="job-progress-wrapper">
                <div class="job-progress-bar">
                    <div class="job-progress-fill" style="width: ${progressVal}%"></div>
                </div>
                <div class="job-progress-meta">
                    <span>${detailsText}</span>
                    <span class="progress-percent">${Math.round(progressVal)}%</span>
                </div>
            </div>
        `;
        jobsList.appendChild(jobCard);
    });

    // Actualizar badge de navegación
    if (activeCount > 0) {
        activeJobsBadge.innerText = activeCount;
        activeJobsBadge.classList.remove('hidden');
        jobsStatusSummary.innerText = `${activeCount} trabajo(s) en curso`;
    } else {
        activeJobsBadge.classList.add('hidden');
        jobsStatusSummary.innerText = 'Todos los trabajos completados';
    }

    // Detener polling si ya no hay descargas activas y antes sí había
    if (activeCount === 0 && lastActiveJobsCount > 0) {
        showNotification("¡Todas las descargas han finalizado!");
        // Cargar biblioteca automáticamente para actualizar los archivos
        if (document.getElementById('libraryTab').classList.contains('active')) {
            loadLibrary();
        }
    }
    lastActiveJobsCount = activeCount;
}

function startJobsPolling() {
    if (jobsPollingInterval) return;
    loadJobs();
    jobsPollingInterval = setInterval(async () => {
        try {
            const response = await fetch('/api/jobs');
            const jobs = await response.json();
            renderJobs(jobs);

            // Si ya no hay trabajos activos, bajar frecuencia de polling
            const activeCount = jobs.filter(j => ['pending', 'downloading', 'transcribing', 'converting'].includes(j.status)).length;
            if (activeCount === 0) {
                stopJobsPolling();
                // Hacer un polling muy lento de respaldo (cada 15s)
                jobsPollingInterval = setInterval(loadJobs, 15000);
            }
        } catch (e) {
            console.error(e);
        }
    }, 1500);
}

function stopJobsPolling() {
    if (jobsPollingInterval) {
        clearInterval(jobsPollingInterval);
        jobsPollingInterval = null;
    }
}
// --- BIBLIOTECA LOCAL ---
let telegramSyncData = { sent: [], unsent: [], unregularized: [] };

async function loadLibrary() {
    libraryGrid.innerHTML = '<div class="placeholder-text"><div class="spinner"></div>Escaneando archivos en servidor...</div>';
    try {
        const response = await fetch('/api/library');
        libraryFiles = await response.json();
        
        try {
            const syncResponse = await fetch('/api/telegram/sync-status');
            telegramSyncData = await syncResponse.json();
        } catch (err) {
            console.error("Error al cargar estado de Telegram", err);
        }
        
        // Ordenar del más nuevo al más viejo
        libraryFiles.sort((a, b) => new Date(b.mtime) - new Date(a.mtime));
        
        renderLibrary();
    } catch (e) {
        libraryGrid.innerHTML = '<div class="placeholder-text">Fallo al conectar con la biblioteca.</div>';
    }
}

function setLibraryFilter(filter) {
    currentLibraryFilter = filter;
    document.querySelectorAll('.filter-btn').forEach(btn => {
        btn.classList.remove('active');
        if (btn.getAttribute('onclick') && btn.getAttribute('onclick').includes(filter)) {
            btn.classList.add('active');
        }
    });
    renderLibrary();
}

function filterLibrary() {
    renderLibrary();
}

function isFilenameRegularized(filename) {
    const dotIdx = filename.lastIndexOf('.');
    const name = dotIdx !== -1 ? filename.substring(0, dotIdx) : filename;
    if (!name.includes(' - ')) return false;
    if (/\[[a-zA-Z0-9_-]{11}\]/.test(name)) return false;
    const parts = name.split(' - ');
    if (parts.length < 2) return false;
    if (parts[0].trim().length === 0 || parts[1].trim().length === 0) return false;
    return true;
}

function renderLibrary() {
    const searchQuery = librarySearchInput.value.toLowerCase().trim();
    
    let filtered = libraryFiles.filter(file => {
        if (currentLibraryFilter !== 'all' && file.ext !== currentLibraryFilter) {
            return false;
        }
        if (searchQuery && !file.name.toLowerCase().includes(searchQuery)) {
            return false;
        }
        return true;
    });

    libraryGrid.innerHTML = '';

    if (filtered.length === 0) {
        libraryGrid.innerHTML = '<div class="placeholder-text">No se encontraron archivos en la biblioteca.</div>';
        return;
    }

    filtered.forEach(file => {
        const card = document.createElement('div');
        card.className = `library-card type-${file.ext.replace('.', '')}`;
        
        let typeIcon = '🎵';
        let actionBtn = '';
        const sizeMB = (file.size / (1024 * 1024)).toFixed(2);
        const fileUrl = `/library-files/${encodeURIComponent(file.name)}`;
        const dateStr = new Date(file.mtime).toLocaleDateString();

        if (file.ext === '.mp3') {
            typeIcon = '🎵';
            actionBtn = `<button class="btn-lib-action play" onclick="playAudio('${fileUrl}', '${file.name.replace(/'/g, "\\'")}')">Reproducir</button>`;
        } else if (file.ext === '.mp4') {
            typeIcon = '🎥';
            actionBtn = `<button class="btn-lib-action play" onclick="playVideo('${fileUrl}', '${file.name.replace(/'/g, "\\'")}')">Ver Video</button>`;
        } else if (file.ext === '.txt') {
            typeIcon = '📝';
            actionBtn = `<button class="btn-lib-action transcribe" onclick="viewTranscription('${fileUrl}', '${file.name.replace(/'/g, "\\'")}')">Leer Transcripción</button>`;
        }
        
        const isSent = telegramSyncData.sent.includes(file.name);
        const isReg = isFilenameRegularized(file.name);
        
        let tgBadge = '';
        let tgActionBtn = '';
        
        if (isSent) {
            tgBadge = '<span class="badge-tg-status sent">Enviado</span>';
            tgActionBtn = `<button class="btn-lib-action delete-tg" onclick="deleteFromTelegram('${file.name.replace(/'/g, "\\'")}')">Quitar de TG</button>`;
        } else if (isReg) {
            tgBadge = '<span class="badge-tg-status unsent">Pendiente</span>';
            tgActionBtn = `<button class="btn-lib-action telegram" onclick="sendToTelegram('${file.name.replace(/'/g, "\\'")}')">Telegram</button>`;
        } else {
            tgBadge = '<span class="badge-tg-status unregularized">Sin Regularizar</span>';
            tgActionBtn = `<button class="btn-lib-action regularize" onclick="openRegularizeModal('${file.name.replace(/'/g, "\\'")}')" style="border-color: var(--warning); color: var(--warning);">Regularizar</button>`;
        }

        card.innerHTML = `
            <div class="lib-icon">${typeIcon}</div>
            <div class="lib-info">
                <div class="lib-title-row">
                    <h3 title="${file.name}">${file.name}</h3>
                    <button class="btn-icon-edit" onclick="openRegularizeModal('${file.name.replace(/'/g, "\\'")}')" title="Renombrar Archivo">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"></path><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"></path></svg>
                    </button>
                </div>
                <div class="lib-status-row">${tgBadge}</div>
                <div class="lib-meta">
                    <span>${sizeMB} MB</span>
                    <span class="lib-meta-divider">•</span>
                    <span>${dateStr}</span>
                </div>
            </div>
            <div class="lib-actions">
                ${actionBtn}
                ${tgActionBtn}
                <a href="${fileUrl}" download="${file.name}" class="btn-lib-action download" title="Descargar a PC">Descargar</a>
                <button class="btn-lib-action delete" onclick="deleteLibraryFile('${file.name.replace(/'/g, "\\'")}')">Eliminar</button>
            </div>
        `;

        libraryGrid.appendChild(card);
    });
}

// Reproductor de Audio
function playAudio(url, filename) {
    audioPlayingTitle.innerText = filename;
    localAudio.src = url;
    audioPlayerPanel.classList.remove('hidden');
    localAudio.play();

    // Actualizar timer de reproducción
    localAudio.ontimeupdate = () => {
        const cur = formatTime(localAudio.currentTime);
        const dur = formatTime(localAudio.duration || 0);
        audioTime.innerText = `${cur} / ${dur}`;
    };
}

function closeAudioPlayer() {
    localAudio.pause();
    localAudio.src = '';
    audioPlayerPanel.classList.add('hidden');
}

// Reproductor de Video (reusa modal de YT)
function playVideo(url, filename) {
    playerContainer.innerHTML = `<video src="${url}" controls autoplay class="local-video-player"></video>`;
    playerModal.classList.remove('hidden');
}

// Visualizador de Transcripciones
async function viewTranscription(url, filename) {
    transcribeModalTitle.innerText = `Transcripción: ${filename}`;
    transcribeModalBody.innerHTML = '<div class="spinner"></div> Cargando texto...';
    transcribeModal.classList.remove('hidden');
    try {
        const response = await fetch(url);
        const text = await response.text();
        transcribeModalBody.innerText = text;
    } catch (e) {
        transcribeModalBody.innerText = 'Error al cargar el contenido de la transcripción.';
    }
}

function closeTranscribeModal() {
    transcribeModal.classList.add('hidden');
}

function copyTranscriptionToClipboard() {
    const text = transcribeModalBody.innerText;
    navigator.clipboard.writeText(text).then(() => {
        showNotification("Transcripción copiada al portapapeles.");
    }).catch(err => {
        showNotification("No se pudo copiar el texto.", true);
    });
}

async function deleteLibraryFile(filename) {
    if (!confirm(`¿Estás seguro de que deseas eliminar permanentemente: ${filename}?`)) {
        return;
    }

    try {
        const response = await fetch(`/api/library?file=${encodeURIComponent(filename)}`, {
            method: 'DELETE'
        });
        
        if (response.ok) {
            showNotification('Archivo eliminado correctamente.');
            loadLibrary();
        } else {
            const data = await response.json();
            showNotification(data.error || 'Error al eliminar el archivo.', true);
        }
    } catch (e) {
        showNotification('Error de conexión al eliminar archivo.', true);
    }
}

async function sendToTelegram(filename) {
    showNotification(`Preparando envío de "${filename}" a Telegram...`);
    try {
        const response = await fetch('/api/telegram/send', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ filename })
        });
        
        const data = await response.json();
        if (response.ok) {
            showNotification('¡Archivo enviado a Telegram con éxito!');
            loadLibrary();
        } else {
            showNotification(data.error || 'Fallo al enviar a Telegram.', true);
        }
    } catch (e) {
        showNotification('Error de conexión con el servidor al enviar a Telegram.', true);
    }
}

async function deleteFromTelegram(filename) {
    if (!confirm(`¿Estás seguro de que deseas eliminar este archivo del canal de Telegram?`)) {
        return;
    }
    showNotification(`Borrando "${filename}" de Telegram...`);
    try {
        const response = await fetch('/api/telegram/delete', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ filename })
        });
        
        const data = await response.json();
        if (response.ok) {
            showNotification('¡Mensaje eliminado de Telegram con éxito!');
            loadLibrary();
        } else {
            showNotification(data.error || 'Fallo al borrar de Telegram.', true);
        }
    } catch (e) {
        showNotification('Error de conexión al borrar de Telegram.', true);
    }
}

// --- CONTROL DE MODAL DE SINCRONIZACIÓN DE TELEGRAM ---
const telegramSyncModal = document.getElementById('telegramSyncModal');
const syncSentCount = document.getElementById('syncSentCount');
const syncUnsentCount = document.getElementById('syncUnsentCount');
const syncUnsentList = document.getElementById('syncUnsentList');
const btnSendSyncBatch = document.getElementById('btnSendSyncBatch');

async function openTelegramSyncModal() {
    syncUnsentList.innerHTML = '<li>Cargando archivos pendientes...</li>';
    telegramSyncModal.classList.remove('hidden');
    
    try {
        const response = await fetch('/api/telegram/sync-status');
        const data = await response.json();
        telegramSyncData = data;
        
        syncSentCount.innerText = data.sent.length;
        syncUnsentCount.innerText = data.unsent.length;
        document.getElementById('syncUnregularizedCount').innerText = data.unregularized.length;
        
        syncUnsentList.innerHTML = '';
        if (data.unsent.length === 0 && data.unregularized.length === 0) {
            syncUnsentList.innerHTML = '<li>🎉 ¡No hay archivos pendientes! Todo está al día en Telegram.</li>';
            btnSendSyncBatch.disabled = true;
        } else {
            // Render list of unsent and ready
            if (data.unsent.length > 0) {
                const sectionHeader = document.createElement('li');
                sectionHeader.innerHTML = '<strong style="color: var(--primary);">Listos para enviar:</strong>';
                sectionHeader.style.borderBottom = 'none';
                syncUnsentList.appendChild(sectionHeader);
                
                data.unsent.forEach(file => {
                    const li = document.createElement('li');
                    li.style.display = 'flex';
                    li.style.justifyContent = 'space-between';
                    li.style.alignItems = 'center';
                    li.innerHTML = `
                        <span style="color: var(--text-dim); text-overflow: ellipsis; overflow: hidden; white-space: nowrap; max-width: 70%;" title="${file}">${file}</span>
                        <button class="btn-lib-action regularize" onclick="closeTelegramSyncModal(); openRegularizeModal('${file.replace(/'/g, "\\'")}')" style="padding: 2px 6px; font-size: 0.7rem; border-color: var(--primary); color: var(--primary); background: transparent; cursor: pointer; border-radius: 4px;">Editar</button>
                    `;
                    syncUnsentList.appendChild(li);
                });
            }
            
            // Render list of unregularized
            if (data.unregularized.length > 0) {
                const sectionHeader = document.createElement('li');
                sectionHeader.innerHTML = '<strong style="color: var(--warning); margin-top: 1rem; display: block;">Requieren Regularización (No se enviarán en lote):</strong>';
                sectionHeader.style.borderBottom = 'none';
                syncUnsentList.appendChild(sectionHeader);
                
                data.unregularized.forEach(file => {
                    const li = document.createElement('li');
                    li.style.display = 'flex';
                    li.style.justifyContent = 'space-between';
                    li.style.alignItems = 'center';
                    li.innerHTML = `
                        <span style="color: var(--text-dim); text-overflow: ellipsis; overflow: hidden; white-space: nowrap; max-width: 70%;" title="${file}">${file}</span>
                        <button class="btn-lib-action regularize" onclick="closeTelegramSyncModal(); openRegularizeModal('${file.replace(/'/g, "\\'")}')" style="padding: 2px 6px; font-size: 0.7rem; border-color: var(--warning); color: var(--warning); background: transparent; cursor: pointer; border-radius: 4px;">Regularizar</button>
                    `;
                    syncUnsentList.appendChild(li);
                });
            }
            btnSendSyncBatch.disabled = data.unsent.length === 0;
        }
    } catch (e) {
        syncUnsentList.innerHTML = '<li>Error al obtener datos del servidor.</li>';
    }
}

function closeTelegramSyncModal() {
    telegramSyncModal.classList.add('hidden');
}

// --- REGULARIZACIÓN DE NOMBRES ---
function openRegularizeModal(filename) {
    currentFileToRegularize = filename;
    regCurrentFilename.innerText = filename;
    
    // Rellenar entrada inicial limpiando la extensión e IDs de yt-dlp
    const dotIdx = filename.lastIndexOf('.');
    const base = dotIdx !== -1 ? filename.substring(0, dotIdx) : filename;
    const cleanBase = base.replace(/\[[a-zA-Z0-9_-]{11}\]/g, '').trim();
    regNewNameInput.value = cleanBase;
    
    btnRegSuggest.disabled = false;
    btnRegSuggest.innerText = '🪄 Sugerir con Gemini';
    
    regularizeModal.classList.remove('hidden');
}

function closeRegularizeModal() {
    regularizeModal.classList.add('hidden');
    currentFileToRegularize = '';
}

async function getGeminiSuggestion() {
    if (!currentFileToRegularize) return;
    
    btnRegSuggest.disabled = true;
    btnRegSuggest.innerText = 'Consultando Gemini...';
    
    try {
        const response = await fetch('/api/telegram/regularize', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ filename: currentFileToRegularize })
        });
        const data = await response.json();
        
        if (response.ok) {
            if (data.suggestedName) {
                regNewNameInput.value = data.suggestedName;
                showNotification('Sugerencia de Gemini obtenida.');
            } else {
                showNotification('Gemini no identificó la canción. Edítala manualmente.', true);
            }
        } else {
            showNotification(data.error || 'Error al regularizar con Gemini.', true);
        }
    } catch (e) {
        showNotification('Error al conectar con el servidor.', true);
    } finally {
        btnRegSuggest.disabled = false;
        btnRegSuggest.innerText = '🪄 Sugerir con Gemini';
    }
}

async function saveNewFilename() {
    const newName = regNewNameInput.value.trim();
    if (!newName) {
        showNotification('El nombre no puede estar vacío.', true);
        return;
    }
    
    if (!newName.includes(' - ')) {
        showNotification('El nombre debe seguir el formato "Artista - Canción" (separado por guión y espacios).', true);
        return;
    }
    
    const dotIdx = currentFileToRegularize.lastIndexOf('.');
    const ext = dotIdx !== -1 ? currentFileToRegularize.substring(dotIdx) : '';
    const newFilenameWithExt = newName + ext;
    
    btnRegSave.disabled = true;
    showNotification('Renombrando archivo...');
    
    try {
        const response = await fetch('/api/library/rename', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                oldFilename: currentFileToRegularize,
                newFilename: newFilenameWithExt
            })
        });
        
        const data = await response.json();
        if (response.ok) {
            showNotification('Archivo renombrado correctamente.');
            closeRegularizeModal();
            loadLibrary();
        } else {
            showNotification(data.error || 'Fallo al renombrar archivo.', true);
        }
    } catch (e) {
        showNotification('Error al renombrar archivo.', true);
    } finally {
        btnRegSave.disabled = false;
    }
}

async function markAllAsSent() {
    if (telegramSyncData.unsent.length === 0) {
        showNotification('No hay archivos pendientes para marcar.', true);
        return;
    }
    if (!confirm(`¿Deseas marcar las ${telegramSyncData.unsent.length} canciones locales pendientes como "Enviadas" (sin enviarlas realmente)?`)) {
        return;
    }
    
    try {
        const response = await fetch('/api/telegram/sync-mark-sent', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ filenames: telegramSyncData.unsent })
        });
        
        if (response.ok) {
            showNotification('Sincronización manual completada.');
            closeTelegramSyncModal();
            loadLibrary();
        } else {
            showNotification('Fallo al actualizar registro.', true);
        }
    } catch (e) {
        showNotification('Error de conexión con el servidor.', true);
    }
}

async function sendPendingBatch() {
    if (telegramSyncData.unsent.length === 0) return;
    
    showNotification(`Encolando lote de ${telegramSyncData.unsent.length} archivos para enviar a Telegram...`);
    closeTelegramSyncModal();
    
    try {
        const response = await fetch('/api/telegram/sync-send-batch', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ filenames: telegramSyncData.unsent })
        });
        
        if (response.ok) {
            showNotification('Lote de envíos a Telegram encolado.');
            switchTab('downloadsTab');
            startJobsPolling();
        } else {
            showNotification('Error al encolar lote de envíos.', true);
        }
    } catch (e) {
        showNotification('Error de red al enviar lote.', true);
    }
}

// --- AJUSTES ---
async function checkApiKeyStatus() {
    try {
        const response = await fetch('/api/settings');
        const data = await response.json();
        
        // OpenAI status
        if (data.hasApiKey) {
            apiKeyStatus.innerText = `Clave configurada: ${data.maskedKey}`;
            apiKeyStatus.className = 'api-status-label configured';
            apiKeyInput.placeholder = '••••••••••••••••••••••••••••';
        } else {
            apiKeyStatus.innerText = 'Clave no configurada (las transcripciones fallarán)';
            apiKeyStatus.className = 'api-status-label missing';
        }

        // Gemini status
        const geminiKeyStatus = document.getElementById('geminiKeyStatus');
        const geminiKeyInput = document.getElementById('geminiKeyInput');
        if (data.hasGeminiKey) {
            geminiKeyStatus.innerText = `Clave configurada: ${data.maskedGeminiKey}`;
            geminiKeyStatus.className = 'api-status-label configured';
            geminiKeyInput.placeholder = '••••••••••••••••••••••••••••';
        } else {
            geminiKeyStatus.innerText = 'Clave no configurada (sugerencias IA desactivadas)';
            geminiKeyStatus.className = 'api-status-label missing';
        }

        // Telegram status
        const tgTokenStatus = document.getElementById('tgTokenStatus');
        const tgTokenInput = document.getElementById('tgTokenInput');
        if (data.hasTgToken) {
            tgTokenStatus.innerText = `Token configurado: ${data.maskedTgToken}`;
            tgTokenStatus.className = 'api-status-label configured';
            tgTokenInput.placeholder = '••••••••••••••••••••••••••••';
        } else {
            tgTokenStatus.innerText = 'Token no configurado';
            tgTokenStatus.className = 'api-status-label missing';
        }

        const tgChatIdStatus = document.getElementById('tgChatIdStatus');
        const tgChatIdInput = document.getElementById('tgChatIdInput');
        if (data.hasTgChatId) {
            tgChatIdStatus.innerText = `Chat ID configurado: ${data.maskedTgChatId}`;
            tgChatIdStatus.className = 'api-status-label configured';
            tgChatIdInput.placeholder = '••••••••••••••••••••••••••••';
        } else {
            tgChatIdStatus.innerText = 'Chat ID no configurado';
            tgChatIdStatus.className = 'api-status-label missing';
        }
    } catch (e) {
        console.error("Error al obtener estado de los ajustes:", e);
    }
}

async function saveSettings() {
    const apiKey = apiKeyInput.value.trim();
    const tgToken = document.getElementById('tgTokenInput').value.trim();
    const tgChatId = document.getElementById('tgChatIdInput').value.trim();
    const geminiKey = document.getElementById('geminiKeyInput').value.trim();

    if (!apiKey && !tgToken && !tgChatId && !geminiKey) {
        showNotification('No hay campos editados para guardar.', true);
        return;
    }

    showNotification('Guardando ajustes...');
    try {
        const response = await fetch('/api/settings', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ apiKey, tgToken, tgChatId, geminiKey })
        });
        
        if (response.ok) {
            showNotification('Ajustes guardados correctamente.');
            apiKeyInput.value = '';
            document.getElementById('tgTokenInput').value = '';
            document.getElementById('tgChatIdInput').value = '';
            document.getElementById('geminiKeyInput').value = '';
            checkApiKeyStatus();
        } else {
            showNotification('Error al guardar ajustes.', true);
        }
    } catch (e) {
        showNotification('Error de conexión al guardar.', true);
    }
}

function toggleVisibility(inputId, btnId) {
    const input = document.getElementById(inputId);
    const btn = document.getElementById(btnId);
    if (input.type === 'password') {
        input.type = 'text';
        btn.innerText = 'Ocultar';
    } else {
        input.type = 'password';
        btn.innerText = 'Mostrar';
    }
}

// --- UTILIDADES ---
function showNotification(text, isError = false) {
    notificationText.innerText = text;
    notification.className = `notification ${isError ? 'error' : ''}`;
    notification.classList.remove('hidden');
    
    // Auto-ocultar tras 4 segundos
    setTimeout(() => {
        notification.classList.add('hidden');
    }, 4000);
}

function formatTime(secs) {
    const m = Math.floor(secs / 60).toString().padStart(2, '0');
    const s = Math.floor(secs % 60).toString().padStart(2, '0');
    return `${m}:${s}`;
}

// --- BÚSQUEDA Y DESCARGA MASIVA ---
let bulkFileContent = '';

function toggleBulkCollapse() {
    const container = document.getElementById('bulkUploadContainer');
    const icon = document.getElementById('bulkCollapseIcon');
    if (container.classList.contains('collapsed')) {
        container.classList.remove('collapsed');
        icon.innerText = '▲';
    } else {
        container.classList.add('collapsed');
        icon.innerText = '▼';
    }
}

function handleBulkFileSelect(event) {
    const file = event.target.files[0];
    const label = document.getElementById('fileNameLabel');
    const btn = document.getElementById('btnProcessBulk');
    
    if (file) {
        label.innerText = file.name;
        btn.disabled = false;
        
        const reader = new FileReader();
        reader.onload = (e) => {
            bulkFileContent = e.target.result;
        };
        reader.readAsText(file);
    } else {
        label.innerText = 'Ningún archivo seleccionado';
        btn.disabled = true;
        bulkFileContent = '';
    }
}

async function processBulkFile() {
    if (!bulkFileContent) {
        showNotification('Por favor, selecciona un archivo válido.', true);
        return;
    }

    const btn = document.getElementById('btnProcessBulk');
    btn.disabled = true;
    showNotification('Analizando archivo y validando biblioteca...');

    const songs = bulkFileContent
        .split('\n')
        .map(line => line.trim())
        .filter(line => line.length > 0 && line.includes('-'));

    if (songs.length === 0) {
        showNotification('El archivo no contiene canciones válidas en formato "Artista - Canción".', true);
        btn.disabled = false;
        return;
    }

    try {
        const response = await fetch('/api/action/bulk', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ songs })
        });
        
        const data = await response.json();
        
        if (response.ok) {
            showNotification(`Lote masivo procesado: ${data.queuedCount} en cola.`);
            
            document.getElementById('statQueuedCount').innerText = data.queuedCount;
            document.getElementById('statSkippedCount').innerText = data.skippedSongs.length;
            
            const skippedList = document.getElementById('skippedSongsList');
            skippedList.innerHTML = '';
            if (data.skippedSongs.length > 0) {
                data.skippedSongs.forEach(song => {
                    const li = document.createElement('li');
                    li.innerText = song;
                    skippedList.appendChild(li);
                });
                document.getElementById('bulkReportDetails').style.display = 'block';
            } else {
                skippedList.innerHTML = '<li>Ninguna canción fue omitida (todas son nuevas).</li>';
            }
            
            document.getElementById('bulkReportContainer').classList.remove('hidden');
            
            document.getElementById('bulkFileInput').value = '';
            document.getElementById('fileNameLabel').innerText = 'Ningún archivo seleccionado';
            bulkFileContent = '';

            startJobsPolling();
            
            setTimeout(() => {
                switchTab('downloadsTab');
            }, 4000);
            
        } else {
            showNotification(data.error || 'Error al procesar lote masivo.', true);
            btn.disabled = false;
        }
    } catch (e) {
        showNotification('Error al conectar con el servidor para proceso masivo.', true);
        btn.disabled = false;
    }
}

// --- EVENT LISTENERS GENERALES ---
searchBtn.addEventListener('click', performSearch);
searchInput.addEventListener('keypress', (e) => { if (e.key === 'Enter') performSearch(); });
closeModal.addEventListener('click', closePlayer);
playerModal.addEventListener('click', (e) => { if (e.target === playerModal) closePlayer(); });

window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
        if (!playerModal.classList.contains('hidden')) closePlayer();
        if (!transcribeModal.classList.contains('hidden')) closeTranscribeModal();
    }
});
