/* FadeWave — 14-appearance.js
   görünüm ince ayarı, meta diyaloğu, tur, arka plan fotoğrafı
   app.js'ten bölündü; dosya sırası index.html'deki script sırasıdır (paylaşılan global kapsam). */

/* --------------------------- Görünüm ince ayarları ---------------------- */
/* Temaya dokunmadan: söz fontu, aktif satır vurgusu, oynatıcı yoğunluğu. */
const AP_LYS = ['glow', 'bar', 'sade'];

function applyAppearance() {
  const ap = store.get('ap', null) || {};
  const root = document.documentElement;
  if (ap.lsz) {
    const v = clamp(+ap.lsz || 0, 14, 26);
    root.style.setProperty('--lyric-size', v + 'px');
  } else {
    root.style.removeProperty('--lyric-size');          // tema/varsayılan devrede
  }
  const lys = AP_LYS.includes(ap.lys) ? ap.lys : 'glow';
  const lines = $('#lyrics-lines');
  if (lines) lines.dataset.lys = lys;
  const den = ap.den === 'compact' ? 'compact' : 'normal';
  document.body.dataset.density = den;
  syncAppearanceUi();
}

function syncAppearanceUi() {
  const r = $('#ap-lysz');
  if (r) {
    const cs = getComputedStyle(document.documentElement).getPropertyValue('--lyric-size').trim();
    const eff = clamp(parseInt(cs, 10) || +r.value || 21, 14, 26);
    r.value = eff;
    r.style.setProperty('--p', ((eff - 14) / 12) * 100);
    const out = $('#ap-lysz-val'); if (out) out.textContent = eff + 'px';
  }
  const lys = ($('#lyrics-lines') && $('#lyrics-lines').dataset.lys) || 'glow';
  $$('#ap-lystyle .chip').forEach(c => c.classList.toggle('is-active', c.dataset.lys === lys));
  const den = document.body.dataset.density || 'normal';
  $$('#ap-density .chip').forEach(c => c.classList.toggle('is-active', c.dataset.den === den));
}

function saveAppearance() {
  const lysChip = document.querySelector('#ap-lystyle .chip.is-active');
  const denChip = document.querySelector('#ap-density .chip.is-active');
  const r = $('#ap-lysz');
  store.set('ap', {
    lsz: r ? +r.value : 21,
    lys: lysChip ? lysChip.dataset.lys : 'glow',
    den: denChip ? denChip.dataset.den : 'normal'
  });
}

function bindAppearance() {
  const r = $('#ap-lysz');
  if (r) {
    r.addEventListener('input', e => {
      const v = clamp(+e.target.value, 14, 26);
      e.target.style.setProperty('--p', ((v - 14) / 12) * 100);
      const out = $('#ap-lysz-val'); if (out) out.textContent = v + 'px';
      document.documentElement.style.setProperty('--lyric-size', v + 'px');
    });
    r.addEventListener('change', saveAppearance);
  }
  const lysBox = $('#ap-lystyle');
  if (lysBox) lysBox.addEventListener('click', e => {
    const b = e.target.closest('[data-lys]');
    if (!b) return;
    const lines = $('#lyrics-lines'); if (lines) lines.dataset.lys = b.dataset.lys;
    $$('#ap-lystyle .chip').forEach(c => c.classList.toggle('is-active', c === b));
    saveAppearance();
  });
  const denBox = $('#ap-density');
  if (denBox) denBox.addEventListener('click', e => {
    const b = e.target.closest('[data-den]');
    if (!b) return;
    document.body.dataset.density = b.dataset.den;
    $$('#ap-density .chip').forEach(c => c.classList.toggle('is-active', c === b));
    saveAppearance();
    scheduleFrame();                   // oynatıcı boyutu değişti, ilk kare gelsin
  });
}

/* ------------------- Yerel parça bilgilerini düzenle --------------------- */
let metaTarget = null;

function openMetaDialog(track) {
  if (!track || track.source !== 'local') { toast('Bu düzenleme yalnız yerel dosyalarda', 'err'); return; }
  const rec = state.library.find(r => r.id === track.id);
  if (!rec) { toast('Dosya kaydı bulunamadı', 'err'); return; }
  metaTarget = rec;
  $('#meta-title').value = rec.title || '';
  $('#meta-artist').value = rec.artist || '';
  openModal('meta-modal');
  setTimeout(() => { try { $('#meta-title').focus(); $('#meta-title').select(); } catch (e) {} }, 60);
}
function closeMetaDialog() { closeModal('meta-modal'); metaTarget = null; }

/* Aynı key'i taşıyan tüm koleksiyonlarda başlık/sanatçıyı güncelle */
function applyMetaToAll(key, title, artist) {
  const fix = arr => { if (Array.isArray(arr)) arr.forEach(t => { if (t && t.key === key) { t.title = title; t.artist = artist; } }); };
  fix(state.queue); fix(state.saved); fix(state.likes); fix(state.recent); fix(state.downloads);
  (state.playlists || []).forEach(p => fix(p.items));
  saveQueue(); savePlaylists(); saveLikes(); saveRecent(); saveDownloads(); saveLibrary();
}

async function saveMetaDialog() {
  const rec = metaTarget;
  if (!rec) return;
  const title = $('#meta-title').value.trim();
  const artist = $('#meta-artist').value.trim();
  if (!title) { toast('Şarkı adı boş olamaz', 'err'); $('#meta-title').focus(); return; }
  rec.title = title;
  rec.artist = artist || 'Bilinmeyen sanatçı';
  try { await DB.put(rec); } catch (e) { console.warn('Meta kaydedilemedi', e); }
  applyMetaToAll(rec.key, rec.title, rec.artist);
  closeMetaDialog();
  renderAllLists();
  renderLibrary();
  renderPlaylist();
  if (state.activePlaylist) renderPlaylistDetail();
  const cur = current();
  if (cur && cur.key === rec.key) renderNow();
  toast('Parça bilgileri güncellendi');
}

function bindMetaDialog() {
  const form = $('#meta-form');
  if (!form) return;
  form.addEventListener('submit', e => { e.preventDefault(); saveMetaDialog(); });
  $('#meta-cancel').addEventListener('click', closeMetaDialog);
  const x = document.querySelector('#meta-modal [data-close]');
  if (x) x.addEventListener('click', closeMetaDialog);
  $('#meta-title').addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); closeMetaDialog(); } });
  $('#meta-artist').addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); saveMetaDialog(); }
    else if (e.key === 'Escape') { e.stopPropagation(); closeMetaDialog(); }
  });
}

/* ------------------- Paylaşılan FadeWave bağlantısı ---------------------- */
/* #yt=<videoId> ile gelen bağlantı: parçayı bulup doğrudan çalar. */
function bootSharedLink() {
  const m = /[#&]yt=([^&]+)/.exec(location.hash || '');
  if (!m) return;
  const videoId = decodeURIComponent(m[1] || '');
  try { history.replaceState(null, '', location.pathname + location.search); } catch (e) {}
  if (!/^[A-Za-z0-9_-]{6,20}$/.test(videoId)) return;

  const track = {
    key: 'yt:' + videoId, source: 'youtube', videoId,
    title: 'YouTube parçası', artist: '—', duration: 0,
    thumb: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`
  };
  const start = () => { playTrack(track, [track]); toast('Paylaşılan parça açılıyor'); };

  const key = getKey();
  if (!key) { start(); return; }
  fetch(`https://www.googleapis.com/youtube/v3/videos?id=${videoId}&part=snippet&key=${encodeURIComponent(key)}`)
    .then(r => r.json())
    .then(d => {
      const s = d && d.items && d.items[0] && d.items[0].snippet;
      if (s) {
        track.title = s.title || track.title;
        track.artist = s.channelTitle || track.artist;
        const th = s.thumbs && (s.thumbs.medium || s.thumbs.default);
        if (th && th.url) track.thumb = th.url;
      }
      start();
    })
    .catch(() => start());
}

/* ============ 18b. Tam oynatıcı: kapağa göre dinamik ambiyans ============ */
/* Kapak görselinden baskın ve canlı renkler çıkarılır; bunlar hem kapağın
   arkasındaki bulanık ışımaya (CSS değişkenleri) hem de tam ekran tuvaldeki
   yavaşça sürüklenen ışık lekesine (canvas) kaynak olur. Görsel okunamazsa
   (CORS) parçanın adından türetilen bir renk çifti kullanılır. */
const AMB = { cvs: null, ctx: null, raf: 0, cols: [], w: 0, h: 0, t0: 0, last: 0 };
const ambCache = new Map();
const ambReduce = () => { try { return matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { return false; } };

function hslToRgbArr(h, s, l) {
  h = ((h % 360) + 360) % 360; s = clamp(s, 0, 1); l = clamp(l, 0, 1);
  const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = l - c / 2;
  let r = 0, g = 0, b = 0;
  if (h < 60) { r = c; g = x; }
  else if (h < 120) { r = x; g = c; }
  else if (h < 180) { g = c; b = x; }
  else if (h < 240) { g = x; b = c; }
  else if (h < 300) { r = x; b = c; }
  else { r = c; b = x; }
  return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)];
}

function rgbToHslArr([r, g, b]) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  const l = (max + min) / 2;
  let h = 0, s = 0;
  if (d) {
    s = l > .5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h = (h * 60 + 360) % 360;
  }
  return [h, s, l];
}

/* Kapağın renk tayfı: ton kovalarına ayırıp en “canlı” 3 tonu ortalama al */
function ambPaletteFromImage(img) {
  const N = 30;
  const cv = document.createElement('canvas');
  cv.width = cv.height = N;
  const c = cv.getContext('2d', { willReadFrequently: true });
  if (!c) return null;
  try { c.drawImage(img, 0, 0, N, N); } catch (e) { return null; }
  let data;
  try { data = c.getImageData(0, 0, N, N).data; } catch (e) { return null; }   // çapraz kaynak → tainted
  const buckets = [];
  for (let i = 0; i < 12; i++) buckets.push({ w: 0, r: 0, g: 0, b: 0 });
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i], g = data[i + 1], b = data[i + 2];
    const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
    if (!d) continue;                                       // grisileri atla
    const l = (max + min) / 510;
    if (l < .1 || l > .92) continue;                        // neredeyse siyah/beyazı atla
    const s = (d / 255) / (1 - Math.abs(2 * l - 1));
    if (s < .12) continue;
    let h;
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h = (h * 60 + 360) % 360;
    const bk = buckets[Math.floor(h / 30) % 12];
    const w = (s * s) * (1 - Math.abs(l - .5)) + .001;
    bk.w += w; bk.r += r * w; bk.g += g * w; bk.b += b * w;
  }
  const cols = buckets.filter(bk => bk.w > .05)
    .sort((a, b) => b.w - a.w).slice(0, 3)
    .map(bk => [Math.round(bk.r / bk.w), Math.round(bk.g / bk.w), Math.round(bk.b / bk.w)]);
  return cols.length ? cols : null;
}

/* Metinden deterministik renk çifti (görsel yoksa / okunamıyorsa) */
function ambFallback(seed) {
  const s = String(seed || 'FadeWave');
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 360;
  return [hslToRgbArr(h, .78, .56), hslToRgbArr(h + 42, .68, .48)];
}

/* Karanlık kapaklar da ışısın: her rengi en az ~150 parlaklığa çek */
function ambBoost([r, g, b]) {
  const m = Math.max(r, g, b) || 1;
  const k = clamp(150 / m, 1, 2.2);
  return [clamp(Math.round(r * k), 0, 255), clamp(Math.round(g * k), 0, 255), clamp(Math.round(b * k), 0, 255)];
}

/* Ambiyans tuvali EKRANIN TAMAMI ve arkasındaki tek şey bulanık bir ışıma.
   Retina çözünürlüğünde boyamak boşa raster'dı: 1024×768'de kare başına
   ~6 ms (25 fps → ~79 MB/s doku) ölçüldü. Tuval artık 0.62 ölçekte boyanıp
   CSS ile 100% genişletiliyor → aynı görüntü, ~4× az piksel. */
const AMB_SCALE = 0.62;
function ambResize() {
  const c = AMB.cvs;
  if (!c) return;
  const w = Math.max(160, Math.round((window.innerWidth || 800) * AMB_SCALE));
  const h = Math.max(120, Math.round((window.innerHeight || 600) * AMB_SCALE));
  if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
  AMB.w = w; AMB.h = h;
}

function ambPaintAt(t) {
  const c = AMB.ctx, W = AMB.w, H = AMB.h;
  if (!c || !W || !H) return;
  const cols = AMB.cols.length ? AMB.cols : ambFallback('FadeWave');
  c.clearRect(0, 0, W, H);
  c.globalCompositeOperation = 'lighter';
  for (let i = 0; i < cols.length; i++) {
    const p = i * 2.1;
    const x = W * (.5 + .26 * Math.sin(t * .13 + p) + .07 * Math.cos(t * .23 + p * 1.7));
    const y = H * (.34 + .2 * Math.cos(t * .11 + p * 1.6));
    const r = Math.max(W, H) * (.34 + .05 * Math.sin(t * .17 + p));
    const [rr, gg, bb] = cols[i];
    const g = c.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, `rgba(${rr},${gg},${bb},.32)`);
    g.addColorStop(.55, `rgba(${rr},${gg},${bb},.11)`);
    g.addColorStop(1, `rgba(${rr},${gg},${bb},0)`);
    c.fillStyle = g;
    c.fillRect(Math.max(0, x - r), Math.max(0, y - r), Math.min(W, 2 * r), Math.min(H, 2 * r));
  }
  c.globalCompositeOperation = 'source-over';
}

function ambLoop(ts) {
  AMB.raf = requestAnimationFrame(ambLoop);
  if (document.hidden) return;             // sekme arkada: hiç çizme (pil)
  if (fpLyr.open && !fpLyWide()) return;   // söz paneli kapladı: görünmeyeni çizme
  if (ts - AMB.last < 66) return;          // ~15 fps: yavaş akan ışıma için yeterli
  AMB.last = ts;
  /* Pencere/panel ölçüsü değiştiyse (mobil adres çubuğu, döndürme; resize
     olayı gelmese bile) tuvali ayarla: yoksa yanlış ölçekte boyanır. */
  if (AMB.cvs && (AMB.cvs.width !== Math.max(160, Math.round((innerWidth || 800) * AMB_SCALE)) ||
                  AMB.cvs.height !== Math.max(120, Math.round((innerHeight || 600) * AMB_SCALE)))) ambResize();
  ambPaintAt((ts - AMB.t0) / 1000);
}

function ambStart() {
  if (!AMB.cvs) AMB.cvs = $('#fp-ambient');
  if (!AMB.cvs) return;
  if (!AMB.ctx) {
    AMB.ctx = AMB.cvs.getContext('2d');
    AMB.t0 = performance.now();
    AMB.last = 0;
  }
  if (!AMB.ctx) return;
  ambResize();
  if (ambReduce()) { ambPaintAt(0); return; }   // hareket azaltma: tek kare
  if (!AMB.raf) AMB.raf = requestAnimationFrame(ambLoop);
}
function ambStop() { if (AMB.raf) { cancelAnimationFrame(AMB.raf); AMB.raf = 0; } }

function ambApply(cols, seed) {
  const list = ((cols && cols.length) ? cols : ambFallback(seed)).slice(0, 3).map(ambBoost);
  AMB.cols = list;
  const root = document.documentElement;
  const css = c => `rgb(${c[0]} ${c[1]} ${c[2]})`;
  root.style.setProperty('--amb-1', css(list[0]));
  root.style.setProperty('--amb-2', css(list[1] || list[0]));
  if (AMB.ctx) ambPaintAt(ambReduce() ? 0 : (performance.now() - AMB.t0) / 1000);
}

function ambFor(track) {
  const seed = track ? `${track.title || ''} ${track.artist || ''}` : '';
  const url = coverUrl(track);
  if (!url) { ambApply(null, seed); return; }
  if (ambCache.has(url)) { ambApply(ambCache.get(url), seed); return; }
  ambApply(null, seed);                        // görsel gelene kadar metin türevi renk
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.referrerPolicy = 'no-referrer';
  img.onload = () => {
    const cols = ambPaletteFromImage(img);
    ambCache.set(url, cols || null);
    const cur = current();
    if (cur && coverUrl(cur) === url) ambApply(cols, seed);
  };
  img.onerror = () => {
    ambCache.set(url, null);
    const cur = current();
    if (cur && cur.thumb === url) ambApply(null, seed);
  };
  try { img.src = url; } catch (e) { /* yok say */ }
}

function bindAmbient() {
  window.addEventListener('resize', () => {
    if (!fpOpen) return;
    fpLyr.offs = null;                     // söz satırı ölçümleri pencereye bağlı
    /* Döndürme/ölçü değişiminde panel yüksekliği değişir: aktif satırı
       yeniden ortala (tek sefer, layout bir kez okunur). */
    if (fpLyr.open && fpLyr.painted >= 0) fpLyPaint(fpLyr.painted, true);
    ambResize();
    /* Söz paneli açıkken geniş düzen değişirse (döndürme) döngü durumu
       yeniden kurulur: geniş düzende ambiyans arkada görünür → çalışır,
       dar düzende panel örter → durur. */
    if (fpLyr.open) { if (fpLyWide()) ambStart(); else ambStop(); }
    ambPaintAt(ambReduce() ? 0 : (performance.now() - AMB.t0) / 1000);
  });
}

/* ============ 18c. Daraltılabilir kenar çubuğu ========================== */
function applySideMini(on, save = true) {
  const mini = !!on;
  document.body.classList.toggle('side-mini', mini);
  const btn = $('#btn-side-collapse');
  if (btn) {
    btn.dataset.mode = 'mini';        // mobil etiket senkronunun çapa noktası
    btn.innerHTML = `<i data-lucide="${mini ? 'chevrons-right' : 'chevrons-left'}"></i>`;
    btn.title = mini ? 'Menüyü genişlet' : 'Menüyü daralt';
    btn.setAttribute('aria-label', btn.title);
    btn.setAttribute('aria-expanded', String(!mini));
  }
  $$('#nav .nav-item').forEach(item => {
    const label = item.querySelector('span');
    if (!label) return;
    if (mini) item.title = label.textContent.trim();
    else item.removeAttribute('title');
  });
  if (save) store.set('sideMini', mini);
  icons();
}

function bindSideMini() {
  const btn = $('#btn-side-collapse');
  if (!btn) return;
  /* Telefonda kenar çubuğu tam ekran bir çekmecedir: buradaki düğme
     "daralt" değil "kapat" olmalı. Eskiden side-mini'yi açıp masaüstü
     tercihini de bozuyor, çekmece açık kalıyordu. */
  const isMobile = () => window.matchMedia('(max-width: 768px)').matches;
  const syncLabel = () => {
    const mobile = isMobile();
    if (btn.dataset.mode === (mobile ? 'close' : 'mini')) return;
    btn.dataset.mode = mobile ? 'close' : 'mini';
    if (mobile) {
      btn.innerHTML = '<i data-lucide="x"></i>';
      btn.title = 'Menüyü kapat';
      btn.setAttribute('aria-label', 'Menüyü kapat');
      btn.removeAttribute('aria-expanded');
      icons();
    } else {
      applySideMini(document.body.classList.contains('side-mini'), false);
    }
  };
  window.syncSideToggleLabel = syncLabel;   // 12-views: çekmece açılırken tazeler
  btn.addEventListener('click', () => {
    syncLabel();
    if (isMobile()) { closeSidebar(); return; }
    applySideMini(!document.body.classList.contains('side-mini'));
  });
  window.addEventListener('resize', syncLabel);
  syncLabel();
}

/* ============ 18d. Izgara ↔ liste görünüm anahtarları =================== */
/* cfg.on = bölümün varsayılan modu; sınıf yalnız diğer moda geçince eklenir. */
const VIEW_TOGGLES = {
  discover:  { btn: '#vt-discover',  scope: '#view-discover',   cls: 'vt-list', on: 'grid' },
  playlists: { btn: '#vt-playlists', scope: '#view-playlists',  cls: 'vt-list', on: 'grid' },
  pldetail:  { btn: '#vt-pldetail',  scope: '#playlist-detail', cls: 'vt-grid', on: 'list' },
  library:   { btn: '#vt-library',   scope: '#view-library',    cls: 'vt-grid', on: 'list' },
  local:     { btn: '#vt-local',     scope: '#view-local',      cls: 'vt-grid', on: 'list' },
  liked:     { btn: '#vt-liked',     scope: '#view-liked',      cls: 'vt-grid', on: 'list' },
  downloads: { btn: '#vt-downloads', scope: '#view-downloads',  cls: 'vt-grid', on: 'list' },
  recent:    { btn: '#vt-recent',    scope: '#view-recent',     cls: 'vt-grid', on: 'list' }
};
const VT_ICON = { grid: 'layout-grid', list: 'list' };
const VT_LABEL = { grid: 'Kart görünümü', list: 'Liste görünümü' };
const vtState = () => store.get('vt', null) || {};

function applyViewMode(key, mode, save = true) {
  const cfg = VIEW_TOGGLES[key];
  if (!cfg) return;
  const alt = cfg.on === 'grid' ? 'list' : 'grid';
  const m = mode === alt ? alt : cfg.on;
  const scope = document.querySelector(cfg.scope);
  if (scope) scope.classList.toggle(cfg.cls, m === alt);
  const btn = document.querySelector(cfg.btn);
  if (btn) {
    const target = m === alt ? cfg.on : alt;
    btn.innerHTML = `<i data-lucide="${VT_ICON[target]}"></i>`;
    btn.title = `${VT_LABEL[target]}ne geç`;
    btn.setAttribute('aria-pressed', String(m === alt));
  }
  icons();
  if (save) { const s = vtState(); s[key] = m; store.set('vt', s); }
}

function applyAllViewModes() {
  const saved = vtState();
  Object.keys(VIEW_TOGGLES).forEach(key => {
    applyViewMode(key, saved[key] || VIEW_TOGGLES[key].on, false);
  });
}

function bindViewToggles() {
  Object.keys(VIEW_TOGGLES).forEach(key => {
    const cfg = VIEW_TOGGLES[key];
    const btn = document.querySelector(cfg.btn);
    if (!btn) return;
    btn.addEventListener('click', () => {
      const alt = cfg.on === 'grid' ? 'list' : 'grid';
      const now = vtState()[key] || cfg.on;
      const next = now === alt ? cfg.on : alt;
      applyViewMode(key, next);
      toast(next === 'grid' ? 'Kart görünümü açık' : 'Liste görünümü açık');
    });
  });
}

/* ============ 18e. Vurgu (accent) rengi özelleştirme ==================== */
function hexToRgb(hex) {
  let h = String(hex || '').trim().replace('#', '');
  if (h.length === 3) h = h.split('').map(c => c + c).join('');
  if (!/^[0-9a-f]{6}$/i.test(h)) return null;
  const n = parseInt(h, 16);
  return [n >> 16 & 255, n >> 8 & 255, n & 255];
}
const rgbToHex = ([r, g, b]) => '#' + [r, g, b]
  .map(x => clamp(Math.round(x), 0, 255).toString(16).padStart(2, '0')).join('');

/* Tema değişkenlerini türetir: ana renk, ikincil renk, ışıma ve üstüne
   yazılacak metin rengi. Değerler satır içi olduğu için tema değişse de
   kullanıcının seçimi korunur; “tema rengi” seçilince satır içi değerler
   silinir ve tema kendi paletine döner. */
function applyAccent(hex, save = true) {
  const rgb = hexToRgb(hex);
  if (!rgb) { clearAccent(save); return; }
  const [h, s, l] = rgbToHslArr(rgb);
  const alt = hslToRgbArr((h + 26) % 360, clamp(s * 1.05, 0, 1), clamp(l + .1, 0, .86));
  const lum = .299 * rgb[0] + .587 * rgb[1] + .114 * rgb[2];
  const root = document.documentElement;
  root.style.setProperty('--accent', rgbToHex(rgb));
  root.style.setProperty('--accent-2', rgbToHex(alt));
  root.style.setProperty('--glow', `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, .5)`);
  root.style.setProperty('--accent-ink', lum > 150 ? '#14110a' : '#ffffff');
  root.style.setProperty('--amb-1', rgbToHex(rgb));
  if (save) { store.set('accent', rgbToHex(rgb)); syncAccentUi(); }
}

function clearAccent(save = true) {
  const root = document.documentElement;
  ['--accent', '--accent-2', '--glow', '--accent-ink', '--amb-1'].forEach(p => root.style.removeProperty(p));
  if (save) { store.del('accent'); syncAccentUi(); }
}

function syncAccentUi() {
  const saved = store.get('accent', '');
  const rgb = hexToRgb(saved);
  const inp = $('#ap-accent');
  if (inp) {
    const themeAccent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim();
    inp.value = rgb ? rgbToHex(rgb) : (hexToRgb(themeAccent) ? themeAccent : '#a855f7');
  }
  const out = $('#ap-accent-val');
  if (out) out.textContent = rgb ? String(saved).toLowerCase() : 'Tema rengi';
  $$('#ap-accent-presets .accent-dot').forEach(d => {
    d.classList.toggle('is-active', !!rgb && d.dataset.accent.toLowerCase() === String(saved).toLowerCase());
  });
  const reset = $('#ap-accent-reset');
  if (reset) reset.classList.toggle('is-active', !rgb);
}

function bindAccent() {
  const inp = $('#ap-accent');
  if (inp) {
    inp.addEventListener('input', e => applyAccent(e.target.value, false));
    inp.addEventListener('change', e => { applyAccent(e.target.value, true); toast('Vurgu rengi güncellendi'); });
  }
  const box = $('#ap-accent-presets');
  if (box) box.addEventListener('click', e => {
    const dot = e.target.closest('[data-accent]');
    if (dot) { applyAccent(dot.dataset.accent); toast('Vurgu rengi güncellendi'); return; }
    if (e.target.closest('#ap-accent-reset')) { clearAccent(); toast('Temanın kendi rengine dönüldü'); }
  });
}

/* ================= 18f. Tema renk yardımcıları ========================= */
/* Özel temalar için token türetimi: kullanıcı yalnız 3 renk seçer, geri
   kalan yüzey/kenar/metin tonları arka plandan hesaplanır. */
function relLum(hex) {
  const c = hexToRgb(hex) || [0, 0, 0];
  const f = v => { v /= 255; return v <= .03928 ? v / 12.92 : Math.pow((v + .055) / 1.055, 2.4); };
  return .2126 * f(c[0]) + .7152 * f(c[1]) + .0722 * f(c[2]);
}
function mixHex(a, b, t) {
  const x = hexToRgb(a) || [0, 0, 0], y = hexToRgb(b) || [0, 0, 0];
  return rgbToHex([x[0] + (y[0] - x[0]) * t, x[1] + (y[1] - x[1]) * t, x[2] + (y[2] - x[2]) * t]);
}
function rgbaStr(hex, a) {
  const c = hexToRgb(hex) || [0, 0, 0];
  return `rgba(${c[0]}, ${c[1]}, ${c[2]}, ${a})`;
}
function themeVars(t) {
  const dark = relLum(t.bg) < .42;
  const accent2 = hexToRgb(t.accent2) ? t.accent2 : t.accent;
  const white = '#ffffff', black = '#000000';
  return {
    '--bg': t.bg,
    '--blob-1': rgbaStr(t.accent, .3),
    '--blob-2': rgbaStr(accent2, .2),
    '--surface': dark ? rgbaStr(mixHex(t.bg, white, .08), .92) : mixHex(t.bg, white, .6),
    '--surface-2': dark ? rgbaStr(mixHex(t.bg, white, .07), .7) : rgbaStr(mixHex(t.bg, black, .06), .5),
    '--surface-3': dark ? rgbaStr(mixHex(t.bg, white, .13), .8) : rgbaStr(mixHex(t.bg, black, .1), .55),
    '--border': dark ? rgbaStr(white, .1) : rgbaStr(black, .13),
    '--text': dark ? mixHex(white, t.accent, .04) : mixHex(black, t.bg, .2),
    '--muted': dark ? rgbaStr(white, .62) : rgbaStr(black, .55),
    '--accent': t.accent,
    '--accent-2': accent2,
    '--accent-ink': relLum(t.accent) > .5 ? '#14110a' : '#ffffff',
    '--glow': rgbaStr(t.accent, .5),
    '--amb-1': t.accent
  };
}

function bindThemeBuilder() {
  const name = $('#tb-name'), bg = $('#tb-bg'), a1 = $('#tb-accent'), a2 = $('#tb-accent2');
  const save = $('#btn-tb-save');
  if (!save || !name) return;
  save.addEventListener('click', () => {
    const list = customThemes();
    if (list.length >= 12) { toast('En fazla 12 kendi temanı saklayabilirsin', 'err'); return; }
    const theme = {
      id: 'c' + Date.now().toString(36),
      name: (name.value || '').trim().slice(0, 22) || 'Özel tema',
      bg: bg.value, accent: a1.value, accent2: a2.value, hint: 'Kendi teman'
    };
    list.unshift(theme);
    saveCustomThemes(list);
    renderThemeGrid();
    applyTheme('custom:' + theme.id);
    toast(`Tema kaydedildi: ${theme.name}`);
  });
  $('#btn-tb-reset').addEventListener('click', () => {
    name.value = ''; bg.value = '#0b1220'; a1.value = '#38bdf8'; a2.value = '#a855f7';
  });
}

/* ================= 18g. Ayarlar sekmeleri =============================== */
let settingsTab = 'look';
function showSettingsTab(id) {
  const valid = ['look', 'themes', 'play', 'keys', 'account', 'veri'];
  settingsTab = valid.includes(id) ? id : 'look';
  $$('#set-tabs .set-tab').forEach(b => {
    const on = b.dataset.tab === settingsTab;
    b.classList.toggle('is-active', on);
    b.setAttribute('aria-selected', String(on));
  });
  $$('#settings-modal .set-panel').forEach(p => p.classList.toggle('is-active', p.dataset.panel === settingsTab));
  store.set('setTab', settingsTab);
  if (settingsTab === 'veri' && typeof renderBackupStats === 'function') renderBackupStats();
  if (settingsTab === 'veri' && typeof renderStoragePersistNote === 'function') renderStoragePersistNote();
  if (settingsTab === 'account' && typeof renderProviderTools === 'function') renderProviderTools();
}
function bindSettingsTabs() {
  const bar = $('#set-tabs');
  if (!bar) return;
  bar.addEventListener('click', e => {
    const b = e.target.closest('.set-tab');
    if (b) { showSettingsTab(b.dataset.tab); icons(); }
  });
  bar.addEventListener('keydown', e => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    const tabs = $$('#set-tabs .set-tab');
    const i = tabs.indexOf(document.activeElement);
    if (i < 0) return;
    e.preventDefault();
    const next = tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
    next.focus();
    showSettingsTab(next.dataset.tab);
  });
}

/* ================= 18h. Arka plan fotoğrafı ============================= */
const BG_KEY = 'bgImage', BG_CFG_KEY = 'bgCfg';
function bgCfg() {
  const c = store.get(BG_CFG_KEY, {}) || {};
  return { blur: clamp(Number(c.blur ?? 14), 0, 30), dim: clamp(Number(c.dim ?? 55), 0, 90) };
}
function applyBg() {
  const el = $('#app-bg');
  if (!el) return;
  const img = store.get(BG_KEY, '');
  const cfg = bgCfg();
  const root = document.documentElement;
  const has = typeof img === 'string' && img.startsWith('data:image');
  root.style.setProperty('--bg-blur', cfg.blur + 'px');
  root.style.setProperty('--bg-dim', (cfg.dim / 100).toFixed(2));
  if (has) {
    el.style.backgroundImage = `url("${img}")`;
    el.classList.add('has-image');
    document.body.classList.add('has-bg');
  } else {
    el.style.backgroundImage = '';
    el.classList.remove('has-image');
    document.body.classList.remove('has-bg');
  }
  const st = $('#bg-state');
  if (st) st.textContent = has ? 'Açık' : 'Yok';
  const prev = $('#bg-preview');
  if (prev) {
    prev.hidden = !has;
    prev.style.backgroundImage = has ? `url("${img}")` : '';
    prev.style.filter = has ? `blur(${Math.min(cfg.blur, 8)}px)` : '';
  }
  const bi = $('#bg-blur'); if (bi) bi.value = cfg.blur;
  const di = $('#bg-dim'); if (di) di.value = cfg.dim;
}
async function bgImageFromFile(file) {
  const url = URL.createObjectURL(file);
  try {
    const im = await new Promise((res, rej) => {
      const i = new Image();
      i.onload = () => res(i); i.onerror = rej; i.src = url;
    });
    const max = 1600;
    const scale = Math.min(1, max / Math.max(im.width, im.height));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(im.width * scale));
    c.height = Math.max(1, Math.round(im.height * scale));
    c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', .72);
  } finally { URL.revokeObjectURL(url); }
}
function bindBg() {
  const pick = $('#btn-bg-pick'), input = $('#bg-input');
  if (!pick || !input) return;
  pick.addEventListener('click', () => input.click());
  input.addEventListener('change', async e => {
    const f = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!f) return;
    try {
      const data = await bgImageFromFile(f);
      try { store.set(BG_KEY, data); }
      catch (err) { toast('Fotoğraf sığmadı — daha küçük bir görsel seç', 'err'); return; }
      applyBg();
      toast('Arka plan fotoğrafı eklendi');
    } catch (err) { toast('Görsel okunamadı', 'err'); }
  });
  const clear = $('#btn-bg-clear');
  if (clear) clear.addEventListener('click', () => { store.del(BG_KEY); applyBg(); toast('Arka plan kaldırıldı'); });
  const blur = $('#bg-blur'), dim = $('#bg-dim');
  const upd = () => { store.set(BG_CFG_KEY, { blur: +blur.value, dim: +dim.value }); applyBg(); };
  if (blur) blur.addEventListener('input', upd);
  if (dim) dim.addEventListener('input', upd);
}

/* ================= 18i. Tanıtım turu ==================================== */
const TOUR_STEPS = [
  { sel: '.search-wrap', title: 'Ara ve hemen çal', body: 'Şarkı, sanatçı ya da bir <b>YouTube bağlantısı</b> yaz. Sonuçlar açılır listede gelir; <kbd>Enter</kbd> ile tümünü Keşfet’te görürsün.' },
  { sel: '#nav .nav-item[data-view="library"]', title: 'Kütüphanen tek yerde', body: 'Beğendiklerin, çalma listelerin, indirdiklerin ve <b>yerel dosyaların</b> aynı havuzda. Sözler parçayla birlikte saklanır.' },
  { sel: '#dropzone', title: 'Kendi müziğini ekle', body: 'mp3, m4a, flac… sürükle bırak. Kapak, sanatçı ve şarkı adı dosyadan okunur; sözler temiz başlıkla otomatik aranır.' },
  { sel: '#fp-lyrics', title: 'Sözler her an elinin altında', body: 'Tam oynatıcıda <b>✨</b> ya da <kbd>L</kbd> tuşu: zaman damgalı sözler, kaynak seçimi ve <b>±10 sn</b> kaydırma.' },
  { sel: '#btn-settings', title: 'Sekmeli ayarlar', body: 'Görünüm, <b>temalar</b>, oynatma, kısayollar ve hesap artık ayrı sekmelerde. Temalar sekmesinde kendi temanı üret, arka plan fotoğrafı ekle.' }
];
const tourState = { i: 0, open: false };

function tourTargetEl(step) {
  const el = step && step.sel ? document.querySelector(step.sel) : null;
  if (!el) return null;
  const r = el.getBoundingClientRect();
  if (r.width < 4 || r.height < 4) return null;
  const cs = getComputedStyle(el);
  if (cs.visibility === 'hidden' || cs.display === 'none' || +cs.opacity === 0) return null;
  return el;
}

function tourPlace() {
  const hole = $('#tour-hole'), card = $('#tour-card');
  if (!hole || !card) return;
  const el = tourTargetEl(TOUR_STEPS[tourState.i]);
  const vw = innerWidth, vh = innerHeight;
  const cw = Math.min(342, vw - 32);
  card.style.width = cw + 'px';
  if (el) {
    const r = el.getBoundingClientRect(), pad = 8;
    hole.hidden = false;
    hole.classList.remove('is-center');
    hole.style.left = (r.left - pad) + 'px';
    hole.style.top = (r.top - pad) + 'px';
    hole.style.width = (r.width + pad * 2) + 'px';
    hole.style.height = (r.height + pad * 2) + 'px';
    const cardH = card.offsetHeight || 190;
    let top = r.bottom + 14;
    if (top + cardH > vh - 12) top = r.top - cardH - 14;
    if (top < 12) top = Math.max(12, (vh - cardH) / 2);
    const left = clamp(r.left + r.width / 2 - cw / 2, 16, Math.max(16, vw - cw - 16));
    card.style.left = left + 'px';
    card.style.top = top + 'px';
  } else {
    hole.hidden = true;
    hole.classList.add('is-center');
    card.style.left = Math.max(16, (vw - cw) / 2) + 'px';
    card.style.top = Math.max(16, (vh - (card.offsetHeight || 200)) / 2) + 'px';
  }
}

function tourRender() {
  const step = TOUR_STEPS[tourState.i];
  if (!step) return;
  $('#tour-step').textContent = `${tourState.i + 1} / ${TOUR_STEPS.length}`;
  $('#tour-title').textContent = step.title;
  $('#tour-body').innerHTML = step.body;
  $('#tour-back').hidden = tourState.i === 0;
  $('#tour-next').textContent = tourState.i === TOUR_STEPS.length - 1 ? 'Bitir' : 'İleri';
  tourPlace();
}

function tourGo(delta) {
  const next = tourState.i + delta;
  if (next < 0) return;
  if (next >= TOUR_STEPS.length) { endTour(true); return; }
  tourState.i = next;
  tourRender();
  icons();
}

function startTour(force) {
  const box = $('#tour');
  if (!box) return;
  if (!force && store.get('tourDone', false)) return;
  tourState.i = 0;
  tourState.open = true;
  box.hidden = false;
  tourRender();
  icons();
  $('#tour-next').focus({ preventScroll: true });
}

function endTour(done) {
  const box = $('#tour');
  tourState.open = false;
  if (box) box.hidden = true;
  if (done) store.set('tourDone', true);
}

function bindTour() {
  const box = $('#tour');
  if (!box) return;
  $('#tour-next').addEventListener('click', () => tourGo(1));
  $('#tour-back').addEventListener('click', () => tourGo(-1));
  $('#tour-skip').addEventListener('click', () => endTour(true));
  const restart = $('#btn-tour-restart');
  if (restart) restart.addEventListener('click', () => {
    closeModal('settings-modal');
    setTimeout(() => startTour(true), 140);
  });
  const side = $('#btn-tour');
  if (side) side.addEventListener('click', () => { closeSidebar(); startTour(true); });
  document.addEventListener('keydown', e => {
    if (!tourState.open) return;
    if (e.key === 'Escape') { e.preventDefault(); endTour(true); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); tourGo(1); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); tourGo(-1); }
  }, true);
  addEventListener('resize', () => { if (tourState.open) tourPlace(); });
  addEventListener('scroll', () => { if (tourState.open) tourPlace(); }, { passive: true });
}

function maybeAutoTour() {
  if (store.get('tourDone', false)) return;
  setTimeout(() => {
    if (tourState.open || document.querySelector('.modal:not([hidden])')) return;
    startTour();
  }, 1600);
}



/* ================= 18j. Veri yedeği (dışa / içe aktarma) =================
   Hesap sistemi yok: tüm veri bu cihazda. Bu yüzden tek dosyalık, insan
   tarafından okunabilir bir JSON yedeği alınabilir ve geri yüklenebilir.
   Yerel ses dosyalarının blob'ları (IndexedDB) yedeğe girmez — boyut ve
   tarayıcı kısıtları; yalnız parça kayıtları taşınır. */
const BACKUP_SETTING_KEYS = ['theme', 'accent', 'ap', 'eq', 'xf', 'viz', 'lyProvider',
  'lyOff', 'sideMini', 'volume', 'shuffle', 'repeat', 'vt', 'devName'];

function backupCounts() {
  return {
    likes: (state.likes || []).length,
    playlists: (state.playlists || []).length,
    library: (state.saved || []).length,
    downloads: (state.downloads || []).length,
    recent: (state.recent || []).length
  };
}

function renderBackupStats() {
  const box = $('#backup-stats');
  if (!box) return;
  const c = backupCounts();
  box.innerHTML = [
    ['Beğeni', c.likes], ['Çalma listesi', c.playlists],
    ['Kütüphane', c.library], ['İndirilen', c.downloads], ['Geçmiş', c.recent]
  ].map(([label, n]) => `<div class="backup-stat"><b>${n}</b><span>${esc(label)}</span></div>`).join('');
}

function buildFullBackup() {
  const settings = {};
  BACKUP_SETTING_KEYS.forEach(k => {
    const v = store.get(k, undefined);
    if (v !== undefined) settings[k] = v;
  });
  return {
    app: 'FadeWave',
    kind: 'full-backup',
    version: 2,
    exportedAt: new Date().toISOString(),
    counts: backupCounts(),
    collections: {
      likes: (state.likes || []).map(cleanTrack),
      playlists: (state.playlists || []).map(pl => ({
        id: pl.id, name: pl.name, createdAt: pl.createdAt || Date.now(),
        items: (pl.items || []).map(cleanTrack)
      })),
      saved: (state.saved || []).map(cleanTrack),
      recent: (state.recent || []).map(cleanTrack),
      downloads: (state.downloads || []).map(cleanTrack)
    },
    settings,
    stats: store.get('stats', null)
  };
}

function exportBackup() {
  try {
    const data = buildFullBackup();
    const day = new Date().toISOString().slice(0, 10);
    downloadJSON(data, `fadewave-yedek-${day}.json`);
    toast('Yedek indirildi');
    console.info('[FadeWave] yedek alındı', data.counts);
  } catch (e) {
    console.error('[FadeWave] yedek alınamadı', e);
    toast('Yedek oluşturulamadı', 'err');
  }
}

/* Aynı anahtardan (key) ikinci kez ekleme yapmaz. */
function mergeByKey(target, incoming, max) {
  let added = 0;
  (incoming || []).forEach(t => {
    if (!t || !t.key) return;
    if (target.some(x => x.key === t.key)) return;
    target.push(cleanTrack(t));
    added++;
  });
  if (max && target.length > max) target.length = max;
  return added;
}

function uniquePlaylistName(base) {
  let name = String(base || 'Geri yüklenen liste').trim() || 'Geri yüklenen liste';
  if (state.playlists.some(x => x.name === name)) name += ' (geri yüklendi)';
  return name;
}

function applyBackupSettings(settings) {
  if (!settings || typeof settings !== 'object') return;
  Object.keys(settings).forEach(k => {
    if (BACKUP_SETTING_KEYS.includes(k)) store.set(k, settings[k]);
  });
  applyTheme(store.get('theme', 'neon'), false, false);
  applyAppearance();
  applyBg();
  loadXfCfg();
  syncAudioFxUi();
  try { setLyProvider(store.get('lyProvider', 'auto')); } catch (e) {}
  state.volume = clamp(Number(store.get('volume', state.volume)) || 0, 0, 100);
  audio.volume = state.volume / 100;
  ytAudio.volume = state.volume / 100;
  const vol = $('#volume');
  if (vol) { vol.value = state.volume; vol.style.setProperty('--p', state.volume); }
  try { syncTransportUI(); updateVolIcon(); } catch (e) {}
}

async function importBackup(file) {
  let data;
  try { data = JSON.parse(await file.text()); }
  catch (e) { toast('Dosya okunamadı: geçersiz JSON', 'err'); return; }

  if (!data || data.app !== 'FadeWave') { toast('Bu dosya bir FadeWave yedeği değil', 'err'); return; }

  const isFull = data.kind === 'full-backup' && !!data.collections;
  const legacy = !isFull && (data.library || data.playlists);
  if (!isFull && !legacy) { toast('Yedekte tanınan veri bulunamadı', 'err'); return; }

  const okGo = await confirmDialog({
    title: 'Yedek geri yüklensin mi?',
    text: 'Mevcut veriler silinmez; beğeniler, çalma listeleri ve kütüphane yedekteki kayıtlarla birleştirilir.',
    ok: 'Geri yükle',
    danger: false
  });
  if (!okGo) return;

  let addedLikes = 0, addedPl = 0, addedSaved = 0, addedRecent = 0, addedDl = 0;

  if (isFull) {
    const c = data.collections;
    addedLikes = mergeByKey(state.likes, c.likes);
    addedSaved = mergeByKey(state.saved, c.saved);
    addedRecent = mergeByKey(state.recent, c.recent, 40);
    addedDl = mergeByKey(state.downloads, c.downloads);
    (c.playlists || []).forEach(pl => {
      if (!pl || !Array.isArray(pl.items)) return;
      state.playlists.push({
        id: uid(), name: uniquePlaylistName(pl.name), createdAt: pl.createdAt || Date.now(),
        items: pl.items.filter(t => t && t.key).map(cleanTrack)
      });
      addedPl++;
    });
  } else {
    /* Eski biçim: { library:{youtube,local}, playlists:[...] } */
    addedSaved = mergeByKey(state.saved, (data.library && data.library.youtube) || []);
    (data.playlists || []).forEach(pl => {
      if (!pl || !Array.isArray(pl.items)) return;
      state.playlists.push({
        id: uid(), name: uniquePlaylistName(pl.name), createdAt: pl.createdAt || Date.now(),
        items: pl.items.filter(t => t && t.key).map(cleanTrack)
      });
      addedPl++;
    });
  }

  saveLikes(); saveLibrary(); savePlaylists(); saveRecent(); saveDownloads();

  if (data.settings) applyBackupSettings(data.settings);
  if (data.stats) { store.set('stats', data.stats); try { statsLoad(); } catch (e) {} }

  state.likedItems = state.likes.map(hydrate);
  state.recentItems = state.recent.map(hydrate);
  state.dlItems = state.downloads.map(hydrate);
  renderAllLists();
  renderPlaylists();
  if (state.activePlaylist) renderPlaylistDetail();
  renderBackupStats();

  const parts = [];
  if (addedPl) parts.push(`${addedPl} liste`);
  if (addedLikes) parts.push(`${addedLikes} beğeni`);
  if (addedSaved) parts.push(`${addedSaved} kütüphane kaydı`);
  if (addedRecent) parts.push(`${addedRecent} geçmiş kaydı`);
  if (addedDl) parts.push(`${addedDl} indirme kaydı`);
  toast(parts.length ? `Geri yüklendi: ${parts.join(' · ')}` : 'Yedekte eklenecek yeni kayıt yoktu');
  console.info('[FadeWave] yedek geri yüklendi', { addedPl, addedLikes, addedSaved, addedRecent, addedDl });
}

function bindBackup() {
  const exp = $('#btn-backup-export'), imp = $('#btn-backup-import'), file = $('#backup-file');
  if (exp) exp.addEventListener('click', exportBackup);
  if (imp && file) {
    imp.addEventListener('click', () => file.click());
    file.addEventListener('change', async e => {
      const f = e.target.files && e.target.files[0];
      e.target.value = '';
      if (f) await importBackup(f);
    });
  }
  renderBackupStats();
}
