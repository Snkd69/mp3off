'use strict';

const DB_NAME = 'offline-mp3-player';
const DB_VERSION = 1;
const AUDIO_EXTENSIONS = ['.mp3'];
const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const audio = $('#audio');
const viewRoot = $('#view');
const modalRoot = $('#modalRoot');
const fileInput = $('#fileInput');

let db;
let tracks = [];
let playlists = [];
let currentView = 'library';
let activePlaylistId = null;
let currentTrackId = null;
let currentObjectUrl = null;
let preparedNext = null;
let queuedNextId = null;
let repeatMode = 'off'; // off | all | one
let shuffleEnabled = false;
let searchTerm = '';
let toastTimer;
const objectUrls = new Map();

function makeId() {
  return globalThis.crypto?.randomUUID?.() || `id-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function escapeHTML(value = '') {
  return String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
}

function formatTime(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60).toString().padStart(2, '0');
  return `${mins}:${secs}`;
}

function toast(message) {
  const element = $('#toast');
  element.textContent = message;
  element.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => element.classList.remove('show'), 2600);
}

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains('tracks')) {
        const store = database.createObjectStore('tracks', { keyPath: 'id' });
        store.createIndex('addedAt', 'addedAt');
      }
      if (!database.objectStoreNames.contains('playlists')) {
        database.createObjectStore('playlists', { keyPath: 'id' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Không mở được IndexedDB.'));
    request.onblocked = () => reject(new Error('Cơ sở dữ liệu đang bị khóa bởi một tab khác.'));
  });
}

function idbRequest(storeName, mode, operation) {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(storeName, mode);
    const request = operation(transaction.objectStore(storeName));
    let result;
    request.onsuccess = () => { result = request.result; };
    request.onerror = () => reject(request.error || new Error('Lỗi truy cập dữ liệu.'));
    transaction.oncomplete = () => resolve(result);
    transaction.onerror = () => reject(transaction.error || new Error('Lỗi giao dịch dữ liệu.'));
    transaction.onabort = () => reject(transaction.error || new Error('Giao dịch dữ liệu bị hủy.'));
  });
}

async function getAllTrackMetadata() {
  return new Promise((resolve, reject) => {
    const result = [];
    const transaction = db.transaction('tracks', 'readonly');
    const request = transaction.objectStore('tracks').openCursor();
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return;
      const record = cursor.value;
      const { blob, artwork, ...metadata } = record;
      result.push(metadata);
      cursor.continue();
    };
    transaction.oncomplete = () => resolve(result.sort((a, b) => a.addedAt - b.addedAt));
    transaction.onerror = () => reject(transaction.error || new Error('Không đọc được thư viện.'));
  });
}

async function refreshData() {
  const previousArtwork = new Map(tracks.map((track) => [track.id, track.artworkUrl]));
  [tracks, playlists] = await Promise.all([
    getAllTrackMetadata(),
    idbRequest('playlists', 'readonly', (store) => store.getAll())
  ]);
  for (const track of tracks) track.artworkUrl = previousArtwork.get(track.id) || null;
  playlists.sort((a, b) => a.createdAt - b.createdAt);
  queuedNextId = null;
  preparedNext = null;
  if (activePlaylistId && !playlists.some((playlist) => playlist.id === activePlaylistId)) activePlaylistId = null;
  $('#trackCount').textContent = tracks.length;
  render();
}

function getTrack(id) {
  return idbRequest('tracks', 'readonly', (store) => store.get(id));
}

function getCurrentQueue() {
  if (!activePlaylistId) return tracks;
  const playlist = playlists.find((item) => item.id === activePlaylistId);
  if (!playlist) return tracks;
  const idSet = new Set(playlist.trackIds || []);
  return tracks.filter((track) => idSet.has(track.id));
}

function findNextTrackId() {
  if (queuedNextId) return queuedNextId;
  const queue = getCurrentQueue();
  if (!queue.length || !currentTrackId) return null;
  if (shuffleEnabled && queue.length > 1) {
    const candidates = queue.filter((track) => track.id !== currentTrackId);
    queuedNextId = candidates[Math.floor(Math.random() * candidates.length)]?.id || null;
    return queuedNextId;
  }
  const index = queue.findIndex((track) => track.id === currentTrackId);
  if (index < 0) queuedNextId = queue[0]?.id || null;
  else if (index < queue.length - 1) queuedNextId = queue[index + 1].id;
  else queuedNextId = repeatMode === 'all' ? queue[0].id : null;
  return queuedNextId;
}

function findPreviousTrackId() {
  const queue = getCurrentQueue();
  if (!queue.length || !currentTrackId) return null;
  const index = queue.findIndex((track) => track.id === currentTrackId);
  if (index > 0) return queue[index - 1].id;
  return repeatMode === 'all' ? queue[queue.length - 1].id : null;
}

function getObjectUrl(id, blob) {
  if (objectUrls.has(id)) return objectUrls.get(id);
  const url = URL.createObjectURL(blob);
  objectUrls.set(id, url);
  return url;
}

function pruneObjectUrls(keepIds = []) {
  const keep = new Set(keepIds);
  for (const [id, url] of objectUrls.entries()) {
    if (!keep.has(id)) {
      URL.revokeObjectURL(url);
      objectUrls.delete(id);
    }
  }
}

async function prepareNextTrack() {
  const nextId = findNextTrackId();
  if (!nextId) {
    preparedNext = null;
    return;
  }
  if (preparedNext?.id === nextId) return;
  preparedNext = null;
  try {
    const record = await getTrack(nextId);
    if (!record?.blob || nextId !== findNextTrackId()) return;
    const url = getObjectUrl(nextId, record.blob);
    preparedNext = { id: nextId, url, artwork: record.artwork || null };
    pruneObjectUrls([currentTrackId, nextId, `art-${currentTrackId}`]);
  } catch (error) {
    console.warn('Preload next track failed:', error);
  }
}

async function selectTrack(id) {
  const metadata = tracks.find((track) => track.id === id);
  if (!metadata) return;
  queuedNextId = null;
  preparedNext = null;
  try {
    const record = await getTrack(id);
    if (!record?.blob) throw new Error('Không tìm thấy dữ liệu MP3. Hãy import lại bài hát.');
    const url = getObjectUrl(id, record.blob);
    currentTrackId = id;
    currentObjectUrl = url;
    audio.pause();
    audio.src = url;
    audio.loop = repeatMode === 'one';
    audio.load();
    updateMediaMetadata(metadata, record.artwork);
    pruneObjectUrls([id, `art-${id}`]);
    updatePlaybackUI();
    await prepareNextTrack();
    if (currentView === 'player') renderPlayer();
    toast(`Đã chọn: ${metadata.title}. Nhấn Phát để nghe.`);
  } catch (error) {
    console.error(error);
    toast(error.message || 'Không tải được bài hát.');
  }
}

function activatePreparedNext(autoplay = true) {
  if (!preparedNext) return false;
  const next = preparedNext;
  const metadata = tracks.find((track) => track.id === next.id);
  if (!metadata) return false;
  currentTrackId = next.id;
  currentObjectUrl = next.url;
  preparedNext = null;
  queuedNextId = null;
  audio.pause();
  audio.src = next.url;
  audio.loop = repeatMode === 'one';
  audio.load();
  updateMediaMetadata(metadata, next.artwork);
  updatePlaybackUI();
  if (autoplay) {
    setAudioPlaybackMode();
    const playPromise = audio.play();
    if (playPromise?.catch) playPromise.catch((error) => toast(`Không tự phát được bài tiếp theo: ${error.message}`));
  }
  prepareNextTrack();
  if (currentView === 'player') renderPlayer();
  return true;
}

async function nextTrack({ autoplay = true, automatic = false } = {}) {
  if (repeatMode === 'one' && automatic) {
    audio.currentTime = 0;
    audio.play().catch(() => {});
    return;
  }
  if (preparedNext && preparedNext.id === findNextTrackId()) {
    activatePreparedNext(autoplay);
    return;
  }
  const nextId = findNextTrackId();
  if (!nextId) {
    if (automatic) toast('Đã phát hết playlist.');
    return;
  }
  await selectTrack(nextId);
  if (autoplay) {
    // The track is fetched from IndexedDB asynchronously. On iOS, ask for a fresh tap
    // if the browser no longer considers this continuation a user-initiated play.
    try {
      setAudioPlaybackMode();
      await audio.play();
    } catch (error) {
      toast('Bài tiếp theo đã sẵn sàng. Nhấn Phát để tiếp tục.');
    }
  }
}

async function previousTrack({ autoplay = true } = {}) {
  if (audio.currentTime > 3) {
    audio.currentTime = 0;
    return;
  }
  const previousId = findPreviousTrackId();
  if (!previousId) {
    audio.currentTime = 0;
    return;
  }
  await selectTrack(previousId);
  if (autoplay) {
    try {
      setAudioPlaybackMode();
      await audio.play();
    } catch (error) {
      toast('Bài trước đã sẵn sàng. Nhấn Phát để tiếp tục.');
    }
  }
}

function setAudioPlaybackMode() {
  // Safari 16.4+ exposes AudioSession. Keep playback on a native HTMLAudioElement;
  // do not route it through Web Audio / AudioContext, which is suspended in background.
  try {
    if (navigator.audioSession) navigator.audioSession.type = 'playback';
  } catch (error) {
    console.debug('AudioSession API unavailable:', error);
  }
}

function togglePlayback() {
  if (!currentTrackId || !audio.src) {
    const firstTrack = getCurrentQueue()[0] || tracks[0];
    if (!firstTrack) {
      toast('Thư viện đang trống. Hãy import MP3 trước.');
      return;
    }
    selectTrack(firstTrack.id);
    return;
  }
  if (audio.paused) {
    setAudioPlaybackMode();
    const playPromise = audio.play();
    if (playPromise?.catch) playPromise.catch((error) => toast(`Trình duyệt không thể phát âm thanh: ${error.message}`));
  } else {
    audio.pause();
  }
}

function updateMediaMetadata(track, artworkBlob) {
  let artwork = './icons/icon-512-v14.png';
  if (artworkBlob) {
    artwork = getObjectUrl(`art-${track.id}`, artworkBlob);
    track.artworkUrl = artwork;
  } else {
    track.artworkUrl = null;
  }
  if (!('mediaSession' in navigator) || typeof MediaMetadata === 'undefined') return;
  try {
    const metadata = {
      title: track.title || 'Unknown title',
      artist: track.artist || 'Local MP3',
      album: track.album || 'Offline MP3'
    };
    if (artworkBlob) metadata.artwork = [{ src: artwork, sizes: '512x512', type: artworkBlob.type || 'image/jpeg' }];
    else if (location.protocol === 'https:' || location.protocol === 'http:') metadata.artwork = [{ src: new URL('./icons/icon-512-v14.png', document.baseURI).href, sizes: '512x512', type: 'image/png' }];
    navigator.mediaSession.metadata = new MediaMetadata(metadata);
  } catch (error) {
    console.debug('Media metadata unavailable:', error);
  }
}

function setupMediaSession() {
  if (!('mediaSession' in navigator)) return;
  const actions = {
    play: () => { setAudioPlaybackMode(); audio.play().catch(() => {}); },
    pause: () => audio.pause(),
    previoustrack: () => previousTrack({ autoplay: true }),
    nexttrack: () => nextTrack({ autoplay: true }),
    seekbackward: (details) => { audio.currentTime = Math.max(0, audio.currentTime - (details.seekOffset || 10)); },
    seekforward: (details) => { audio.currentTime = Math.min(audio.duration || Infinity, audio.currentTime + (details.seekOffset || 10)); },
    seekto: (details) => { if (Number.isFinite(details.seekTime)) audio.currentTime = details.seekTime; }
  };
  for (const [action, handler] of Object.entries(actions)) {
    try { navigator.mediaSession.setActionHandler(action, handler); } catch (error) { /* Unsupported action on this browser. */ }
  }
}

function updatePlaybackUI() {
  const track = tracks.find((item) => item.id === currentTrackId);
  const hasTrack = Boolean(track);
  const playing = !audio.paused && !audio.ended;
  $('#playerDock').hidden = !hasTrack;
  if (hasTrack) {
    $('#dockTitle').textContent = track.title;
    $('#dockArtist').textContent = track.artist || 'Local MP3';
    $('#dockPlay').textContent = playing ? 'Ⅱ' : '▶';
    $('#dockPlay').setAttribute('aria-label', playing ? 'Tạm dừng' : 'Phát');
    const artRecord = track.artworkUrl;
    $('#dockArt').innerHTML = artRecord ? `<img src="${escapeHTML(artRecord)}" alt="">` : '♫';
  }
  const playButton = $('[data-action="toggle-play"]');
  if (playButton) {
    playButton.textContent = playing ? 'Ⅱ' : '▶';
    playButton.setAttribute('aria-label', playing ? 'Tạm dừng' : 'Phát');
  }
  const shuffleButton = $('[data-action="toggle-shuffle"]');
  if (shuffleButton) shuffleButton.classList.toggle('toggled', shuffleEnabled);
  const repeatButton = $('[data-action="toggle-repeat"]');
  if (repeatButton) {
    repeatButton.classList.toggle('toggled', repeatMode !== 'off');
    repeatButton.textContent = repeatMode === 'one' ? '↻¹' : '↻';
    repeatButton.title = repeatMode === 'off' ? 'Không lặp' : repeatMode === 'all' ? 'Lặp playlist' : 'Lặp một bài';
  }
  if ('mediaSession' in navigator) {
    try { navigator.mediaSession.playbackState = playing ? 'playing' : 'paused'; } catch (error) { /* ignored */ }
  }
}

function updateProgress() {
  const duration = Number.isFinite(audio.duration) ? audio.duration : 0;
  const current = Number.isFinite(audio.currentTime) ? audio.currentTime : 0;
  const percent = duration > 0 ? (current / duration) * 100 : 0;
  $('#dockProgress').style.width = `${percent}%`;
  const seek = $('#seekRange');
  if (seek && !seek.matches(':active')) seek.value = duration ? String((current / duration) * 1000) : '0';
  const currentTime = $('#currentTime');
  const totalTime = $('#totalTime');
  if (currentTime) currentTime.textContent = formatTime(current);
  if (totalTime) totalTime.textContent = formatTime(duration);
  if ('mediaSession' in navigator && duration > 0 && Number.isFinite(current)) {
    try {
      navigator.mediaSession.setPositionState({ duration, playbackRate: audio.playbackRate || 1, position: Math.min(current, duration) });
    } catch (error) { /* Browser may not implement position state. */ }
  }
}

let offlineCheckGeneration = 0;
function updateNetworkLabel() {
  const label = $('#networkLabel');
  const generation = ++offlineCheckGeneration;
  const set = (value) => { if (generation === offlineCheckGeneration) label.textContent = value; };
  if (!('serviceWorker' in navigator) || !window.isSecureContext) {
    set('Offline cần HTTPS'); return;
  }
  const controller = navigator.serviceWorker.controller;
  if (!controller) { set('Chưa sẵn sàng offline'); return; }
  set('Đang kiểm tra offline…');
  const channel = new MessageChannel();
  const timeout = setTimeout(() => { channel.port1.close(); set('Chưa xác nhận offline'); }, 8000);
  channel.port1.onmessage = ({data}) => {
    clearTimeout(timeout); channel.port1.close();
    if (data.ready && data.version === 'offline-mp3-shell-v1.4.0') {
      set(navigator.onLine ? 'Offline ready · v1.4' : 'Đang ngoại tuyến · v1.4');
    } else set('Cache chưa sẵn sàng');
  };
  try { controller.postMessage({type: 'CHECK_OFFLINE', repair: navigator.onLine}, [channel.port2]); }
  catch (error) { clearTimeout(timeout); channel.port1.close(); set('Lỗi kiểm tra offline'); }
}
async function initializeOffline() {
  updateNetworkLabel();
  if (!('serviceWorker' in navigator) || !window.isSecureContext) return;
  navigator.serviceWorker.addEventListener('controllerchange', updateNetworkLabel);
  try {
    const registration = await navigator.serviceWorker.register('./sw.js', {updateViaCache: 'none'});
    if (navigator.onLine) registration.update().catch(() => {});
    updateNetworkLabel();
  } catch (error) {
    console.warn('Service worker registration failed:', error);
    if (!navigator.serviceWorker.controller) $('#networkLabel').textContent = 'Lỗi cài offline';
  }
}

function trackArtworkMarkup(track, className = 'track-art') {
  return `<div class="${className}">${track.artworkUrl ? `<img src="${escapeHTML(track.artworkUrl)}" alt="">` : '♫'}</div>`;
}

function ensureArtworkUrls() {
  // Artwork is optional. Artwork blobs are loaded only when a track is selected.
}

function renderEmptyState(title, description, actionLabel = 'Import MP3', action = 'import') {
  return `<div class="empty-state"><div class="empty-icon">♫</div><h3>${escapeHTML(title)}</h3><p>${escapeHTML(description)}</p><button class="button button-primary" type="button" data-action="${action}">＋ ${escapeHTML(actionLabel)}</button></div>`;
}

function renderTrackRows(items, { inPlaylist = false } = {}) {
  if (!items.length) return renderEmptyState('Chưa có bài hát', 'Import file MP3 từ ứng dụng Files hoặc bộ nhớ trên thiết bị.');
  return `<div class="track-list">${items.map((track) => `
    <div class="track-row" data-track-row="${escapeHTML(track.id)}">
      ${trackArtworkMarkup(track)}
      <button class="track-info track-info-button" data-action="select-track" data-id="${escapeHTML(track.id)}" type="button" style="border:0;background:transparent;padding:0;text-align:left;cursor:pointer">
        <strong>${escapeHTML(track.title)}</strong><small>${escapeHTML(track.artist || 'Local MP3')}${track.album ? ` · ${escapeHTML(track.album)}` : ''}</small>
      </button>
      <span class="track-duration">${formatTime(track.duration)}</span>
      ${inPlaylist
        ? `<button class="icon-button" type="button" data-action="remove-from-playlist" data-id="${escapeHTML(track.id)}" aria-label="Xóa khỏi playlist">−</button>`
        : `<div class="track-actions"><button class="icon-button" type="button" data-action="add-track-to-playlist" data-id="${escapeHTML(track.id)}" aria-label="Thêm vào playlist">＋</button><button class="icon-button track-delete" type="button" data-action="delete-track" data-id="${escapeHTML(track.id)}" aria-label="Xóa bài hát" title="Xóa bài hát"><svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6M10 10v6M14 10v6"/></svg></button></div>`}
    </div>`).join('')}</div>`;
}

function renderLibrary() {
  const queue = getCurrentQueue();
  const visible = queue.filter((track) => `${track.title} ${track.artist} ${track.album}`.toLowerCase().includes(searchTerm.toLowerCase()));
  const activePlaylist = playlists.find((playlist) => playlist.id === activePlaylistId);
  const title = activePlaylist ? activePlaylist.name : 'Tất cả bài hát';
  return `
    <div class="view-heading">
      <div><h2>${escapeHTML(title)}</h2><p>${visible.length} bài hát trong thư viện</p></div>
      <div class="heading-actions">${activePlaylist ? '<button class="button button-quiet" data-action="clear-playlist-filter" type="button">Tất cả</button>' : ''}<button class="button button-secondary" data-action="import" type="button">＋ Thêm nhạc</button></div>
    </div>
    <label class="search-wrap"><span>⌕</span><input id="searchInput" class="search-input" type="search" placeholder="Tìm bài hát, nghệ sĩ..." value="${escapeHTML(searchTerm)}" autocomplete="off"></label>
    ${renderTrackRows(visible)}
    <p class="player-hint">Chọn một bài hát để nạp vào trình phát, sau đó nhấn Phát. File MP3 được lưu trên thiết bị bằng IndexedDB.</p>`;
}

function renderPlaylists() {
  if (activePlaylistId) {
    const playlist = playlists.find((item) => item.id === activePlaylistId);
    if (!playlist) { activePlaylistId = null; return renderPlaylists(); }
    const playlistTracks = tracks.filter((track) => (playlist.trackIds || []).includes(track.id));
    return `
      <div class="view-heading">
        <div><h2>${escapeHTML(playlist.name)}</h2><p>${playlistTracks.length} bài hát</p></div>
        <div class="heading-actions"><button class="button button-quiet" data-action="back-playlists" type="button">← Playlist</button></div>
      </div>
      <div class="heading-actions" style="margin-bottom:14px">
        <button class="button button-primary" data-action="add-songs" type="button">＋ Thêm bài hát</button>
        <button class="button button-quiet" data-action="rename-playlist" type="button">Đổi tên</button>
        <button class="button button-quiet" data-action="delete-playlist" type="button">Xóa playlist</button>
        <button class="button button-secondary" data-action="play-playlist" type="button">▶ Phát playlist</button>
      </div>
      ${renderTrackRows(playlistTracks, { inPlaylist: true })}`;
  }
  if (!playlists.length) {
    return `
      <div class="view-heading"><div><h2>Playlist của bạn</h2><p>Sắp xếp nhạc theo tâm trạng hoặc chủ đề.</p></div><button class="button button-primary" data-action="create-playlist" type="button">＋ Tạo playlist</button></div>
      <div class="empty-state"><div class="empty-icon">▤</div><h3>Chưa có playlist</h3><p>Tạo playlist đầu tiên để gom các bài hát yêu thích.</p></div>`;
  }
  return `
    <div class="view-heading"><div><h2>Playlist của bạn</h2><p>Sắp xếp nhạc theo tâm trạng hoặc chủ đề.</p></div><button class="button button-primary" data-action="create-playlist" type="button">＋ Tạo playlist</button></div>
    <div class="playlist-grid">${playlists.map((playlist) => {
      const count = (playlist.trackIds || []).length;
      return `<button class="playlist-card" data-action="open-playlist" data-id="${escapeHTML(playlist.id)}" type="button"><span class="playlist-symbol">▤</span><span><strong>${escapeHTML(playlist.name)}</strong><small>${count} bài hát</small></span></button>`;
    }).join('')}</div>`;
}

function renderPlayer() {
  const track = tracks.find((item) => item.id === currentTrackId);
  if (!track) return renderEmptyState('Chưa chọn bài hát', 'Mở Thư viện, chọn một file MP3 rồi quay lại đây để phát nhạc.');
  const playing = !audio.paused && !audio.ended;
  const art = track.artworkUrl ? `<img src="${escapeHTML(track.artworkUrl)}" alt="Ảnh bìa ${escapeHTML(track.title)}">` : '♫';
  return `
    <div class="player-page">
      <div class="album-art">${art}</div>
      <div class="player-details">
        <p class="eyebrow">NOW PLAYING</p>
        <h2>${escapeHTML(track.title)}</h2>
        <p class="artist">${escapeHTML(track.artist || 'Local MP3')}${track.album ? ` · ${escapeHTML(track.album)}` : ''}</p>
        <div class="seek-row"><input id="seekRange" type="range" min="0" max="1000" step="1" value="0" aria-label="Vị trí phát"><div class="time-row"><span id="currentTime">${formatTime(audio.currentTime)}</span><span id="totalTime">${formatTime(audio.duration || track.duration)}</span></div></div>
        <div class="player-controls">
          <button class="icon-button ${shuffleEnabled ? 'toggled' : ''}" data-action="toggle-shuffle" type="button" aria-label="Phát ngẫu nhiên" title="Shuffle">⤨</button>
          <button class="icon-button" data-action="previous-track" type="button" aria-label="Bài trước">Ⅱ◀</button>
          <button class="play-button" data-action="toggle-play" type="button" aria-label="${playing ? 'Tạm dừng' : 'Phát'}">${playing ? 'Ⅱ' : '▶'}</button>
          <button class="icon-button" data-action="next-track" type="button" aria-label="Bài tiếp">▶Ⅱ</button>
          <button class="icon-button ${repeatMode !== 'off' ? 'toggled' : ''}" data-action="toggle-repeat" type="button" aria-label="Chế độ lặp" title="Lặp">${repeatMode === 'one' ? '↻¹' : '↻'}</button>
        </div>
        <p class="player-hint">Âm thanh sử dụng phần tử HTML audio gốc, không dùng Web Audio API. Điều này phù hợp hơn với phát nhạc nền trên Safari iOS. Tính năng nền vẫn phụ thuộc phiên bản iOS.</p>
      </div>
    </div>`;
}

function render() {
  $$('.tab').forEach((tab) => tab.classList.toggle('active', tab.dataset.view === currentView));
  if (currentView === 'library') viewRoot.innerHTML = renderLibrary();
  else if (currentView === 'playlists') viewRoot.innerHTML = renderPlaylists();
  else viewRoot.innerHTML = renderPlayer();
  updatePlaybackUI();
  updateProgress();
}

function openModal(content) {
  modalRoot.innerHTML = `<div class="modal-backdrop" data-action="close-modal"><section class="modal" role="dialog" aria-modal="true">${content}</section></div>`;
  const input = $('input[type="text"]', modalRoot);
  if (input) setTimeout(() => input.focus(), 30);
}

function closeModal() { modalRoot.innerHTML = ''; }

function openPlaylistNameModal({ mode = 'create', playlist = null } = {}) {
  const isRename = mode === 'rename';
  openModal(`
    <form id="playlistNameForm" data-mode="${mode}" data-id="${playlist?.id || ''}">
      <h3>${isRename ? 'Đổi tên playlist' : 'Tạo playlist mới'}</h3>
      <p>${isRename ? 'Nhập tên mới cho playlist.' : 'Đặt tên để dễ tìm lại bộ sưu tập nhạc.'}</p>
      <input name="playlistName" type="text" maxlength="48" required placeholder="Ví dụ: Nhạc thư giãn" value="${escapeHTML(playlist?.name || '')}">
      <div class="modal-actions"><button class="button button-quiet" type="button" data-action="close-modal">Hủy</button><button class="button button-primary" type="submit">${isRename ? 'Lưu thay đổi' : 'Tạo playlist'}</button></div>
    </form>`);
}

function openAddTracksModal(playlistId, preselectedId = null) {
  const playlist = playlists.find((item) => item.id === playlistId);
  if (!playlist) return;
  if (!tracks.length) { toast('Hãy import MP3 trước.'); return; }
  const existing = new Set(playlist.trackIds || []);
  const selected = new Set(existing);
  if (preselectedId) selected.add(preselectedId);
  openModal(`
    <form id="addTracksForm" data-id="${escapeHTML(playlistId)}">
      <h3>Thêm bài hát</h3><p>Chọn các file MP3 muốn có trong playlist “${escapeHTML(playlist.name)}”.</p>
      <div class="modal-list">${tracks.map((track) => `<label class="modal-track"><input type="checkbox" name="trackIds" value="${escapeHTML(track.id)}" ${selected.has(track.id) ? 'checked' : ''}><span>${escapeHTML(track.title)}</span></label>`).join('')}</div>
      <div class="modal-actions"><button class="button button-quiet" type="button" data-action="close-modal">Hủy</button><button class="button button-primary" type="submit">Lưu playlist</button></div>
    </form>`);
}

function openDeletePlaylistModal(playlist) {
  openModal(`<div><h3>Xóa playlist?</h3><p>Playlist “${escapeHTML(playlist.name)}” sẽ bị xóa. Các file MP3 trong thư viện không bị xóa.</p><div class="modal-actions"><button class="button button-quiet" data-action="close-modal" type="button">Hủy</button><button class="button button-danger" data-action="confirm-delete-playlist" data-id="${escapeHTML(playlist.id)}" type="button">Xóa playlist</button></div></div>`);
}

async function createPlaylist(name) {
  const playlist = { id: makeId(), name, trackIds: [], createdAt: Date.now() };
  await idbRequest('playlists', 'readwrite', (store) => store.add(playlist));
  await refreshData();
  toast('Đã tạo playlist.');
}

async function savePlaylist(playlist) {
  await idbRequest('playlists', 'readwrite', (store) => store.put(playlist));
  await refreshData();
}

async function removeTrackFromPlaylist(trackId) {
  const playlist = playlists.find((item) => item.id === activePlaylistId);
  if (!playlist) return;
  playlist.trackIds = (playlist.trackIds || []).filter((id) => id !== trackId);
  await savePlaylist(playlist);
  toast('Đã xóa bài hát khỏi playlist.');
}

function openDeleteTrackModal(track) {
  openModal(`<div><h3>Xóa bài hát?</h3><p>“${escapeHTML(track.title)}” sẽ bị xóa khỏi thư viện và mọi playlist. File MP3 gốc trong Files không bị xóa.</p><div class="modal-actions"><button class="button button-quiet" data-action="close-modal" type="button">Hủy</button><button class="button button-danger" data-action="confirm-delete-track" data-id="${escapeHTML(track.id)}" type="button">Xóa bài hát</button></div></div>`);
}

async function deleteTrack(trackId) {
  // Update playlists first; if an operation fails the original audio is retained.
  for (const playlist of playlists.filter(p => (p.trackIds || []).includes(trackId))) {
    await idbRequest('playlists', 'readwrite', (store) => store.put({...playlist, trackIds: playlist.trackIds.filter(id => id !== trackId)}));
  }
  await idbRequest('tracks', 'readwrite', (store) => store.delete(trackId));
  if (currentTrackId === trackId) {
    audio.pause();
    currentTrackId = null;
    currentObjectUrl = null;
    audio.removeAttribute('src');
    audio.load();
    if ('mediaSession' in navigator) {
      try { navigator.mediaSession.metadata = null; navigator.mediaSession.playbackState = 'none'; navigator.mediaSession.setPositionState(); } catch (_) {}
    }
  }
  queuedNextId = null;
  preparedNext = null;
  for (const id of [trackId, `art-${trackId}`]) {
    if (objectUrls.has(id)) { URL.revokeObjectURL(objectUrls.get(id)); objectUrls.delete(id); }
  }
  await refreshData();
  await prepareNextTrack();
}

async function readID3(file) {
  const fallback = { title: file.name.replace(/\.mp3$/i, ''), artist: '', album: '', artwork: null };
  try {
    const buffer = await file.slice(0, Math.min(file.size, 4 * 1024 * 1024)).arrayBuffer();
    const bytes = new Uint8Array(buffer);
    if (bytes.length < 10 || String.fromCharCode(...bytes.slice(0, 3)) !== 'ID3') return fallback;
    const version = bytes[3];
    const tagSize = ((bytes[6] & 0x7f) << 21) | ((bytes[7] & 0x7f) << 14) | ((bytes[8] & 0x7f) << 7) | (bytes[9] & 0x7f);
    const end = Math.min(bytes.length, 10 + tagSize);
    let offset = 10;
    const decodeText = (data) => {
      if (!data.length) return '';
      const encoding = data[0];
      const payload = data.slice(1);
      try {
        if (encoding === 1) return new TextDecoder('utf-16').decode(payload).replace(/\0/g, '').trim();
        if (encoding === 2) return new TextDecoder('utf-16be').decode(payload).replace(/\0/g, '').trim();
        if (encoding === 3) return new TextDecoder('utf-8').decode(payload).replace(/\0/g, '').trim();
        return new TextDecoder('windows-1252').decode(payload).replace(/\0/g, '').trim();
      } catch { return ''; }
    };
    while (offset + 10 <= end) {
      const frameId = String.fromCharCode(...bytes.slice(offset, offset + 4));
      if (!/^[A-Z0-9]{4}$/.test(frameId)) break;
      let frameSize;
      if (version === 4) frameSize = ((bytes[offset + 4] & 0x7f) << 21) | ((bytes[offset + 5] & 0x7f) << 14) | ((bytes[offset + 6] & 0x7f) << 7) | (bytes[offset + 7] & 0x7f);
      else frameSize = (bytes[offset + 4] << 24) | (bytes[offset + 5] << 16) | (bytes[offset + 6] << 8) | bytes[offset + 7];
      if (!frameSize || frameSize < 0 || offset + 10 + frameSize > end) break;
      const data = bytes.slice(offset + 10, offset + 10 + frameSize);
      if (frameId === 'TIT2') fallback.title = decodeText(data) || fallback.title;
      if (frameId === 'TPE1') fallback.artist = decodeText(data);
      if (frameId === 'TALB') fallback.album = decodeText(data);
      if (frameId === 'APIC' && data.length > 10) {
        const encoding = data[0];
        let cursor = 1;
        while (cursor < data.length && data[cursor] !== 0) cursor++;
        const mime = new TextDecoder().decode(data.slice(1, cursor)) || 'image/jpeg';
        cursor += 2; // MIME terminator + picture type
        if (encoding === 1 || encoding === 2) {
          while (cursor + 1 < data.length && !(data[cursor] === 0 && data[cursor + 1] === 0)) cursor += 2;
          cursor += 2;
        } else {
          while (cursor < data.length && data[cursor] !== 0) cursor++;
          cursor++;
        }
        if (cursor < data.length) fallback.artwork = new Blob([data.slice(cursor)], { type: mime });
      }
      offset += 10 + frameSize;
    }
  } catch (error) {
    console.debug('Could not read MP3 tags:', error);
  }
  return fallback;
}

function readDuration(file) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const probe = new Audio();
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      probe.removeAttribute('src');
      probe.load();
      URL.revokeObjectURL(url);
      resolve(Number.isFinite(value) ? value : 0);
    };
    probe.preload = 'metadata';
    probe.onloadedmetadata = () => finish(probe.duration);
    probe.onerror = () => finish(0);
    setTimeout(() => finish(0), 7000);
    probe.src = url;
  });
}

// Compare the actual file bytes in bounded chunks, not filenames.
async function sameFileContent(first, second) {
  if (first.size !== second.size) return false;
  const chunkSize = 256 * 1024;
  for (let offset = 0; offset < first.size; offset += chunkSize) {
    const end = Math.min(offset + chunkSize, first.size);
    const [a, b] = await Promise.all([
      first.slice(offset, end).arrayBuffer(), second.slice(offset, end).arrayBuffer()
    ]);
    const aa = new Uint8Array(a), bb = new Uint8Array(b);
    for (let i = 0; i < aa.length; i++) if (aa[i] !== bb[i]) return false;
  }
  return true;
}

async function importFiles(fileList) {
  const files = [...fileList];
  if (!files.length) return;
  let imported = 0;
  let skipped = 0;
  let duplicates = 0;
  toast('Đang kiểm tra và nhập file MP3...');
  const bySize = new Map();
  for (const track of await getAllTrackMetadata()) {
    if (!bySize.has(track.size)) bySize.set(track.size, []);
    bySize.get(track.size).push(track.id);
  }
  for (const file of files) {
    const isMp3 = AUDIO_EXTENSIONS.some((extension) => file.name.toLowerCase().endsWith(extension)) || file.type === 'audio/mpeg';
    if (!isMp3) { skipped++; continue; }
    try {
      const candidates = bySize.get(file.size) || [];
      let duplicate = false;
      for (const id of candidates) {
        const existing = await getTrack(id);
        if (existing?.blob && await sameFileContent(file, existing.blob)) {
          duplicate = true;
          break;
        }
      }
      if (duplicate) { duplicates++; continue; }
      const tags = await readID3(file);
      const duration = await readDuration(file);
      const track = {
        id: makeId(), title: tags.title || file.name.replace(/\.mp3$/i, ''),
        artist: tags.artist || '', album: tags.album || '', duration,
        blob: file.slice(0, file.size, 'audio/mpeg'), artwork: tags.artwork,
        size: file.size, addedAt: Date.now() + imported
      };
      await idbRequest('tracks', 'readwrite', (store) => store.add(track));
      candidates.push(track.id);
      bySize.set(file.size, candidates);
      imported++;
    } catch (error) {
      console.error('Import failed:', file.name, error);
      skipped++;
    }
  }
  await refreshData();
  toast(`Đã nhập ${imported} bài hát · bỏ qua ${duplicates} file trùng${skipped ? ` · ${skipped} file lỗi/không hỗ trợ` : ''}.`);
}

// Serialize successive selections; use a cross-tab lock when available.
let importQueue = Promise.resolve();
function enqueueImport(files) {
  const selected = [...files];
  if (!selected.length) return importQueue;
  const run = () => importFiles(selected);
  const guardedRun = () => navigator.locks?.request
    ? navigator.locks.request('offline-mp3-import', run) : run();
  importQueue = importQueue.then(guardedRun).catch((error) => {
    console.error('Import batch failed:', error);
    toast('Không thể hoàn tất import: ' + (error.message || error));
  });
  return importQueue;
}

function handleViewClick(event) {
  const button = event.target.closest('[data-action]');
  if (!button) return;
  const { action, id } = button.dataset;
  if (action === 'import') fileInput.click();
  else if (action === 'select-track') selectTrack(id);
  else if (action === 'add-track-to-playlist') {
    if (!playlists.length) { openPlaylistNameModal(); toast('Tạo playlist trước khi thêm bài hát.'); }
    else openAddTracksModal(playlists[0].id, id);
  }
  else if (action === 'clear-playlist-filter') { activePlaylistId = null; render(); }
  else if (action === 'create-playlist') openPlaylistNameModal();
  else if (action === 'open-playlist') { activePlaylistId = id; render(); }
  else if (action === 'back-playlists') { activePlaylistId = null; render(); }
  else if (action === 'add-songs') openAddTracksModal(activePlaylistId);
  else if (action === 'rename-playlist') openPlaylistNameModal({ mode: 'rename', playlist: playlists.find((item) => item.id === activePlaylistId) });
  else if (action === 'delete-playlist') { const playlist = playlists.find((item) => item.id === activePlaylistId); if (playlist) openDeletePlaylistModal(playlist); }
  else if (action === 'confirm-delete-playlist') {
    const playlist = playlists.find((item) => item.id === id);
    if (playlist) idbRequest('playlists', 'readwrite', (store) => store.delete(id)).then(() => { activePlaylistId = null; closeModal(); refreshData(); toast('Đã xóa playlist.'); });
  }
  else if (action === 'delete-track') { const track = tracks.find(item => item.id === id); if (track) openDeleteTrackModal(track); }
  else if (action === 'remove-from-playlist') removeTrackFromPlaylist(id);
  else if (action === 'play-playlist') {
    const first = getCurrentQueue()[0];
    if (first) selectTrack(first.id); else toast('Playlist chưa có bài hát.');
  }
  else if (action === 'toggle-play') togglePlayback();
  else if (action === 'next-track') nextTrack({ autoplay: true });
  else if (action === 'previous-track') previousTrack({ autoplay: true });
  else if (action === 'toggle-shuffle') { shuffleEnabled = !shuffleEnabled; queuedNextId = null; preparedNext = null; updatePlaybackUI(); prepareNextTrack(); }
  else if (action === 'toggle-repeat') { repeatMode = repeatMode === 'off' ? 'all' : repeatMode === 'all' ? 'one' : 'off'; audio.loop = repeatMode === 'one'; queuedNextId = null; preparedNext = null; updatePlaybackUI(); prepareNextTrack(); }
}

viewRoot.addEventListener('click', handleViewClick);
modalRoot.addEventListener('click', async (event) => {
  const button = event.target.closest('[data-action]');
  if (!button) return;
  if (button.dataset.action === 'close-modal' && (event.target === button || button.classList.contains('button'))) closeModal();
  if (button.dataset.action === 'confirm-delete-playlist') handleViewClick(event);
  if (button.dataset.action === 'confirm-delete-track') {
    if (button.disabled) return;
    button.disabled = true;
    try { await deleteTrack(button.dataset.id); closeModal(); toast('Đã xóa bài hát khỏi thư viện.'); }
    catch (error) { button.disabled = false; toast('Không thể xóa bài hát: ' + error.message); }
  }
});
modalRoot.addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.target;
  if (form.id === 'playlistNameForm') {
    const name = new FormData(form).get('playlistName')?.toString().trim();
    if (!name) return;
    if (form.dataset.mode === 'rename') {
      const playlist = playlists.find((item) => item.id === form.dataset.id);
      if (playlist) { playlist.name = name; await savePlaylist(playlist); toast('Đã đổi tên playlist.'); }
    } else await createPlaylist(name);
    closeModal();
  }
  if (form.id === 'addTracksForm') {
    const playlist = playlists.find((item) => item.id === form.dataset.id);
    if (!playlist) return;
    playlist.trackIds = $$('input[name="trackIds"]:checked', form).map((input) => input.value);
    await savePlaylist(playlist);
    closeModal();
    toast('Đã cập nhật playlist.');
  }
});

$$('.tab').forEach((tab) => tab.addEventListener('click', () => {
  currentView = tab.dataset.view;
  render();
}));

$('#importButton').addEventListener('click', () => fileInput.click());
fileInput.addEventListener('change', () => {
  const files = [...fileInput.files];
  fileInput.value = '';
  enqueueImport(files);
});
$('#dockPlay').addEventListener('click', togglePlayback);
$('#dockPrev').addEventListener('click', () => previousTrack({ autoplay: true }));
$('#dockNext').addEventListener('click', () => nextTrack({ autoplay: true }));
$('#dockTrack').addEventListener('click', () => { currentView = 'player'; render(); });
$('#dockArt').addEventListener('click', () => { currentView = 'player'; render(); });

viewRoot.addEventListener('input', (event) => {
  if (event.target.id === 'searchInput') {
    const position = event.target.selectionStart;
    searchTerm = event.target.value;
    const scrollTop = window.scrollY;
    render();
    const replacement = $('#searchInput');
    replacement?.focus();
    replacement?.setSelectionRange(position, position);
    window.scrollTo(0, scrollTop);
  }
  if (event.target.id === 'seekRange' && Number.isFinite(audio.duration)) {
    audio.currentTime = (Number(event.target.value) / 1000) * audio.duration;
    updateProgress();
  }
});

// Keep the playback engine as a plain HTMLAudioElement. Do not create AudioContext.
audio.addEventListener('play', () => { updatePlaybackUI(); });
audio.addEventListener('pause', () => { updatePlaybackUI(); });
audio.addEventListener('timeupdate', updateProgress);
audio.addEventListener('durationchange', updateProgress);
audio.addEventListener('loadedmetadata', updateProgress);
audio.addEventListener('ended', () => {
  if (repeatMode === 'one') return;
  if (preparedNext && preparedNext.id === findNextTrackId()) activatePreparedNext(true);
  else nextTrack({ autoplay: true, automatic: true });
});
audio.addEventListener('error', () => {
  if (currentTrackId) toast('Không phát được file này. File có thể bị lỗi hoặc không phải MP3 hợp lệ.');
});

window.addEventListener('online', updateNetworkLabel);
window.addEventListener('offline', updateNetworkLabel);
window.addEventListener('pagehide', () => {
  // Do not pause audio here: iOS may fire page lifecycle events during background playback.
});

async function initialize() {
  try {
    db = await openDatabase();
    await refreshData();
    setupMediaSession();
    setAudioPlaybackMode();
    updateNetworkLabel();
    if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});

  } catch (error) {
    console.error(error);
    viewRoot.innerHTML = renderEmptyState('Không khởi tạo được thư viện', 'Trình duyệt không hỗ trợ IndexedDB hoặc dữ liệu đang bị chặn. Hãy mở bằng Safari hoặc Chrome phiên bản mới.');
  }
}

initializeOffline();
initialize();
