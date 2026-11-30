/* MadPlayer Tauri — player engine: playback, queue, visualizer, EQ,
   shortcuts, resume, stats, video stage, help. */
'use strict';

const Player = {
  currentPath: null,
  audioEl: null,
  videoEl: null,
  el: null,               // active media element
  audioCtx: null,
  analyser: null,
  eqNodes: null,
  vizRAF: 0,
  saveTimer: 0,
  window_: null,
};
window.Player = Player;

/* ---------- queue ---------- */
Player.setQueue = function (paths, index) {
  S.queue = paths.map((p) => ({ path: p, title: (byPath(p) || {}).title || p.split('/').pop(), kind: kindOf(p) }));
  S.qIndex = typeof index === 'number' ? index : 0;
  this.renderQueue();
};

Player.renderQueue = function () {
  const list = document.getElementById('queue-list');
  document.getElementById('queue-count').textContent = S.queue.length ? `(${S.queue.length})` : '';
  list.innerHTML = '';
  S.queue.forEach((item, i) => {
    const li = document.createElement('li');
    li.draggable = true;
    if (i === S.qIndex) li.classList.add('playing');
    const num = document.createElement('span');
    num.className = 'q-num';
    num.textContent = String(i + 1);
    const name = document.createElement('span');
    name.className = 'q-name';
    name.textContent = item.title;
    name.onclick = () => this.playIndex(i);
    const del = document.createElement('button');
    del.className = 'q-del';
    del.textContent = '✕';
    del.onclick = () => { S.queue.splice(i, 1); if (S.qIndex >= i) S.qIndex--; this.renderQueue(); };
    li.append(num, name, del);
    li.ondragstart = () => { this._dragI = i; };
    li.ondragover = (e) => { e.preventDefault(); li.classList.add('drag-over'); };
    li.ondragleave = () => li.classList.remove('drag-over');
    li.ondrop = (e) => {
      e.preventDefault();
      if (this._dragI === undefined) return;
      const [moved] = S.queue.splice(this._dragI, 1);
      S.queue.splice(i, 0, moved);
      if (S.qIndex === this._dragI) S.qIndex = i;
      this.renderQueue();
    };
    list.appendChild(li);
  });
};

Player.playIndex = async function (i) {
  if (!S.queue.length) return;
  if (i < 0 || i >= S.queue.length) {
    if (S.loop === 'all') i = (i + S.queue.length) % S.queue.length;
    else { this.stop(); return; }
  }
  S.qIndex = i;
  await this.playTrack(S.queue[i].path, false);
  this.renderQueue();
};

Player.next = function () {
  if (S.shuffle) {
    const r = Math.floor(Math.random() * S.queue.length);
    this.playIndex(r === S.qIndex ? (r + 1) % S.queue.length : r);
  } else this.playIndex(S.qIndex + 1);
};
Player.prev = function () { this.playIndex(S.qIndex - 1); };
Player.stop = function () {
  if (this.el) this.el.pause();
  this.currentPath = null;
  document.getElementById('video-stage').classList.add('hidden');
  document.getElementById('pb-title').textContent = 'Nothing playing';
};

/* ---------- playback ---------- */
Player.playTrack = async function (path, replaceQueue) {
  const kind = kindOf(path);
  const t = byPath(path);
  // choose element
  this.audioEl = this.audioEl || document.getElementById('audio');
  this.videoEl = this.videoEl || document.getElementById('video');
  const videoStage = document.getElementById('video-stage');
  const src = T ? T.core.convertFileSrc(path) : path;

  this.el = kind === 'video' ? this.videoEl : this.audioEl;
  const other = kind === 'video' ? this.audioEl : this.videoEl;
  try { other.pause(); } catch (e) {}
  if (kind === 'video') videoStage.classList.remove('hidden');
  else videoStage.classList.add('hidden');

  if (this.currentPath && this.el !== this._lastEl) this.savePosition(true);
  this._lastEl = this.el;

  this.el.src = src;
  this.el.playbackRate = parseFloat(document.getElementById('pb-speed').value) || 1;
  this.el.volume = (document.getElementById('pb-vol').value / 100);
  this.el.play().catch((e) => toast('Playback failed: ' + e.message));

  this.currentPath = path;
  document.getElementById('pb-title').textContent = t ? t.title : path.split('/').pop();
  document.getElementById('pb-folder').textContent = t ? t.folder : '';
  document.getElementById('pb-art').classList.toggle('video', kind === 'video');
  this.syncFav();
  this.setupAudioGraph(kind === 'audio');

  // recents + play count
  S.recents = [path, ...S.recents.filter((p) => p !== path)].slice(0, 80);
  S.stats.plays[path] = (S.stats.plays[path] || 0) + 1;
  saveState();
  renderLibrary(); renderRecents();

  // resume position (video + audio)
  const wl = S.watchLater[path];
  if (wl && wl.pos > 15) {
    this.el.addEventListener('loadedmetadata', () => {
      if (this.currentPath === path && this.el.duration > wl.pos + 10) {
        this.el.currentTime = wl.pos;
        toast(`Resumed at ${fmt(wl.pos)}`);
      }
    }, { once: true });
  }

  // external subtitles for videos (sibling .srt → Rust converts to VTT)
  if (kind === 'video' && T) {
    const srt = path.replace(/\.[^.]+$/, '') + '.srt';
    try {
      const vtt = await invoke('srt_to_vtt', { srtPath: srt });
      const url = URL.createObjectURL(new Blob([vtt], { type: 'text/vtt' }));
      this.el.querySelectorAll('track').forEach((x) => x.remove());
      const tr = document.createElement('track');
      tr.kind = 'subtitles'; tr.label = 'Subtitles'; tr.src = url; tr.default = true;
      this.el.appendChild(tr);
    } catch (e) { /* no .srt beside the video — fine */ }
  }

  if (replaceQueue) {
    // play a single clicked track: queue = library filtered order, starting here
    const list = filteredTracks();
    const paths = list.map((x) => x.path);
    const idx = paths.indexOf(path);
    this.setQueue(paths, idx >= 0 ? idx : 0);
  }
};

Player.savePosition = function (isSwitch) {
  if (!this.currentPath || !this.el) return;
  const pos = this.el.currentTime || 0;
  const dur = this.el.duration || 0;
  if (dur && pos > 5 && dur - pos > 10) {
    S.watchLater[this.currentPath] = { pos, ts: Date.now() };
  } else {
    delete S.watchLater[this.currentPath];
  }
  if (isSwitch) saveState();
};

Player.applyDefaults = function () {
  document.getElementById('pb-vol').value = S.settings.volume;
  document.getElementById('pb-speed').value = S.settings.speed;
};

Player.syncFav = function () {
  const on = this.currentPath && S.favorites[this.currentPath];
  const b = document.getElementById('pb-fav');
  b.textContent = on ? '★' : '☆';
  b.classList.toggle('on', !!on);
};

/* ---------- WebAudio graph (audio only): EQ + visualizer ---------- */
Player.setupAudioGraph = function (forAudio) {
  if (!forAudio || !window.AudioContext) return;
  try {
    if (!this.audioCtx) {
      this.audioCtx = new AudioContext();
      const src = this.audioCtx.createMediaElementSource(this.audioEl);
      const mk = (type, freq) => {
        const n = this.audioCtx.createBiquadFilter();
        n.type = type; n.frequency.value = freq;
        return n;
      };
      this.eqNodes = { low: mk('lowshelf', 180), mid: mk('peaking', 1400), high: mk('highshelf', 5000) };
      this.analyser = this.audioCtx.createAnalyser();
      this.analyser.fftSize = 128;
      src.connect(this.eqNodes.low);
      this.eqNodes.low.connect(this.eqNodes.mid);
      this.eqNodes.mid.connect(this.eqNodes.high);
      this.eqNodes.high.connect(this.analyser);
      this.analyser.connect(this.audioCtx.destination);
    }
    if (this.audioCtx.state === 'suspended') this.audioCtx.resume();
    this.startViz();
  } catch (e) { console.warn('audio graph', e); }
};

Player.startViz = function () {
  cancelAnimationFrame(this.vizRAF);
  const cv = document.getElementById('viz');
  const ctx = cv.getContext('2d');
  const data = new Uint8Array(this.analyser ? this.analyser.frequencyBinCount : 32);
  const draw = () => {
    if (this.analyser) this.analyser.getByteFrequencyData(data);
    ctx.clearRect(0, 0, cv.width, cv.height);
    const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#fa3e90';
    ctx.fillStyle = accent;
    const n = 24, bw = cv.width / n;
    for (let i = 0; i < n; i++) {
      const v = data[i * 2] / 255;
      const h = Math.max(2, v * cv.height);
      ctx.fillRect(i * bw + 1, cv.height - h, bw - 2, h);
    }
    this.vizRAF = requestAnimationFrame(draw);
  };
  draw();
};

/* ---------- UI wiring ---------- */
Player.init = function () {
  const $ = (id) => document.getElementById(id);
  this.audioEl = $('audio');
  this.videoEl = $('video');

  const toggle = () => {
    if (!this.el || !this.currentPath) { if (S.queue.length) this.playIndex(S.qIndex < 0 ? 0 : S.qIndex); return; }
    if (this.el.paused) this.el.play(); else this.el.pause();
  };
  $('pb-play').onclick = toggle;
  $('pb-next').onclick = () => this.next();
  $('pb-prev').onclick = () => this.prev();
  $('pb-fav').onclick = () => { if (this.currentPath) toggleFav(this.currentPath); };
  $('pb-mute').onclick = () => {
    this.el.muted = !this.el.muted;
    $('pb-mute').textContent = this.el.muted ? '🔇' : '🔊';
  };
  $('pb-vol').oninput = (e) => { if (this.el) this.el.volume = e.target.value / 100; };
  $('pb-speed').onchange = (e) => { if (this.el) this.el.playbackRate = parseFloat(e.target.value); };
  $('pb-shuffle').onclick = () => { S.shuffle = !S.shuffle; $('pb-shuffle').classList.toggle('on', S.shuffle); };
  $('pb-loop').onclick = () => {
    S.loop = { off: 'all', all: 'one', one: 'off' }[S.loop];
    $('pb-loop').classList.toggle('on', S.loop !== 'off');
    if (this.el) this.el.loop = S.loop === 'one';
  };
  $('pb-queue').onclick = () => $('queue-panel').classList.toggle('hidden');
  $('pb-eq').onclick = () => $('eq-pop').classList.toggle('hidden');
  $('queue-clear').onclick = () => { S.queue = []; S.qIndex = -1; this.renderQueue(); };
  $('queue-save').onclick = () => {
    const name = prompt('Save queue as playlist:', 'My queue');
    if (name && S.queue.length) newPlaylist(name, S.queue.map((q) => q.path));
  };

  // seek + time display (bar mirrors the active element)
  ['audio', 'video'].forEach((id) => {
    const el = $(id);
    el.ontimeupdate = () => {
      if (el !== this.el) return;
      $('pb-seek').value = el.duration ? (el.currentTime / el.duration) * 1000 : 0;
      $('pb-cur').textContent = fmt(el.currentTime);
      $('pb-dur').textContent = fmt(el.duration || 0);
      this._tickStats(el);
    };
    el.onended = () => { if (el === this.el) { this.savePosition(true); this.next(); } };
    el.onplay = () => { if (el === this.el) $('pb-play').textContent = '⏸'; };
    el.onpause = () => { if (el === this.el) $('pb-play').textContent = '▶'; };
  });
  $('pb-seek').oninput = (e) => {
    if (this.el && this.el.duration) this.el.currentTime = (e.target.value / 1000) * this.el.duration;
  };

  // EQ sliders + presets
  const eq = (id, node, val) => { $(id).oninput = (e) => { if (node) node.gain.value = +e.target.value; }; };
  eq('eq-low', this.eqNodes && this.eqNodes.low);
  eq('eq-mid', this.eqNodes && this.eqNodes.mid);
  eq('eq-high', this.eqNodes && this.eqNodes.high);
  document.querySelectorAll('[data-eq]').forEach((b) => {
    b.onclick = () => {
      const presets = { flat: [0, 0, 0], bass: [8, 1, -2], vocal: [-2, 5, 2], treble: [-2, 1, 8] };
      const v = presets[b.dataset.eq];
      ['low', 'mid', 'high'].forEach((band, i) => {
        $('eq-' + band).value = v[i];
        if (this.eqNodes) this.eqNodes[band].gain.value = v[i];
      });
    };
  });

  // video extras
  $('btn-video-close').onclick = () => { this.stop(); };
  $('btn-pip').onclick = () => {
    const v = this.videoEl;
    if (v.requestPictureInPicture) v.requestPictureInPicture().catch(() => toast('PiP unavailable'));
    else toast('PiP not supported here');
  };
  $('video-stage').ondblclick = () => { if (!document.fullscreenElement) document.documentElement.requestFullscreen().catch(() => {}); else document.exitFullscreen(); };

  // periodic resume save
  setInterval(() => { if (this.currentPath) this.savePosition(true); }, 5000);

  // shortcuts
  document.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'SELECT') {
      if (e.key === 'Escape') e.target.blur();
      return;
    }
    switch (e.key) {
      case ' ': e.preventDefault(); toggle(); break;
      case 'ArrowRight': if (this.el) this.el.currentTime = Math.min((this.el.duration || 0) - 1, this.el.currentTime + 5); break;
      case 'ArrowLeft': if (this.el) this.el.currentTime = Math.max(0, this.el.currentTime - 5); break;
      case 'ArrowUp': e.preventDefault(); $('pb-vol').value = Math.min(100, +$('pb-vol').value + 5); $('pb-vol').oninput({ target: $('pb-vol') }); break;
      case 'ArrowDown': e.preventDefault(); $('pb-vol').value = Math.max(0, +$('pb-vol').value - 5); $('pb-vol').oninput({ target: $('pb-vol') }); break;
      case 'n': this.next(); break;
      case 'p': this.prev(); break;
      case 's': $('pb-shuffle').onclick(); break;
      case 'l': $('pb-loop').onclick(); break;
      case 'm': $('pb-mute').onclick(); break;
      case 'f': $('video-stage').ondblclick(); break;
      case 'q': $('pb-queue').onclick(); break;
      case '/': e.preventDefault(); $('search').focus(); break;
      case '?': $('help-overlay').classList.remove('hidden'); break;
      case 'Escape': $('help-overlay').classList.add('hidden'); $('eq-pop').classList.add('hidden'); break;
    }
  });
  $('help-close').onclick = () => $('help-overlay').classList.add('hidden');
};

Player._tickStats = function (el) {
  const now = Date.now();
  if (!this._statTs) { this._statTs = now; return; }
  if (!el.paused && now - this._statTs >= 10000) {
    S.stats.seconds += (now - this._statTs) / 1000;
    this._statTs = now;
    saveState();
    renderSideStats();
  }
};

function fmt(sec) {
  sec = Math.max(0, Math.round(sec || 0));
  const m = Math.floor(sec / 60), s = sec % 60;
  const h = Math.floor(m / 60);
  return h ? `${h}:${String(m % 60).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}
