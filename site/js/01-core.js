/* FadeWave — 01-core.js
   çekirdek: yardımcılar, durum, localStorage, IndexedDB
   app.js'ten bölündü; dosya sırası index.html'deki script sırasıdır (paylaşılan global kapsam). */

/* ============================================================================
   FadeWave — app.js
   Modüller: depolama · IndexedDB · YouTube API · LRCLIB sözler · oynatıcı
              arama/keşfet · çalma listesi · temalar · Connect simülasyonu · PWA
   ========================================================================== */

/* ---------------------------- 0. Yardımcılar ---------------------------- */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const esc = (s = '') => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
const fmt = s => {
  if (!isFinite(s) || s < 0) s = 0;
  s = Math.floor(s);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `${m}:${String(sec).padStart(2, '0')}`;
};
/* lucide: createIcons() çıktısı data-lucide özniteliğini koruduğu için varsayılan
   davranış TÜM ikonları her seferinde yeniden çizer (~16 ms). Bu yüzden:
   1) dönüştürülecek yeni <i data-lucide> yoksa hiç çalışma,
   2) aynı karedeki çağrıları tek mikrogörevde birleştir. */
let iconsPending = false;
const icons = () => {
  if (iconsPending) return;
  iconsPending = true;
  queueMicrotask(() => {
    iconsPending = false;
    try {
      if (!window.lucide) return;
      if (!document.querySelector('i[data-lucide]')) return;   // yeni ikon yok → 16 ms tasarruf
      lucide.createIcons({ attrs: { 'stroke-width': 1.9 } });
    } catch (e) {}
  });
};

const store = {
  get(k, def) { try { const v = localStorage.getItem('fw.' + k); return v === null ? def : JSON.parse(v); } catch (e) { return def; } },
  set(k, v) { try { localStorage.setItem('fw.' + k, JSON.stringify(v)); } catch (e) {} },
  del(k) { try { localStorage.removeItem('fw.' + k); } catch (e) {} }
};

function toast(msg, type = 'ok') {
  const el = document.createElement('div');
  el.className = 'toast' + (type === 'err' ? ' err' : '');
  el.innerHTML = `<i data-lucide="${type === 'err' ? 'circle-alert' : 'circle-check'}"></i><span>${esc(msg)}</span>`;
  $('#toasts').appendChild(el);
  icons();
  setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 350); }, 3200);
}

/* Aksiyonlu bildirim (ör. "YouTube'da aç") */
function toastAction(msg, label, fn, type = 'err') {
  const el = document.createElement('div');
  el.className = 'toast with-action' + (type === 'err' ? ' err' : '');
  el.innerHTML = `<i data-lucide="${type === 'err' ? 'triangle-alert' : 'circle-check'}"></i><span>${esc(msg)}</span>
    <button class="btn btn-ghost sm toast-action">${esc(label)}</button>`;
  const btn = el.querySelector('.toast-action');
  if (btn) btn.addEventListener('click', () => { el.remove(); try { fn(); } catch (e) {} });
  $('#toasts').appendChild(el);
  icons();
  setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 350); }, 7000);
}

/* ------------------------------ 1. Durum -------------------------------- */
const state = {
  view: 'discover',
  queue: [],            // çalma listesi (hibrit: youtube + local)
  index: -1,
  playing: false,
  shuffle: false,
  repeat: 'off',        // off | all | one
  volume: 80,
  muted: false,
  theme: 'neon',
  library: [],          // IndexedDB yerel dosyalar
  offline: [],          // IndexedDB: indirilmiş YouTube sesleri (offlineOf: 'yt:…')
  saved: [],            // kütüphaneye kaydedilen YouTube parçaları
  playlists: [],        // çoklu çalma listeleri: {id, name, createdAt, items:[]}
  activePlaylist: null, // açık liste detayı
  srcList: null,        // çalan kuyruğun geldiği liste {id, remote} — tam ekran paneli bunu açar
  libFilter: 'all',     // all | youtube | local
  libItems: [],         // ekrandaki kütüphane satırları
  plItems: [],          // ekrandaki liste detayı satırları
  remotePlaylists: [],  // Connect: karşı cihazın listeleri — YALNIZ bellekte (diske yazılmaz)
  remotePl: null,       // açık uzak liste kimliği (bellek)
  query: '',
  results: [],
  paired: false,
  master: 'host', // Connect: oynatma yetkisi ('host' | 'guest')
  likes: [],            // beğenilen parçalar (fw.likes)
  recent: [],           // son çalınanlar (fw.recent)
  downloads: [],        // indirilen parçalar (fw.downloads)
  likedItems: [],       // ekrandaki beğeni satırları
  dlItems: [],           // ekrandaki indirme satırları  recentItems: [],        // ekrandaki son çalınan satırlar
  selMode: false,         // çoklu seçim modu açık mı
  selView: null,          // seçim hangi görünümde (library/liked/…/discover)
  sel: new Map()          // seçili parçalar: key → track
};

const getKey = () => store.get('ytKey', '') || '';

/* ------------------- Kütüphane & çalma listeleri ------------------- */
const uid = () => 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

/* Küçük/taşınabilir kayıt (blob içermez, JSON'a uygun) */
function cleanTrack(t) {
  const o = {
    key: t.key || (t.videoId ? 'yt:' + t.videoId : t.id ? 'local:' + t.id : 'k:' + Math.random().toString(36).slice(2)),
    source: t.source === 'local' ? 'local' : 'youtube',
    title: t.title || 'Bilinmeyen parça',
    artist: t.artist || 'Bilinmeyen sanatçı',
    duration: +t.duration || 0
  };
  if (o.source === 'youtube') { o.videoId = t.videoId; o.thumb = t.thumb || (t.videoId ? `https://i.ytimg.com/vi/${t.videoId}/mqdefault.jpg` : ''); o.album = t.album || ''; }
  else {
    o.id = t.id; o.name = t.name || ''; o.type = t.type || '';
    o.size = +t.size || 0;
    if (t.fp) o.fp = t.fp;   // söz eşleştirme parmak izi korunur
  }
  return o;
}

const allLibrary = () => state.saved.concat(state.library.map(r => Object.assign({ source: 'local', key: 'local:' + r.id }, r)));
const findLibraryTrack = key => allLibrary().find(t => t.key === key) || null;
function saveLibrary() { store.set('saved', state.saved); }
function savePlaylists() { store.set('playlists', state.playlists); }
function saveLikes() { store.set('likes', state.likes); }
function saveRecent() { store.set('recent', state.recent); }
function saveDownloads() { store.set('downloads', state.downloads); }

/* Depodan gelen yerel kayıt: IndexedDB'deki hâliyle eşleştir, dosya silindiyse işaretle */
function hydrate(t) {
  if (!t || t.source !== 'local') return t;
  const rec = state.library.find(r => r.id === t.id);
  return rec ? Object.assign({}, t, rec) : Object.assign({}, t, { missing: true });
}

/* --- Offline ses kayıtları (gerçek çevrimdışı oynatma) -------------------
   İndirilen YouTube sesi hem cihaza iner (<a download>) hem de IndexedDB'ye
   blob olarak yazılır. Böylece internet olmadan da çalar. Yerel dosyalarla
   aynı 'files' deposu kullanılır; kayıtları `offlineOf` alanı ayırır. */
const OFFLINE_MAX = 120;          // aynı anda tutulabilecek offline kayıt
const offlineRec = t => (t && t.source === 'youtube')
  ? state.offline.find(r => r.offlineOf === t.key) || null : null;
const offlineBytes = () => state.offline.reduce((a, r) => a + (+r.size || 0), 0);

function offlineUrlFor(t) {
  if (!t || t.source !== 'youtube') return '';
  const rec = offlineRec(t);
  if (!rec || !rec.blob) return '';
  if (objUrls.has(rec.id)) return objUrls.get(rec.id);
  const u = URL.createObjectURL(rec.blob);
  objUrls.set(rec.id, u);
  return u;
}

/* İndirilen sesi IndexedDB'ye yaz (varsa eskisinin yerine) */
async function saveOfflineCopy(t, blob, ext) {
  if (!t || !blob || !blob.size) return null;
  const prev = offlineRec(t);
  if (prev) {
    if (objUrls.has(prev.id)) { URL.revokeObjectURL(objUrls.get(prev.id)); objUrls.delete(prev.id); }
    await DB.del(prev.id).catch(() => {});
  }
  const id = 'o' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const rec = {
    id, key: 'local:' + id, source: 'local', offlineOf: t.key,
    title: t.title, artist: t.artist, duration: +t.duration || 0,
    name: safeFileName(t.title) + '.' + (ext === 'weba' ? 'webm' : 'm4a'),
    type: blob.type || 'audio/mp4', size: blob.size, addedAt: Date.now(),
    blob, coverScanned: true
  };
  try {
    await DB.put(rec);
  } catch (e) {
    /* Kota dolu: en eski offline kopyaları düşürüp bir kez daha dene.
       Kullanıcıya "indirildi" deyip arkada sessizce kaybetmek yerine ya
       gerçekten yazarız ya da quota işaretli hata döneriz. */
    const isQuota = e && (e.name === 'QuotaExceededError' || /quota/i.test(String(e.message || '')));
    if (!isQuota) throw e;
    let guard = 0;
    while (state.offline.length && guard++ < 40) {
      const oldest = state.offline.slice().sort((a, b) => (a.addedAt || 0) - (b.addedAt || 0))[0];
      if (!oldest) break;
      if (objUrls.has(oldest.id)) { URL.revokeObjectURL(objUrls.get(oldest.id)); objUrls.delete(oldest.id); }
      state.offline = state.offline.filter(r => r !== oldest);
      await DB.del(oldest.id).catch(() => {});
    }
    try { await DB.put(rec); }
    catch (e2) {
      const err = new Error('QUOTA');
      err.quota = true;
      throw err;
    }
  }
  state.offline = state.offline.filter(r => r.offlineOf !== t.key).concat(rec);
  await pruneOffline();
  return rec;
}

/* Offline kaydı (blob'uyla birlikte) sil — İndirilenler'den kaldırınca çağrılır */
async function dropOffline(ytKey) {
  const rec = state.offline.find(r => r.offlineOf === ytKey);
  if (!rec) return false;
  if (objUrls.has(rec.id)) { URL.revokeObjectURL(objUrls.get(rec.id)); objUrls.delete(rec.id); }
  state.offline = state.offline.filter(r => r !== rec);
  await DB.del(rec.id).catch(() => {});
  return true;
}

/* 120 kayıt sınırı: en eski offline blob'lar düşer (metadata listede kalır) */
async function pruneOffline(limit = OFFLINE_MAX) {
  if (state.offline.length <= limit) return 0;
  const drop = state.offline.slice().sort((a, b) => (a.addedAt || 0) - (b.addedAt || 0))
    .slice(0, state.offline.length - limit);
  for (const r of drop) {
    if (objUrls.has(r.id)) { URL.revokeObjectURL(objUrls.get(r.id)); objUrls.delete(r.id); }
    await DB.del(r.id).catch(() => {});
  }
  const ids = new Set(drop.map(r => r.id));
  state.offline = state.offline.filter(r => !ids.has(r.id));
  return drop.length;
}

/* İndirilenler görünümünün özeti: süre + offline boyut + cihaz kotası */
function sizeLabel(b) {
  b = +b || 0;
  if (b >= 1073741824) return (b / 1073741824).toFixed(1).replace('.', ',') + ' GB';
  if (b >= 1048576) return Math.round(b / 1048576) + ' MB';
  return Math.max(0, Math.round(b / 1024)) + ' kB';
}
function updateOfflineSummary() {
  const el = $('#dl-summary');
  if (!el) return;
  const items = state.dlItems || [];
  const dur = items.reduce((a, t) => a + (t.duration || 0), 0);
  let txt = `${items.length} parça · ${fmt(dur)}`;
  if (state.offline.length) txt += ` · ${state.offline.length} offline (${sizeLabel(offlineBytes())})`;
  el.textContent = txt;
  const st = $('#dl-store');
  if (!st) return;
  const fallback = () => { st.textContent = state.offline.length ? `cihazda ${sizeLabel(offlineBytes())}` : ''; };
  try {
    if (!navigator.storage || !navigator.storage.estimate) { fallback(); return; }
    navigator.storage.estimate().then(e => {
      if (e && e.quota) st.textContent = `cihaz: ${sizeLabel(e.usage || offlineBytes())} / ${sizeLabel(e.quota)}`;
      else fallback();
    }).catch(fallback);
  } catch (e) { fallback(); }
}

/* --- Depolama güvencesi -------------------------------------------------
   `persist()` tarayıcıya "bu veriyi yer açmak için kendiliğinden silme"
   der. İzin verilmezse uygulama çalışmaya devam eder; yalnız kota baskısı
   altında offline kayıtlar düşebilir. */
let storagePersistState = 'unknown';      // granted | denied | unsupported | unknown
const PERSIST_ASKED_KEY = 'storagePersistAsked';

function storageHeadroom() {
  if (!navigator.storage || !navigator.storage.estimate) return Promise.resolve(null);
  return navigator.storage.estimate().then(e => {
    if (!e || !e.quota) return null;
    const usage = +e.usage || 0, quota = +e.quota || 0;
    return { usage, quota, free: Math.max(0, quota - usage) };
  }).catch(() => null);
}

function renderStoragePersistNote(est) {
  const el = $('#dl-storage-note');
  if (!el) return;
  const stateTxt = storagePersistState === 'granted' ? 'kalıcı depolama açık'
    : storagePersistState === 'denied' ? 'kalıcı depolama kapalı — tarayıcı silebilir'
    : storagePersistState === 'unsupported' ? 'tarayıcı kalıcı depolamayı desteklemiyor'
    : 'kontrol ediliyor…';
  el.textContent = (est && est.quota
    ? `cihaz: ${sizeLabel(est.usage || offlineBytes())} / ${sizeLabel(est.quota)} · `
    : '') + stateTxt;
  el.title = 'İndirilen sesler IndexedDB’de tutulur; kalıcı depolama bu verinin tarayıcı tarafından kendiliğinden silinmesini engeller.';
}

async function requestPersistentStorage(ask) {
  if (!navigator.storage || !navigator.storage.persist) {
    storagePersistState = 'unsupported';
    renderStoragePersistNote();
    if (ask) toast('Bu tarayıcı kalıcı depolama iznini desteklemiyor', 'err');
    return false;
  }
  try {
    if (!ask) {
      if (navigator.storage.persisted) {
        storagePersistState = (await navigator.storage.persisted()) ? 'granted' : 'denied';
      }
      renderStoragePersistNote();
      /* İlk açılışta sessizce bir kez iste: tarayıcı jest beklemiyorsa verir,
         beklemiyorsa reddeder ve kullanıcı düğmeyle tekrar deneyebilir. */
      if (storagePersistState !== 'granted' && !store.get(PERSIST_ASKED_KEY, false)) {
        store.set(PERSIST_ASKED_KEY, true);
        try { await navigator.storage.persist(); } catch (e) {}
        if (navigator.storage.persisted) {
          storagePersistState = (await navigator.storage.persisted()) ? 'granted' : 'denied';
        }
        if (storagePersistState !== 'granted') storagePersistState = 'denied';
      }
      /* Daha önce sorulmuş ve izin verilmemişse de durum "kapalı" olmalı —
         arayüzde sonsuz "kontrol ediliyor…" kalmasın. */
      if (storagePersistState !== 'granted') storagePersistState = 'denied';
      renderStoragePersistNote(await storageHeadroom());
      return storagePersistState === 'granted';
    }
    storagePersistState = (await navigator.storage.persist()) ? 'granted' : 'denied';
  } catch (e) {
    storagePersistState = 'denied';
  }
  renderStoragePersistNote(await storageHeadroom());
  if (ask) {
    toast(storagePersistState === 'granted'
      ? 'Kalıcı depolama açıldı — tarayıcı indirilenleri kendiliğinden silmez'
      : 'Kalıcı depolama verilmedi — tarayıcı yer açmak için silebilir',
      storagePersistState === 'granted' ? 'ok' : 'err');
  }
  return storagePersistState === 'granted';
}

/* İndirme öncesi boş alan kontrolü: sessizce yarıda kalmak yerine sor */
async function ensureFreeSpace(bytes, label) {
  const h = await storageHeadroom();
  if (!h || !(bytes > 0)) return { ok: true, headroom: h };
  if (h.free > bytes * 1.15) return { ok: true, headroom: h };
  const ok = await confirmDialog({
    title: 'Yer yeterli olmayabilir',
    text: `${label || 'İndirme'} için yaklaşık ${sizeLabel(bytes)} gerekiyor; cihazda ${sizeLabel(h.free)} boş görünüyor. Devam edilsin mi?`,
    ok: 'Devam et'
  });
  return { ok, headroom: h };
}

/* Aynı görünümlerdeki satır dizileri (tıklama indekslerini korur) */
const ctxList = ctx => ctx === 'library' ? state.libItems
  : ctx === 'liked' ? state.likedItems
    : ctx === 'downloads' ? state.dlItems
      : ctx === 'recent' ? state.recentItems
        : state.plItems;
const findPlaylist = id => state.playlists.find(p => p.id === id) || null;

/* --- Liste onarımı: "hayalet" kayıtlar ------------------------------------
   Eski kayıtlarda/aktarımlarda liste dizisine parça objesi yerine yalnız
   anahtar (key) ya da eksik alanlı bir nesne yazılabiliyordu. Böyle bir öğe
   satır olarak çizilemiyor (parça detayı yok) ama "zaten ekli" kontrolünü
   tetikliyordu. Liste açılmadan önce her öğe ana havuzdan (kütüphane,
   beğeni, indirme, geçmiş, sıra) tamamlanır; hiçbir yerde bulunamayan
   kayıt düşürülür. */
function trackFromKey(key) {
  if (!key) return null;
  if (key.indexOf('local:') === 0) {
    const rec = state.library.find(r => 'local:' + r.id === key);
    return rec ? Object.assign({ source: 'local', key }, rec) : null;
  }
  const pool = [
    ...(state.saved || []),
    ...(state.likes || []),
    ...(state.downloads || []),
    ...(state.recent || []),
    ...(state.queue || [])
  ];
  return pool.find(x => x && x.key === key)
    || CURATED.find(x => x.key === key)
    || null;
}

/* Anahtar/eksik nesne → oynatılabilir tam parça (bulunamazsa null) */
function completeTrack(t) {
  if (!t) return null;
  const raw = typeof t === 'string' ? { key: t } : t;
  if (!raw || !raw.key) return null;
  const full = (raw.title && raw.source) ? raw : trackFromKey(raw.key);
  if (!full) return null;
  const merged = Object.assign({}, full, raw, { key: raw.key });
  if (!merged.title || !merged.source) return null;
  if (merged.source === 'youtube' && !merged.videoId) return null;
  if (merged.source === 'local' && !merged.id) return null;
  return merged.source === 'local' ? hydrate(cleanTrack(merged)) : cleanTrack(merged);
}

/* Listeyi yerinde onarır; değişiklik olduysa true döner (çağıran kaydeder) */
function repairPlaylist(p) {
  if (!p) return false;
  if (!Array.isArray(p.items)) { p.items = []; return true; }
  let changed = false;
  const seen = new Set();
  const out = [];
  p.items.forEach(it => {
    const full = completeTrack(it);
    if (!full || seen.has(full.key)) { changed = true; return; }
    seen.add(full.key);
    if (typeof it === 'string' || !it.title || !it.source
      || (full.source === 'youtube' && !it.videoId)
      || (full.source === 'local' && !it.id)) changed = true;
    out.push(cleanTrack(full));
  });
  p.items = out;
  return changed;
}

/* Listeye eklenen parça ÖNCE ana havuza (kütüphane) yazılır: liste bundan
   sonra tam parça kaydı taşır ve her görünümde çözülebilir. */
function ensurePlaylistTrack(t) {
  const full = completeTrack(t);
  if (!full) return null;
  if (full.source === 'youtube' && !state.saved.some(x => x.key === full.key)) {
    state.saved.unshift(cleanTrack(full));
    saveLibrary();
    renderLibrary();          // sayaç ve (görünümdeyse) satırlar taze kalsın
  }
  return cleanTrack(full);
}

function addToLibrary(track) {
  if (!track) return;
  if (track.source === 'local') { toast('Yerel dosyalar zaten kütüphanede'); return; }
  if (state.saved.some(t => t.key === track.key)) { toast('Bu parça zaten kütüphanede'); return; }
  state.saved.unshift(cleanTrack(track));
  saveLibrary(); renderLibrary();
  toast(`“${track.title}” kütüphaneye eklendi`);
}

function createPlaylist(name) {
  const p = { id: uid(), name: (name || '').trim() || 'Yeni liste', createdAt: Date.now(), items: [] };
  state.playlists.unshift(p);
  savePlaylists(); renderPlaylists();
  return p;
}

function renamePlaylist(id, name) {
  const p = findPlaylist(id); if (!p) return;
  const v = (name || '').trim(); if (!v) return;
  p.name = v; savePlaylists(); renderPlaylists();   // renderPlaylists liste detayını da tazeler
  toast('Liste yeniden adlandırıldı');
}

function deletePlaylist(id) {
  const i = state.playlists.findIndex(p => p.id === id); if (i < 0) return;
  const [p] = state.playlists.splice(i, 1);
  if (state.activePlaylist === id) closePlaylist(true);
  savePlaylists(); renderPlaylists();
  toast(`“${p.name}” silindi`);
}

function playPlaylist(p) {
  if (!p || !p.items.length) { toast('Liste boş', 'err'); return; }
  playTrack(p.items[0], p.items.slice());
  toast(`“${p.name}” oynatılıyor`);
}

function openOnYouTube(track) {
  const t = track || current();
  if (!t || t.source !== 'youtube' || !t.videoId) { toast('Bu parça YouTube kaynaklı değil', 'err'); return; }
  window.open('https://www.youtube.com/watch?v=' + t.videoId, '_blank', 'noopener');
}

/* Önerilen kısa liste — API anahtarı olmadan da Keşfet'i çalışır tutar */
/* Not: Bu parçalar gömme (embed) izni olan, bu bölgede oynatılabilen
   videolardan seçildi; tıklanan kart gerçekten o kartı çalar. */
const CURATED = [
  { key: 'yt:60ItHLz5WEA', source: 'youtube', videoId: '60ItHLz5WEA', title: 'Faded', artist: 'Alan Walker', duration: 212, thumb: 'https://i.ytimg.com/vi/60ItHLz5WEA/mqdefault.jpg' },
  { key: 'yt:1-xGerv5FOk', source: 'youtube', videoId: '1-xGerv5FOk', title: 'Alone', artist: 'Alan Walker', duration: 163, thumb: 'https://i.ytimg.com/vi/1-xGerv5FOk/mqdefault.jpg' },
  { key: 'yt:HhjHYkPQ8F0', source: 'youtube', videoId: 'HhjHYkPQ8F0', title: 'Alone, Pt. II', artist: 'Alan Walker & Ava Max', duration: 245, thumb: 'https://i.ytimg.com/vi/HhjHYkPQ8F0/mqdefault.jpg' },
  { key: 'yt:n8X9_MgEdCg', source: 'youtube', videoId: 'n8X9_MgEdCg', title: 'Unity', artist: 'TheFatRat', duration: 249, thumb: 'https://i.ytimg.com/vi/n8X9_MgEdCg/mqdefault.jpg' },
  { key: 'yt:K4DyBUG242c', source: 'youtube', videoId: 'K4DyBUG242c', title: 'On & On', artist: 'Cartoon feat. Daniel Levi', duration: 208, thumb: 'https://i.ytimg.com/vi/K4DyBUG242c/mqdefault.jpg' },
  { key: 'yt:TW9d8vYrVFQ', source: 'youtube', videoId: 'TW9d8vYrVFQ', title: 'Sky High', artist: 'Elektronomia', duration: 238, thumb: 'https://i.ytimg.com/vi/TW9d8vYrVFQ/mqdefault.jpg' },
  { key: 'yt:F61_s-NK9m8', source: 'youtube', videoId: 'F61_s-NK9m8', title: 'Dreams pt. II', artist: 'Lost Sky feat. Sara Skinner', duration: 215, thumb: 'https://i.ytimg.com/vi/F61_s-NK9m8/mqdefault.jpg' },
  { key: 'yt:Y1Z3Q3O7IRE', source: 'youtube', videoId: 'Y1Z3Q3O7IRE', title: 'Hope', artist: 'Tobu', duration: 288, thumb: 'https://i.ytimg.com/vi/Y1Z3Q3O7IRE/mqdefault.jpg' },
  { key: 'yt:JGwWNGJdvx8', source: 'youtube', videoId: 'JGwWNGJdvx8', title: 'Shape of You', artist: 'Ed Sheeran', duration: 264, thumb: 'https://i.ytimg.com/vi/JGwWNGJdvx8/mqdefault.jpg' },
  { key: 'yt:RgKAFK5djSk', source: 'youtube', videoId: 'RgKAFK5djSk', title: 'See You Again', artist: 'Wiz Khalifa ft. Charlie Puth', duration: 237, thumb: 'https://i.ytimg.com/vi/RgKAFK5djSk/mqdefault.jpg' },
  { key: 'yt:2vjPBrBU-TM', source: 'youtube', videoId: '2vjPBrBU-TM', title: 'Chandelier', artist: 'Sia', duration: 236, thumb: 'https://i.ytimg.com/vi/2vjPBrBU-TM/mqdefault.jpg' },
  { key: 'yt:OPf0YbXqDm0', source: 'youtube', videoId: 'OPf0YbXqDm0', title: 'Uptown Funk', artist: 'Mark Ronson ft. Bruno Mars', duration: 270, thumb: 'https://i.ytimg.com/vi/OPf0YbXqDm0/mqdefault.jpg' },
  { key: 'yt:YQHsXMglC9A', source: 'youtube', videoId: 'YQHsXMglC9A', title: 'Hello', artist: 'Adele', duration: 367, thumb: 'https://i.ytimg.com/vi/YQHsXMglC9A/mqdefault.jpg' },
  { key: 'yt:CevxZvSJLk8', source: 'youtube', videoId: 'CevxZvSJLk8', title: 'Roar', artist: 'Katy Perry', duration: 229, thumb: 'https://i.ytimg.com/vi/CevxZvSJLk8/mqdefault.jpg' },
  { key: 'yt:09R8_2nJtjg', source: 'youtube', videoId: '09R8_2nJtjg', title: 'Sugar', artist: 'Maroon 5', duration: 235, thumb: 'https://i.ytimg.com/vi/09R8_2nJtjg/mqdefault.jpg' },
  { key: 'yt:lp-EO5I60KA', source: 'youtube', videoId: 'lp-EO5I60KA', title: 'Thinking Out Loud', artist: 'Ed Sheeran', duration: 281, thumb: 'https://i.ytimg.com/vi/lp-EO5I60KA/mqdefault.jpg' },
  { key: 'yt:hT_nvWreIhg', source: 'youtube', videoId: 'hT_nvWreIhg', title: 'Counting Stars', artist: 'OneRepublic', duration: 282, thumb: 'https://i.ytimg.com/vi/hT_nvWreIhg/mqdefault.jpg' },
  { key: 'yt:fJ9rUzIMcZQ', source: 'youtube', videoId: 'fJ9rUzIMcZQ', title: 'Bohemian Rhapsody', artist: 'Queen', duration: 355, thumb: 'https://i.ytimg.com/vi/fJ9rUzIMcZQ/mqdefault.jpg' },
  { key: 'yt:kJQP7kiw5Fk', source: 'youtube', videoId: 'kJQP7kiw5Fk', title: 'Despacito', artist: 'Luis Fonsi ft. Daddy Yankee', duration: 282, thumb: 'https://i.ytimg.com/vi/kJQP7kiw5Fk/mqdefault.jpg' },
  { key: 'yt:9bZkp7q19f0', source: 'youtube', videoId: '9bZkp7q19f0', title: 'Gangnam Style', artist: 'PSY', duration: 253, thumb: 'https://i.ytimg.com/vi/9bZkp7q19f0/mqdefault.jpg' }
];

/* ----------------------------- 2. IndexedDB ----------------------------- */
const DB = {
  _db: null,
  _open() {
    return new Promise((res, rej) => {
      const r = indexedDB.open('fadewave', 3);
      r.onupgradeneeded = () => {
        const db = r.result;
        if (!db.objectStoreNames.contains('files')) db.createObjectStore('files', { keyPath: 'id' });
        /* yerel dosyalara eşlenmiş sözler: anahtar = dosya parmak izi */
        if (!db.objectStoreNames.contains('lyrics')) db.createObjectStore('lyrics');
        /* küçük anahtar/değer kayıtları: seçili indirme klasörü tutamacı vb. */
        if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
      };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
  },
  async _conn() { if (!this._db) this._db = await this._open(); return this._db; },
  async _tx(mode, fn, name = 'files') {
    const db = await this._conn();
    return new Promise((res, rej) => {
      const t = db.transaction(name, mode);
      const out = fn(t.objectStore(name));
      t.oncomplete = () => res(out && out.result !== undefined ? out.result : out);
      t.onerror = () => rej(t.error);
      t.onabort = () => rej(t.error);
    });
  },
  put(rec) { return this._tx('readwrite', st => st.put(rec)); },
  del(id) { return this._tx('readwrite', st => st.delete(id)); },
  clear() { return this._tx('readwrite', st => st.clear()); },
  async all() {
    const db = await this._conn();
    return new Promise((res, rej) => {
      const r = db.transaction('files').objectStore('files').getAll();
      r.onsuccess = () => res(r.result || []);
      r.onerror = () => rej(r.error);
    });
  },

  /* ---- anahtar/değer (kv): indirme klasörü tutamacı, küçük kalıcı değerler ---- */
  kvPut(key, val) { return this._tx('readwrite', st => st.put(val, key), 'kv'); },
  async kvGet(key) {
    try {
      const db = await this._conn();
      return await new Promise(res => {
        const r = db.transaction('kv').objectStore('kv').get(key);
        r.onsuccess = () => res(r.result === undefined ? null : r.result);
        r.onerror = () => res(null);
      });
    } catch (e) { return null; }
  },
  kvDel(key) { return this._tx('readwrite', st => st.delete(key), 'kv'); },

  /* ---- kayıtlı sözler (dosya parmak izi → söz) ---- */
  lyrPut(key, rec) {
    return this._tx('readwrite', st => st.put(Object.assign({}, rec, { key, savedAt: Date.now() }), key), 'lyrics');
  },
  async lyrGet(key) {
    if (!key) return null;
    try {
      const db = await this._conn();
      return await new Promise(res => {
        const r = db.transaction('lyrics').objectStore('lyrics').get(key);
        r.onsuccess = () => res(r.result || null);
        r.onerror = () => res(null);
      });
    } catch (e) { return null; }
  },
  lyrDel(key) { return this._tx('readwrite', st => st.delete(key), 'lyrics'); }
};

/* Yerel dosya için eşleştirme anahtarı: dosya adı + boyut (basit parmak izi).
   Aynı dosya tekrar yüklendiğinde aynı anahtar üretilir → sözler otomatik gelir. */
const fileFp = f => (f && (f.name || f.title)) ? `${f.name || f.title}::${f.size || 0}` : '';
const trackFp = t => (t && t.fp) ? t.fp : (t && t.name && t.size ? `${t.name}::${t.size}` : '');



/* ----------------------- Kapak görselleri: tembel yükleme -----------------
   Kapak URL'leri yalnız görünür alana yaklaşınca indirilir; görseller
   decoding="async" ile ana iş parçacığını bloklamadan çözülür. Şablonlar
   data-src yazar, aşağıdaki MutationObserver yeni eklenen görselleri
   kendiliğinden yakalar (her render fonksiyonuna ayrı çağrı gerekmez). */
const IMG_PH = 'data:image/svg+xml;charset=utf-8,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22/%3E';
const COVER_MARGIN = 300;
let coverIOHealthy = false;      // IO gerçekten geri çağrı üretti mi?
let coverFallbackOn = false;     // IO çalışmıyorsa konum tabanlı yükleme

function loadCover(img) {
  const src = img.getAttribute('data-src');
  if (!src) return;
  img.src = src;
  img.removeAttribute('data-src');
}

const coverIO = ('IntersectionObserver' in window)
  ? new IntersectionObserver(entries => {
    coverIOHealthy = true;
    entries.forEach(en => {
      if (!en.isIntersecting) return;
      loadCover(en.target);
      coverIO.unobserve(en.target);
    });
  }, { rootMargin: COVER_MARGIN + 'px 0px' })
  : null;

/* IO'nun susmadığı ortamlar (arka plan sekmesi, bazı gömülü görünümler)
   için görünür alana yakın kapakları konuma göre yükleyen yedek yol. */
function loadNearbyCovers() {
  const h = window.innerHeight || 800;
  document.querySelectorAll('img[data-src]').forEach(img => {
    const r = img.getBoundingClientRect();
    if (r.bottom > -COVER_MARGIN && r.top < h + COVER_MARGIN) loadCover(img);
  });
}

function enableCoverFallback() {
  if (coverFallbackOn) return;
  coverFallbackOn = true;
  let queued = false;
  const run = () => {
    queued = false;
    loadNearbyCovers();
  };
  const schedule = () => {
    if (queued) return;
    queued = true;
    (window.requestAnimationFrame || setTimeout)(run);
  };
  window.addEventListener('scroll', schedule, { passive: true });
  window.addEventListener('resize', schedule, { passive: true });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) run(); });
  run();
}

function observeCovers(root) {
  const scope = (root && root.querySelectorAll) ? root : document;
  scope.querySelectorAll('img[data-src]').forEach(img => {
    if (coverIO && !coverFallbackOn) coverIO.observe(img);
    else loadCover(img);
  });
}

/* 1.5 sn içinde hiç geri çağrı gelmediyse IO'ya güvenmeyi bırak. */
setTimeout(() => {
  if (!coverIOHealthy) enableCoverFallback();
}, 1500);

if ('IntersectionObserver' in window) {
  new MutationObserver(muts => {
    muts.forEach(m => m.addedNodes.forEach(n => {
      if (n.nodeType !== 1) return;
      if (n.matches && n.matches('img[data-src]')) coverIO.observe(n);
      else if (n.querySelectorAll) observeCovers(n);
    }));
  }).observe(document.documentElement, { childList: true, subtree: true });
}
