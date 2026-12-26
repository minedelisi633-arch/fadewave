/* FadeWave — 02-youtube.js
   YouTube Data API + liste içe aktarma
   app.js'ten bölündü; dosya sırası index.html'deki script sırasıdır (paylaşılan global kapsam). */

/* ---------------------------- 3. YouTube API ---------------------------- */
const isoToSec = iso => {
  const m = /^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(iso || '');
  if (!m) return 0;
  return (+(m[1] || 0)) * 3600 + (+(m[2] || 0)) * 60 + (+(m[3] || 0));
};

/* ---------------------- Başlık temizleme (söz araması) -------------------
   YouTube başlıkları ve indirilen dosya adları söz araması için gürültülü.
   Tek bir katman bunları temizler; YouTube eşleştirmesi, yerel dosyalar ve
   elle arama modalı aynı fonksiyonları kullanır:
     "comfort song 4 u (official visualizer)"    → "comfort song 4 u"
     "The Kid LAROI SAME THING Official Video"   → "SAME THING"
     "01 - Ariana Grande - positions [320kbps]"  → "positions"
   Kural: parantez/köşeli parantez içi tamamen gürültüyse atılır; sondaki
   çıplak gürültü sözcükleri (official video, lyrics, visualizer…) ayraçlı ya
   da ayraçsız olsa da kırpılır — geriye en az bir anlamlı sözcük kalmalı. */
const NOISE_HINT = /(?:official|visuali[sz]er|lyric|audio|video|remaster|explicit|clean|slowed|sped\s*up|nightcore|instrumental|karaoke|remix|\bhd\b|\bhq\b|\b4k\b|\b8k\b|\d{3,4}p|kbps|full\s*song|free\s*download)/i;
const NOISE_YEAR = /^(?:19|20)\d{2}$/;
const TRAIL_NOISE = /(?:^|[\s\-–—|·:,])+(?:official(?:\s*(?:music\s*)?(?:video|audio|visuali[sz]er|lyrics?))?|visuali[sz]er|lyric\s*video|lyrics?|music\s*video|audio(?:\s*only)?|hd|hq|4k|8k|1080p|720p|480p|remaster(?:ed)?(?:\s*\d{4})?|explicit|uncensored|clean|slowed(?:\s*\+\s*reverb)?|sped\s*up|nightcore|instrumental|karaoke|remix|full\s*song|\d{2,3}\s*kbps)\s*$/i;
const LEAD_TRACKNO = /^\s*(?:[[(]\s*\d{1,3}\s*[\])]|\d{1,3}\s*[.)\-–—:])\s*/;

const titleKey = s => String(s || '').toLowerCase().replace(/[^a-z0-9çğıöşü]+/g, ' ').trim();

function stripNoiseBrackets(s) {
  let out = String(s || ''), prev;
  const drop = inner => (NOISE_HINT.test(inner) || NOISE_YEAR.test(inner.trim())) ? ' ' : null;
  do {
    prev = out;
    /* her ayraç türü KENDİ eşiyle eşleşir: "(feat. X) [Official Video]"
       içindeki feat grubu, köşeli parantez yüzünden yanlış kırpılmasın. */
    out = out.replace(/\(([^()]{0,90})\)/g, (m, i) => drop(i) ?? m)
      .replace(/\[([^\[\]]{0,90})\]/g, (m, i) => drop(i) ?? m)
      .replace(/\{([^{}]{0,90})\}/g, (m, i) => drop(i) ?? m);
  } while (out !== prev);
  return out;
}

function stripTrailingNoise(s) {
  let out = String(s || '');
  for (let i = 0; i < 8; i++) {
    const next = out.replace(TRAIL_NOISE, '').replace(/^[\s\-–—|·:,]+|[\s\-–—|·:,]+$/g, '').trim();
    if (next === out || !titleKey(next)) break;      // tüm başlık gürültüyse dokunma
    out = next;
  }
  return out;
}

function cleanTitle(raw) {
  let s = String(raw || '');
  if (!s.trim()) return '';
  s = s.replace(/%20/g, ' ').replace(/[_\u00a0]+/g, ' ');
  s = stripNoiseBrackets(s);
  s = s.replace(LEAD_TRACKNO, ' ');
  s = stripTrailingNoise(s);
  /* uçlardaki ayraç/noktalama kırpılır; parantez BURADA atılmaz —
     "(feat. X)" gibi anlamlı grupların kapanışı bozulmasın */
  s = s.replace(/\s{2,}/g, ' ')
    .replace(/^[\s.,;:'"“”‘’\-–—|·]+|[\s.,;:'"“”‘’\-–—|·]+$/g, '')
    .trim();
  return s;
}

/* "The Kid LAROI SAME THING" + kanal "The Kid LAROI" → "SAME THING" */
function stripArtistPrefix(title, artist) {
  const t = String(title || '').trim(), a = String(artist || '').trim();
  if (!t || !a) return t;
  const esc = a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/[\s_-]+/g, '[\\s_\\-]+');
  let re;
  try { re = new RegExp('^\\s*' + esc + '\\s*[-–—|:·,]?\\s+', 'i'); } catch (e) { return t; }
  const m = re.exec(t);
  if (!m || m[0].length >= t.length) return t;
  const rest = t.slice(m[0].length).trim();
  return titleKey(rest) ? rest : t;
}

function splitTitle(raw, channel) {
  let artist = String(channel || '').replace(/\s*-\s*Topic$/i, '').replace(/\s*VEVO$/i, '').trim();
  let t = cleanTitle(raw);
  const m = /^(.+?)\s*[-–—|]\s+(.+)$/.exec(t);      // ilk ayraç: "Sol - Sağ"
  if (m) {
    const left = m[1].trim(), right = m[2].trim();
    if (titleKey(left) && titleKey(right)) {
      if (artist && titleKey(right) === titleKey(artist)) t = left;        // "Şarkı - Sanatçı"
      else if (artist && titleKey(left) === titleKey(artist)) t = right;   // "Sanatçı - Şarkı"
      else { artist = left; t = right; }                                   // kanal yoksa sol taraf sanatçı
    }
  }
  t = stripArtistPrefix(t, artist) || t;
  return { title: t || String(raw || '').trim() || 'Bilinmeyen parça', artist: artist || 'Bilinmeyen sanatçı' };
}

/* Gerçek video yükleyicisini seç.
   playlistItems.snippet.CHANNELTITLE → listenin SAHİBİdir (oturum kullanıcısı
   olabilir); videonun gerçek kanalı `videoOwnerChannelTitle` alanındadır ve
   videos.list → snippet.channelTitle da videonun kanalıdır. Bu yüzden sıra:
   videoOwnerChannelTitle → videos.list snippet.channelTitle → channelTitle. */
const GENERIC_CHANNEL = /^(various artists|unknown|bilinmeyen|topic|müzik|music)$/i;
function pickChannel(sn, detail) {
  sn = sn || {};
  const detSn = (detail && detail.snippet) || {};
  const cands = [sn.videoOwnerChannelTitle, detSn.channelTitle, sn.channelTitle,
                 detail && detail.uploader, sn.uploader];
  for (const c of cands) {
    const v = String(c || '').replace(/\s*-\s*Topic$/i, '').trim();
    if (v && !GENERIC_CHANNEL.test(v)) return v;
  }
  return '';
}
function toTrack(item, detail) {
  const sn = item.snippet || {};
  const vid = (item.id && item.id.videoId) || (detail && detail.id);
  if (!vid) return null;
  const channel = pickChannel(sn, detail);
  const { title, artist } = splitTitle(sn.title, channel);
  const dur = detail ? isoToSec(detail.contentDetails && detail.contentDetails.duration) : 0;
  return {
    key: 'yt:' + vid,
    source: 'youtube',
    videoId: vid,
    title, artist,
    album: channel || sn.channelTitle || '',
    duration: dur || 0,
    thumb: `https://i.ytimg.com/vi/${vid}/mqdefault.jpg`
  };
}

async function ytFetch(url) {
  const res = await fetch(url);
  if (!res.ok) {
    let msg = '';
    try { const j = await res.json(); msg = (j.error && j.error.message) || ''; } catch (e) {}
    const err = new Error(msg || 'YouTube API hatası');
    err.status = res.status;
    throw err;
  }
  return res.json();
}

async function ytSearch(q, max = 16) {
  const key = getKey();
  if (!key) { const e = new Error('NO_KEY'); e.code = 'NO_KEY'; throw e; }
  const s = await ytFetch('https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&videoEmbeddable=true&maxResults=' +
    max + '&q=' + encodeURIComponent(q) + '&key=' + encodeURIComponent(key));
  const ids = (s.items || []).map(i => i.id && i.id.videoId).filter(Boolean);
  if (!ids.length) return [];
  const d = await ytFetch('https://www.googleapis.com/youtube/v3/videos?part=contentDetails,snippet&id=' + ids.join(',') + '&key=' + encodeURIComponent(key));
  const byId = {};
  (d.items || []).forEach(it => { byId[it.id] = it; });
  return (s.items || []).map(i => toTrack(i, byId[(i.id || {}).videoId])).filter(Boolean);
}

const ytLinkRe = /(?:youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|embed\/)|youtu\.be\/)([\w-]{11})/;

/* Çalma listesi kimliği: playlist?list=ID | watch?v=…&list=ID | düz ID */
function parsePlaylistId(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  const m = s.match(/[?&]list=([\w-]{10,})/) || s.match(/^(playlist\/)?([\w-]{10,})$/);
  if (!m) return '';
  return m[1] || m[2] || '';
}

/* YouTube playlist → parça dizisi (pagination + süre için videos.list) */
async function ytPlaylistTracks(plId, maxItems = 150, onProgress) {
  const key = getKey();
  if (!key) { const e = new Error('NO_KEY'); e.code = 'NO_KEY'; throw e; }
  const items = [];
  let pageToken = '';
  let totalResults = 0;
  do {
    const url = 'https://www.googleapis.com/youtube/v3/playlistItems?part=contentDetails,snippet&playlistId=' +
      encodeURIComponent(plId) + '&maxResults=50' +
      (pageToken ? '&pageToken=' + encodeURIComponent(pageToken) : '') +
      '&key=' + encodeURIComponent(key);
    const d = await ytFetch(url);
    (d.items || []).forEach(it => items.push(it));
    if (!totalResults && d.pageInfo && d.pageInfo.totalResults) totalResults = d.pageInfo.totalResults;
    pageToken = d.nextPageToken || '';
    /* aşama 1: liste kimlikleri (toplam bilgisi varsa yüzdeli ilerleme) */
    if (onProgress) onProgress(items.length, 'pages', totalResults);
  } while (pageToken && items.length < maxItems);

  const seen = new Set();
  const ids = [];
  items.forEach(it => {
    const id = it.contentDetails && it.contentDetails.videoId;
    if (!id || seen.has(id)) return;                   // tekrar eden videoları atla
    seen.add(id);
    ids.push(id);
  });
  ids.length = Math.min(ids.length, maxItems);
  const tracks = [];
  for (let i = 0; i < ids.length; i += 50) {
    const batch = ids.slice(i, i + 50);
    const d = await ytFetch('https://www.googleapis.com/youtube/v3/videos?part=contentDetails,snippet&id=' +
      batch.join(',') + '&key=' + encodeURIComponent(key));
    const byId = {};
    (d.items || []).forEach(v => { byId[v.id] = v; });
    batch.forEach(id => {
      const it = items.find(x => x.contentDetails && x.contentDetails.videoId === id);
      const det = byId[id];
      if (!it || !det) return;                          // silinmiş/gizli video atlanır
      const sn = it.snippet || {};
      if (/^(deleted video|private video|unavailable video)$/i.test(sn.title || '')) return;
      const t = toTrack({ snippet: sn, id: { videoId: id } }, det);
      if (t) {
        tracks.push(t);
        if (onProgress) onProgress(tracks.length, 'details', ids.length);   // parça parça akıcı bar
      }
    });
    /* aşama 2: süre/snippet çözümü */
    if (onProgress) onProgress(tracks.length, 'details', ids.length);
  }
  return tracks;
}

/* Playlist'in görünen adı (modalda yeni liste adı olarak önerilir).
   playlistItems yanıtında liste başlığı YOK; tek ek istek playlists.list.
   Ad alınamazsa import akışı bozulmaz — boş döner. */
async function ytPlaylistTitle(plId) {
  const key = getKey();
  if (!key || !plId) return '';
  try {
    const d = await ytFetch('https://www.googleapis.com/youtube/v3/playlists?part=snippet&id=' +
      encodeURIComponent(plId) + '&key=' + encodeURIComponent(key));
    const sn = d && d.items && d.items[0] && d.items[0].snippet;
    return (sn && sn.title ? String(sn.title) : '').trim();
  } catch (e) {
    return '';                       // kota/izin hatası: öneri yok, işlev devam
  }
}

/* --- içe aktarma ilerleme çubuğu: % ve sayısal durum canlı güncellenir --- */
function ytImportProgress(pct, label) {
  const box = $('#yt-import-progress');
  if (!box) return;
  box.hidden = false;
  const p = clamp(Math.round(+pct || 0), 0, 100);
  const bar = $('#yt-imp-bar');
  if (bar) bar.style.width = p + '%';
  const pc = $('#yt-imp-pct');
  if (pc) pc.textContent = p + '%';
  const n = $('#yt-imp-n');
  if (n) n.textContent = label || '';
}
function ytImportProgressReset() {
  const box = $('#yt-import-progress');
  if (box) box.hidden = true;
  const bar = $('#yt-imp-bar');
  if (bar) bar.style.width = '0%';
}

/* ---------------- YouTube playlist içe aktarma (UI) ---------------- */
let ytImp = { tracks: [], sel: new Set(), busy: false, title: '' };   // title: playlist adı (yalnız playlist import'unda dolu)

function ytImportState(html, kind, compact) {
  const box = $('#yt-import-state');
  if (!box) return;
  if (!html) { box.hidden = true; box.innerHTML = ''; box.className = 'state-box'; return; }
  box.hidden = false;
  box.className = 'state-box' + (kind === 'err' ? ' err' : '') + (compact ? ' is-compact' : '');
  box.innerHTML = html;
  icons();
}

function ytImportButtons() {
  const n = ytImp.sel.size;
  $('#btn-yt-imp-lib').disabled = !n;
  $('#btn-yt-imp-pl').disabled = !n;
  $('#yt-import-count').textContent = ytImp.tracks.length ? `${n} / ${ytImp.tracks.length} parça seçili` : '';
}

function ytImportSelected() {
  return [...ytImp.sel].map(i => ytImp.tracks[i]).filter(Boolean);
}

function renderYtImportList() {
  const list = $('#yt-import-list');
  list.innerHTML = ytImp.tracks.map((t, i) =>
    `<label class="yt-imp-row${ytImp.sel.has(i) ? ' is-on' : ''}" data-i="${i}">
      <input type="checkbox" ${ytImp.sel.has(i) ? 'checked' : ''} />
      <img class="yi-thumb" src="${IMG_PH}" data-src="${esc(t.thumb)}" decoding="async" alt="" loading="lazy" />
      <span class="yi-text"><b>${esc(t.title)}</b><small>${esc(t.artist)}${t.duration ? ' · ' + fmt(t.duration) : ''}</small></span>
    </label>`).join('');
  ytImportButtons();
}

function bindYtImport() {
  const openYtImport = () => {
    openModal('ytimport-modal');
    if (!ytImp.tracks.length && !getKey()) {
      ytImportState('<strong>YouTube API anahtarı gerekli</strong>Listeyi çekmek için Ayarlar’dan anahtarını kaydet. <button class="btn btn-ghost sm" id="btn-yt-key">Ayarlar’dan ekle</button>', 'err');
    }
    setTimeout(() => { const u = $('#yt-import-url'); if (u) u.focus(); }, 60);
  };
  $('#btn-yt-import').addEventListener('click', openYtImport);
  $('#yt-import-state').addEventListener('click', e => {
    if (!e.target.closest('#btn-yt-key')) return;
    closeModal('ytimport-modal');
    openSettings();
  });

  const runImport = async () => {
    if (ytImp.busy) return;
    const plId = parsePlaylistId($('#yt-import-url').value);
    if (!plId) { ytImportState('Geçerli bir YouTube playlist bağlantısı değil. Örnek: <code>https://www.youtube.com/playlist?list=PL…</code>', 'err'); return; }
    if (!getKey()) { ytImportState('<strong>YouTube API anahtarı gerekli</strong>Ayarlar’dan anahtarını kaydet. <button class="btn btn-ghost sm" id="btn-yt-key">Ayarlar’dan ekle</button>', 'err'); return; }

    ytImp.busy = true;
    ytImp.tracks = []; ytImp.sel = new Set(); ytImp.title = '';
    renderYtImportList();
    /* Liste adı parçalarla PARALEL çekilir: toplam süreye ek maliyet yok. */
    const titleP = ytPlaylistTitle(plId);
    const go = $('#btn-yt-import-go');
    go.disabled = true; go.innerHTML = '<span class="spinner"></span> Getiriliyor';
    ytImportState('<span class="spinner"></span> Liste getiriliyor…', null, true);
    ytImportProgress(0, 'Başlatılıyor…');
    /* iki aşama: %0–55 liste kimlikleri, %55–100 süre/şarkı detayları */
    const meta = { total: 0 };
    try {
      const tracks = await ytPlaylistTracks(plId, 150, (n, phase, total) => {
        if (phase === 'pages') {
          if (total) meta.total = total;
          /* aşama 1 = %0–25 (kimlikler), aşama 2 = %25–100 (detaylar) */
          const pct = meta.total ? Math.min(25, Math.round((n / meta.total) * 25))
            : Math.min(15, 5 + n * 3);
          ytImportProgress(pct, meta.total ? `${n} / ${meta.total} parça listelendi` : `${n} parça listelendi`);
        } else {
          const pct = 25 + Math.round((total ? n / total : 0) * 75);
          ytImportProgress(pct, `${n} / ${total} parça hazır`);
        }
      });
      ytImportProgress(100, `${tracks.length} / ${tracks.length} parça hazır`);
      ytImp.tracks = tracks;
      ytImp.title = await titleP;          // modal açılmadan ad hazır olsun
      if (!tracks.length) {
        ytImportState('Bu listede oynatılabilir video bulunamadı (silinmiş/gizli parçalar atlandı).', 'err');
      } else {
        tracks.forEach((t, i) => ytImp.sel.add(i));
        renderYtImportList();
        ytImportState(`✅ ${tracks.length} parça hazır — eklemek için seçimini kaldırabilirsin`, null, true);
      }
    } catch (e) {
      const msg = e.code === 'NO_KEY' ? 'YouTube API anahtarı yok — <button class="btn btn-ghost sm" id="btn-yt-key">Ayarlar’dan ekle</button>'
        : e.status === 404 ? 'Liste bulunamadı — bağlantı gizli veya hatalı olabilir.'
        : e.status === 403 ? 'API erişimi reddedildi (kota dolu ya da anahtar geçersiz).'
        : e.status === 400 ? 'Bağlantı geçersiz — playlist kimliğini kontrol et.'
        : (!navigator.onLine ? 'Çevrimdışısın — liste çekmek için internet gerekli.' : 'Liste getirilemedi: ' + esc(e.message || 'bilinmeyen hata'));
      ytImportState(msg, 'err');
    } finally {
      ytImp.busy = false;
      go.disabled = false; go.innerHTML = '<i data-lucide="cloud-download"></i> Getir';
      icons();
      ytImportButtons();
      setTimeout(ytImportProgressReset, 1400);        // dolu çubuk bir an görünsün
    }
  };

  $('#btn-yt-import-go').addEventListener('click', runImport);
  $('#yt-import-url').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); runImport(); } });

  $('#yt-import-list').addEventListener('change', e => {
    const row = e.target.closest('[data-i]');
    if (!row) return;
    const i = +row.dataset.i;
    if (e.target.checked) ytImp.sel.add(i); else ytImp.sel.delete(i);
    row.classList.toggle('is-on', e.target.checked);
    ytImportButtons();
  });

  $('#btn-yt-imp-lib').addEventListener('click', () => {
    const sel = ytImportSelected();
    if (!sel.length) { toast('Önce parça seç', 'err'); return; }
    const fresh = sel.filter(t => !state.saved.some(s => s.key === t.key)).map(cleanTrack);
    if (fresh.length) state.saved = fresh.concat(state.saved);   // yeniler kütüphanenin üstüne
    saveLibrary(); renderAllLists();
    toast(fresh.length ? `${fresh.length} parça kütüphaneye eklendi` : 'Seçilen parçalar zaten kütüphanede');
  });

  $('#btn-yt-imp-pl').addEventListener('click', () => {
    const sel = ytImportSelected();
    if (!sel.length) { toast('Önce parça seç', 'err'); return; }
    closeModal('ytimport-modal');
    /* Playlist import'undan geldiyse adı öneri olarak geçir */
    openPlaylistPicker(sel, ytImp.title);
  });
}

