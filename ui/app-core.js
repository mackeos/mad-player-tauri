/* MadPlayer Tauri — core: bridge, state, stores, library, playlists,
   favorites, recents, settings, navigation, drag&drop. */
'use strict';

const T = window.__TAURI__ || null;
const invoke = T ? T.core.invoke : async (cmd, args) => {
  console.warn('no tauri bridge; cmd', cmd, args);
  return {};
};
const listen = T ? T.event.listen : () => {};

/* ---------- global state ---------- */
const S = {
  tracks: [],              // TrackMeta[] from the scanner
  folders: new Set(),
  activeFolder: null,
  search: '',
  view: 'library',
  settings: { scanPaths: [], theme: 'dark', accent: '#fa3e90', volume: 100, speed: '1' },
  playlists: [],           // {name, items: [{path, title, kind}]}
  favorites: {},           // path -> true
  watchLater: {},          // path -> {pos, ts}
  stats: { plays: {}, seconds: 0 },
  recents: [],             // paths, newest first
  queue: [],               // {path, title, kind}
  qIndex: -1,
  shuffle: false,
  loop: 'off',             // off | all | one
};
window.S = S;

const byPath = (p) => S.tracks.find((t) => t.path === p);
const kindOf = (p) => {
  const t = byPath(p);
  if (t) return t.kind;
  const e = p.split('.').pop().toLowerCase();
  return ['mp4', 'mkv', 'webm', 'avi', 'mov', 'flv', 'wmv', 'm4v', 'ts', 'ogv', 'mpg', 'mpeg'].includes(e) ? 'video' : 'audio';
};

/* ---------- toasts ---------- */
function toast(msg, ms = 2600) {
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = msg;
  document.getElementById('toasts').appendChild(el);
  setTimeout(() => el.remove(), ms);
}

/* ---------- persistence ---------- */
async function loadStores() {
  const [settings, playlists, state] = await Promise.all([
    invoke('load_json', { name: 'settings' }),
    invoke('load_json', { name: 'playlists' }),
    invoke('load_json', { name: 'state' }),
  ]);
  S.settings = Object.assign({ scanPaths: [], theme: 'dark', accent: '#fa3e90', volume: 100, speed: '1' }, settings);
  S.playlists = Array.isArray(playlists.items) ? playlists.items : [];
  S.favorites = state.favorites || {};
  S.watchLater = state.watchLater || {};
  S.stats = Object.assign({ plays: {}, seconds: 0 }, state.stats);
  S.recents = Array.isArray(state.recents) ? state.recents : [];
}

const saveSettings = () => invoke('save_json', { name: 'settings', data: S.settings });
const savePlaylists = () => invoke('save_json', { name: 'playlists', data: { items: S.playlists } });
const saveState = () => invoke('save_json', {
  name: 'state',
  data: { favorites: S.favorites, watchLater: S.watchLater, stats: S.stats, recents: S.recents.slice(0, 80) },
});

/* ---------- theme ---------- */
function applyTheme() {
  document.body.classList.toggle('light', S.settings.theme === 'light');
  document.documentElement.style.setProperty('--accent', S.settings.accent);
}

/* ---------- library ---------- */
async function rescan(silent = false) {
  if (!S.settings.scanPaths.length) { S.tracks = []; renderLibrary(); return; }
  S.tracks = await invoke('scan_library', { paths: S.settings.scanPaths });
  S.folders = new Set(S.tracks.map((t) => t.folder));
  renderLibrary();
  renderSideStats();
  if (!silent) toast(`Library: ${S.tracks.length} files in ${S.folders.size} folders`);
}

function filteredTracks() {
  const q = S.search.toLowerCase();
  return S.tracks.filter((t) =>
    (!S.activeFolder || t.folder === S.activeFolder) &&
    (!q || t.title.toLowerCase().includes(q) || t.folder.toLowerCase().includes(q)));
}

function renderLibrary() {
  const grid = document.getElementById('library-grid');
  const list = filteredTracks();
  document.getElementById('library-empty').classList.toggle('hidden', list.length > 0);
  grid.innerHTML = '';
  const frag = document.createDocumentFragment();
  for (const t of list) {
    frag.appendChild(makeCard(t, () => Player.playTrack(t.path, true)));
  }
  grid.appendChild(frag);
  renderChips();
}

function makeCard(t, onPlay) {
  const card = document.createElement('div');
  card.className = 'card' + (t.kind === 'video' ? ' video' : '') + (Player.currentPath === t.path ? ' playing' : '');
  card.dataset.path = t.path;
  const art = document.createElement('div');
  art.className = 'card-art';
  art.textContent = t.kind === 'video' ? '🎬' : '🎵';
  const title = document.createElement('div');
  title.className = 'card-title';
  title.textContent = t.title;
  const sub = document.createElement('div');
  sub.className = 'card-sub';
  const fol = document.createElement('span');
  fol.textContent = t.folder;
  const fav = document.createElement('button');
  fav.className = 'card-fav' + (S.favorites[t.path] ? ' on' : '');
  fav.textContent = S.favorites[t.path] ? '★' : '☆';
  fav.title = 'Favorite';
  fav.onclick = (e) => { e.stopPropagation(); toggleFav(t.path); };
  sub.append(fol, fav);
  card.append(art, title, sub);
  card.ondblclick = onPlay;
  card.onclick = onPlay;
  return card;
}

function renderChips() {
  const box = document.getElementById('folder-chips');
  box.innerHTML = '';
  const mk = (label, val) => {
    const c = document.createElement('button');
    c.className = 'chip' + (S.activeFolder === val ? ' active' : '');
    c.textContent = label;
    c.onclick = () => { S.activeFolder = S.activeFolder === val ? null : val; renderLibrary(); };
    return c;
  };
  box.appendChild(mk(`All (${S.tracks.length})`, null));
  const folders = [...S.folders].sort().slice(0, 40);
  for (const f of folders) {
    const n = S.tracks.filter((t) => t.folder === f).length;
    box.appendChild(mk(`${f} (${n})`, f));
  }
}

function renderSideStats() {
  const plays = Object.values(S.stats.plays).reduce((a, b) => a + b, 0);
  const mins = Math.round(S.stats.seconds / 60);
  document.getElementById('side-stats').innerHTML =
    `${S.tracks.length} files · ${S.playlists.length} playlists<br>${plays} plays · ${mins} min listened`;
}

/* ---------- favorites / recents / watch-later ---------- */
function toggleFav(path) {
  if (S.favorites[path]) delete S.favorites[path];
  else S.favorites[path] = true;
  saveState();
  renderLibrary(); renderFavorites();
  Player.syncFav();
}

function renderFavorites() {
  const grid = document.getElementById('fav-grid');
  const paths = Object.keys(S.favorites).filter(byPath);
  document.getElementById('fav-empty').classList.toggle('hidden', paths.length > 0);
  grid.innerHTML = '';
  const frag = document.createDocumentFragment();
  for (const p of paths) {
    const t = byPath(p);
    if (t) frag.appendChild(makeCard(t, () => Player.playTrack(p, true)));
  }
  grid.appendChild(frag);
}

function renderRecents() {
  const grid = document.getElementById('recents-grid');
  document.getElementById('recents-empty').classList.toggle('hidden', S.recents.length === 0);
  grid.innerHTML = '';
  const frag = document.createDocumentFragment();
  for (const p of S.recents) {
    const t = byPath(p);
    if (t) frag.appendChild(makeCard(t, () => Player.playTrack(p, true)));
  }
  grid.appendChild(frag);
}

/* ---------- playlists ---------- */
function renderPlaylists() {
  const box = document.getElementById('playlist-list');
  box.innerHTML = '';
  for (const pl of S.playlists) {
    const item = document.createElement('div');
    item.className = 'plist-item';
    const head = document.createElement('div');
    head.className = 'plist-head';
    const name = document.createElement('div');
    name.className = 'plist-name';
    name.textContent = `${pl.name}  ·  ${pl.items.length} items`;
    const playAll = document.createElement('button');
    playAll.className = 'btn small primary';
    playAll.textContent = 'Play';
    playAll.onclick = () => { Player.setQueue(pl.items.map((i) => i.path), 0); Player.playIndex(0); };
    const exportBtn = document.createElement('button');
    exportBtn.className = 'btn small';
    exportBtn.textContent = 'Export M3U';
    exportBtn.onclick = async () => {
      const out = pl.name.replace(/[^\w-]+/g, '_') + '.m3u';
      await invoke('m3u_export', { m3uPath: `/tmp/${out}`, items: pl.items.map((i) => i.path) });
      toast(`Exported to /tmp/${out}`);
    };
    const del = document.createElement('button');
    del.className = 'btn small danger';
    del.textContent = 'Delete';
    del.onclick = () => { S.playlists = S.playlists.filter((x) => x !== pl); savePlaylists(); renderPlaylists(); };
    head.append(name, playAll, exportBtn, del);
    const list = document.createElement('div');
    list.className = 'plist-items';
    for (const [i, it] of pl.items.entries()) {
      const a = document.createElement('a');
      a.className = 'pl-track';
      a.textContent = `${i + 1}. ${it.title}`;
      a.onclick = () => { Player.setQueue(pl.items.map((x) => x.path), i); Player.playIndex(i); };
      list.appendChild(a);
    }
    item.append(head, list);
    box.appendChild(item);
  }
  renderSideStats();
}

function newPlaylist(name, paths) {
  S.playlists.push({ name, items: paths.map((p) => ({ path: p, title: (byPath(p) || {}).title || p.split('/').pop(), kind: kindOf(p) })) });
  savePlaylists();
  renderPlaylists();
}

/* ---------- navigation ---------- */
function showView(v) {
  S.view = v;
  document.querySelectorAll('.view').forEach((el) => el.classList.add('hidden'));
  document.getElementById(`view-${v}`).classList.remove('hidden');
  document.querySelectorAll('.nav-item').forEach((b) => b.classList.toggle('active', b.dataset.view === v));
  if (v === 'favorites') renderFavorites();
  if (v === 'recents') renderRecents();
  if (v === 'playlists') renderPlaylists();
}

/* ---------- settings ---------- */
function renderSettings() {
  const box = document.getElementById('scan-paths');
  box.innerHTML = '';
  for (const p of S.settings.scanPaths) {
    const row = document.createElement('div');
    row.className = 'path-row';
    const span = document.createElement('span');
    span.textContent = p;
    const del = document.createElement('button');
    del.textContent = '✕';
    del.onclick = async () => {
      S.settings.scanPaths = S.settings.scanPaths.filter((x) => x !== p);
      await saveSettings(); renderSettings(); rescan(true);
    };
    row.append(span, del);
    box.appendChild(row);
  }
  document.getElementById('set-theme').value = S.settings.theme;
  document.getElementById('set-accent').value = S.settings.accent;
  document.getElementById('set-volume').value = S.settings.volume;
  document.getElementById('set-speed').value = S.settings.speed;
}

async function initSettings() {
  let info = {};
  try { info = await invoke('get_app_info'); } catch (e) { /* bridge off */ }
  document.getElementById('data-dir').textContent = 'Data dir: ' + (info.config_dir || 'n/a');
  document.getElementById('scan-path-add').onclick = async () => {
    const input = document.getElementById('scan-path-input');
    const p = input.value.trim();
    if (!p) return;
    if (!S.settings.scanPaths.includes(p)) {
      S.settings.scanPaths.push(p);
      await saveSettings();
      renderSettings();
      rescan();
    }
    input.value = '';
  };
  document.getElementById('set-theme').onchange = (e) => { S.settings.theme = e.target.value; applyTheme(); saveSettings(); };
  document.getElementById('set-accent').onchange = (e) => { S.settings.accent = e.target.value; applyTheme(); saveSettings(); };
  document.getElementById('set-volume').oninput = (e) => { S.settings.volume = +e.target.value; };
  document.getElementById('set-volume').onchange = () => saveSettings();
  document.getElementById('set-speed').onchange = (e) => { S.settings.speed = e.target.value; saveSettings(); };
  document.getElementById('stats-reset').onclick = async () => { S.stats = { plays: {}, seconds: 0 }; await saveState(); renderSideStats(); toast('Statistics reset'); };
  document.getElementById('watchlater-clear').onclick = async () => { S.watchLater = {}; await saveState(); toast('Resume positions cleared'); };
}

/* ---------- drag & drop (native tauri event) ---------- */
async function initDragDrop() {
  await listen('tauri://drag-drop', (ev) => {
    const paths = (ev.payload && ev.payload.paths) || [];
    if (!paths.length) return;
    const media = paths.filter((p) => /\.(mp3|flac|ogg|oga|opus|m4a|wav|wma|aac|aiff|mp4|mkv|webm|avi|mov|flv|wmv|ts|ogv)$/i.test(p));
    if (!media.length) { toast('No playable media in the drop'); return; }
    const items = media.map((p) => ({ path: p, title: p.split('/').pop().replace(/\.[^.]+$/, ''), kind: kindOf(p) }));
    S.queue.push(...items);
    Player.renderQueue();
    Player.playIndex(S.queue.length - items.length);
    toast(`Queued ${items.length} dropped file${items.length > 1 ? 's' : ''}`);
  });
}

/* ---------- boot ---------- */
async function boot() {
  await loadStores();
  applyTheme();
  await initSettings();
  renderSettings();
  renderPlaylists();
  Player.init();
  await rescan(true);
  await initDragDrop();
  Player.applyDefaults();
  renderSideStats();

  document.querySelectorAll('.nav-item').forEach((b) => b.onclick = () => showView(b.dataset.view));
  document.getElementById('search').addEventListener('input', (e) => { S.search = e.target.value; renderLibrary(); });
  document.getElementById('rescan').onclick = () => rescan();
  document.getElementById('pl-new').onclick = () => {
    const name = prompt('Playlist name:');
    if (name) newPlaylist(name, []);
  };
  document.getElementById('pl-import').onclick = async () => {
    // WebKitGTK file inputs don't expose absolute paths — ask for the M3U
    // location directly (it can live anywhere the asset scope covers).
    const path = prompt('Import M3U — full path (e.g. /home/user/music/list.m3u):');
    if (!path) return;
    try {
      const items = await invoke('m3u_import', { m3uPath: path });
      newPlaylist(path.split('/').pop().replace(/\.m3u8?$/i, ''), items);
      toast(`Imported ${items.length} tracks`);
      showView('playlists');
    } catch (err) { toast('M3U import failed: ' + err); }
  };
  document.getElementById('recents-clear').onclick = () => { S.recents = []; saveState(); renderRecents(); };
}

document.addEventListener('DOMContentLoaded', boot);
