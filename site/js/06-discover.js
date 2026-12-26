/* FadeWave — 06-discover.js
   Keşfet, kişiselleştirilmiş öneriler, canlı arama
   app.js'ten bölündü; dosya sırası index.html'deki script sırasıdır (paylaşılan global kapsam). */

/* ------------------------------ 7. Keşfet ------------------------------- */
function cardHtml(t, i, opts = {}) {
  const plId = opts.plId || '';
  /* Liste detayındaki önerilerde kart üzerinde DOĞRUDAN hedef liste vardır:
     tek dokunuşla ekleme + hızlı oynat düğmesi (dokunmatikte hover yok). */
  const plActs = plId
    ? `<button class="card-quick" data-quick-play="${i}" title="Hemen çal" aria-label="Hemen çal"><i data-lucide="play"></i></button>
      <button class="card-pl" data-pl-add="${i}" title="Listeye ekle" aria-label="Listeye ekle"><i data-lucide="folder-plus"></i><span>Listeye ekle</span></button>`
    : '';
  return `<article class="card" data-idx="${i}">
    <span class="card-check" aria-hidden="true">✓</span>
    <div class="card-thumb">
      ${t.thumb ? `<img src="${IMG_PH}" data-src="${esc(t.thumb)}" decoding="async" alt="" loading="lazy">` : ''}
      <div class="card-play"><span><i data-lucide="play"></i></span></div>
      <button class="card-add" data-add="${i}" title="Kütüphaneye ekle"><i data-lucide="plus"></i></button>
      <button class="card-yt" data-yt="${i}" title="YouTube'da aç"><i data-lucide="external-link"></i></button>
      ${plActs}
      <div class="card-dur">${fmt(t.duration)}</div>
    </div>
    <h3 class="card-title">${esc(t.title)}</h3>
    <p class="card-sub">${esc(t.artist)}</p>
  </article>`;
}

function renderCards(list, { curated = false } = {}) {
  state.results = list;
  if (!curated) $('#discover-grid').hidden = false;
  $('#discover-grid').innerHTML = list.map(cardHtml).join('');
  if (curated) { $('#results-title').hidden = true; $('#discover-title').textContent = 'Keşfet'; $('#discover-sub').textContent = "YouTube'da ara, tek tıkla çalma listene ekle."; }
  else $('#results-title').textContent = `Sonuçlar · ${list.length}`;
  icons();
}

function showDiscoverState(html) {
  const box = $('#discover-state');
  if (!html) { box.hidden = true; box.innerHTML = ''; return; }
  box.hidden = false;
  box.innerHTML = html;
  icons();
}

/* ------------------ 7b. Kişiselleştirilmiş Keşfet ----------------------- */
/* Dinleme geçmişi + beğeniler + kütüphaneden "tat profili" çıkarılır;
   Keşfet'in ana içeriği bu profildeki bölümlerden kurulur. Arama
   sonuçları, chip'ler ve kart davranışları aynen kalır. */
let discSecs = [];                 // son kurulan bölüm tanımları
let discUsed = new Set();          // bölümler arası parça tekrarını önler
const secFetchCache = new Map();   // oturum içi sanatçı aramaları (kota dostu 1×)

/* Sanatçı ağırlıkları: son çalınanlar (yakınlıkça), beğeniler, indirmeler, kütüphane */
function tasteProfile() {
  const w = new Map(), meta = new Map();
  const bump = (t, v) => {
    if (!t || !t.artist) return;
    const k = norm(t.artist); if (!k) return;
    w.set(k, (w.get(k) || 0) + v);
    if (!meta.has(k)) meta.set(k, { name: t.artist, thumb: t.thumb || '' });
  };
  state.recentItems.forEach((t, i) => bump(t, Math.max(3, 12 - i * 1.2)));   // yenisi ağır
  state.likedItems.forEach(t => bump(t, 9));
  state.dlItems.forEach(t => bump(t, 4));
  allLibrary().forEach(t => bump(t, 3));
  return { w, meta };
}

/* Tüm kaynakların tekrarsız havuzu: kütüphane + yerel + beğeniler + geçmiş + önerilenler */
function discPool() {
  const map = new Map();
  const put = t => { if (t && t.key && !t.missing) map.set(t.key, t); };
  allLibrary().forEach(put);
  state.likedItems.forEach(put);
  state.recentItems.forEach(put);
  state.dlItems.forEach(put);
  CURATED.forEach(put);
  return Array.from(map.values());
}

function mostFrequentArtist(list) {
  const m = new Map(); let top = '', n = 0;
  list.forEach(t => {
    const k = norm(t.artist); if (!k) return;
    const v = (m.get(k) || 0) + 1; m.set(k, v);
    if (v > n) { n = v; top = t.artist; }
  });
  return top;
}

/* "Senin İçin": sanatçı ağırlığı + beğeni/çalma rozetleriyle puanlanır */
function secForYou(pool, prof) {
  return pool.map(t => {
    let s = (prof.w.get(norm(t.artist)) || 0) + 1;
    if (isLiked(t)) s += 14;
    if (state.recent.some(r => r.key === t.key)) s += 8;
    if (t.source === 'local') s += 3;
    return { t, s };
  }).sort((a, b) => b.s - a.s).slice(0, 8).map(x => x.t);
}

/* "…Göre / …Benzer": kaynak parçalarla aynı sanatçıdan olanlar, ağırlığa göre */
function secBasedOn(pool, prof, sourceTracks, excludeKeys) {
  const artists = new Set(sourceTracks.map(t => norm(t.artist)).filter(Boolean));
  return pool
    .filter(t => !excludeKeys.has(t.key) && artists.has(norm(t.artist)))
    .map(t => ({ t, s: (prof.w.get(norm(t.artist)) || 0) + (isLiked(t) ? 5 : 0) }))
    .sort((a, b) => b.s - a.s).slice(0, 8).map(x => x.t);
}

function topArtists(prof, n) {
  const plays = new Map();
  state.recentItems.forEach(t => { const k = norm(t.artist); if (k) plays.set(k, (plays.get(k) || 0) + 1); });
  return Array.from(prof.w.entries())
    .map(([k, score]) => Object.assign({ k, score, plays: plays.get(k) || 0 }, prof.meta.get(k) || { name: k }))
    .filter(a => a.score >= 3)
    .sort((a, b) => (b.plays - a.plays) || (b.score - a.score))
    .slice(0, n);
}

function artistCardHtml(a) {
  return `<article class="card artist-card" data-artist="${esc(a.name)}">
    <div class="card-thumb">
      ${a.thumb ? `<img src="${IMG_PH}" data-src="${esc(a.thumb)}" decoding="async" alt="" loading="lazy">` : `<div class="artist-ph"><i data-lucide="mic"></i></div>`}
      <div class="card-play"><span><i data-lucide="search"></i></span></div>
    </div>
    <h3 class="card-title">${esc(a.name)}</h3>
    <p class="card-sub">${a.plays ? a.plays + '× dinlendi · ' : ''}keşfet için tıkla</p>
  </article>`;
}

/* --- Öneri bölümleri: Beğenilenler ve liste sayfaları için ---
   Keşfet'teki tat profilini (geçmiş + beğeni + kütüphane) kullanır; kaynak
   listedeki sanatçılar önceliklidir, kaynak parçalar hariç tutulur. */
function buildRecs(sourceTracks, excludeKeys, limit = 8) {
  const pool = discPool();
  const prof = tasteProfile();
  const srcArtists = new Set(sourceTracks.map(t => norm(t.artist)).filter(Boolean));
  return pool
    .filter(t => t && t.key && !excludeKeys.has(t.key))
    .map(t => {
      let s = prof.w.get(norm(t.artist)) || 0;
      if (srcArtists.has(norm(t.artist))) s += 24;          // kaynakla aynı sanatçı
      if (isLiked(t)) s += 6;
      if (state.recent.some(r => r.key === t.key)) s += 4;
      return { t, s };
    })
    .filter(x => x.s > 0)
    .sort((a, b) => b.s - a.s)
    .slice(0, limit)
    .map(x => x.t);
}

function renderRecSection(hostId, sourceTracks, title, sub, requireSource, plId) {
  const host = $('#' + hostId);
  if (!host) return;
  const src = sourceTracks || [];
  const hide = requireSource && !src.length;
  const recs = hide ? [] : buildRecs(src, new Set(src.map(t => t.key)), 8);
  const sig = (hide ? 'hidden' : recs.map(t => t.key).join(',')) + '|' + title + '|' + (plId || '');
  if (host.dataset.sig === sig) return;              // içerik aynıysa yeniden boyama
  host.dataset.sig = sig;
  host.__recs = recs;
  host.__plId = plId || '';
  host.hidden = !recs.length;
  if (!recs.length) { host.innerHTML = ''; return; }
  host.innerHTML = `<div class="disc-head"><div>
      <h2><i data-lucide="sparkles"></i> ${esc(title)}</h2>
      <p>${esc(sub)}</p>
    </div></div>
    <div class="card-grid">${recs.map((t, i) => cardHtml(t, i, { plId })).join('')}</div>`;
  icons();
}

/* Öneri kartlarının kendi tıklama dinleyicisi (Keşfet'teki state.results'ten bağımsız) */
function bindRecGrid(hostId) {
  const host = $('#' + hostId);
  if (!host) return;
  host.addEventListener('click', e => {
    const card = e.target.closest('.card');
    if (!card) return;
    const list = host.__recs || [];
    const t = list[+card.dataset.idx];
    if (!t) return;
    if (e.target.closest('[data-pl-add]')) { e.stopPropagation(); addTrackToPlaylist(t, host.__plId); return; }
    if (e.target.closest('[data-add]')) { e.stopPropagation(); addToLibrary(t); return; }
    if (e.target.closest('[data-yt]')) { e.stopPropagation(); openOnYouTube(t); return; }
    playTrack(t, list.slice());
  });
}

function buildDiscSecs() {
  const pool = discPool();
  const prof = tasteProfile();
  const recent = state.recentItems.slice(0, 10);
  const liked = state.likedItems;
  const hasHist = recent.length + liked.length + state.saved.length > 0;
  const secs = [];
  discUsed = new Set();

  secs.push({
    id: 'foryou', icon: 'sparkles', title: 'Senin İçin',
    sub: hasHist
      ? 'Geçmişin, beğenilerin ve kütüphanene göre derlendi'
      : 'Popüler parçalarla başlıyoruz — dinledikçe kişiselleşecek',
    items: secForYou(pool, prof)
  });
  secs[0].items.forEach(t => discUsed.add(t.key));

  if (recent.length >= 2) {
    const a = mostFrequentArtist(recent);
    const s = {
      id: 'recent-based', icon: 'history', title: 'Son Dinlediklerine Göre',
      sub: a ? `“${a}” ve çevresindeki parçalar` : 'Son çaldıklarına benzeyenler',
      items: secBasedOn(pool, prof, recent, new Set([...recent.map(t => t.key), ...discUsed])),
      enrichArtist: a, pending: true
    };
    s.items.forEach(t => discUsed.add(t.key));
    secs.push(s);
  }

  if (liked.length >= 1) {
    const a = mostFrequentArtist(liked);
    const s = {
      id: 'liked-based', icon: 'heart', title: 'Beğendiklerine Benzer',
      sub: a ? `Beğendiğin “${a}” tadında parçalar` : 'Beğenilerine uygun öneriler',
      items: secBasedOn(pool, prof, liked, new Set([...liked.map(t => t.key), ...discUsed])),
      enrichArtist: a, pending: true
    };
    s.items.forEach(t => discUsed.add(t.key));
    secs.push(s);
  }

  const arts = topArtists(prof, 6);
  if (arts.length) secs.push({
    id: 'artists', icon: 'users', title: 'Sık Dinlediğin Sanatçılar',
    sub: 'Bir sanatçıya tıkla — o isimden arama sonuçları açılsın',
    artists: arts
  });

  return secs.filter(s => s.artists || s.items.length || (s.enrichArtist && getKey()));
}

/* Bölümleri boyar; kartlar state.results'a düz yazılır — böylece seçim
   modu, "Tümünü seç" ve kart tıklaması tüm bölümlerde çalışır */
function paintDiscHome() {
  const host = $('#discover-home');
  const list = discSecs.filter(s => !s.dead && (s.artists || s.items.length || s.pending));
  state.results = [];
  host.innerHTML = list.map(s => {
    let body;
    if (s.artists) body = `<div class="card-grid">${s.artists.map(artistCardHtml).join('')}</div>`;
    else if (!s.items.length) body = `<div class="card-grid"><p class="disc-empty">${s.pending ? '<span class="spinner"></span> Öneriler aranıyor…' : 'Bu bölüm için henüz yeterli veri yok'}</p></div>`;
    else body = `<div class="card-grid">${s.items.map(t => cardHtml(t, state.results.push(t) - 1)).join('')}</div>`;
    return `<section class="disc-sec">
      <div class="disc-head"><div>
        <h2><i data-lucide="${s.icon}"></i> ${esc(s.title)}</h2>
        ${s.sub ? `<p>${esc(s.sub)}</p>` : ''}
      </div></div>
      ${body}
    </section>`;
  }).join('');
  host.hidden = !list.length;
  $('#discover-grid').hidden = true;
  $('#results-title').hidden = true;
  icons();
}

/* Bölüm ince kaldığında sanatçı bazlı aramayla zenginleştir
   (her sanatçı oturumda1× aranır — kota dostu) */
async function enrichDiscSec(sec) {
  if (!sec || sec.dead || !sec.enrichArtist || (sec.items || []).length >= 6) return;
  if (!navigator.onLine) {                       // çevrimdışı: istek yok, bölüm kendi verisiyle kalır
    if (!(sec.items || []).length) {
      sec.dead = true; sec.pending = false;
      if (!state.query && state.view === 'discover') paintDiscHome();
    }
    return;
  }
  const ck = norm(sec.enrichArtist);
  let p = secFetchCache.get(ck);
  if (p === undefined) {
    sec.pending = true; paintDiscHome();
    /* Anahtar varsa YouTube Data API (daha zengin meta); yoksa anahtarsız
       Piped/Invidious araması — kişiselleştirilmiş Keşfet anahtarsız da çalışır. */
    p = (getKey() ? ytSearch(sec.enrichArtist, 12)
                  : ytSearchKeylessList(sec.enrichArtist, { limit: 12 })).catch(() => []);
    secFetchCache.set(ck, p);
  }
  const extra = await p;
  if (!discSecs.includes(sec)) return;          // sayfa bu arada yeniden çizildiyse boş ver
  if (sec.dead || !sec.enrichArtist) return;
  sec.pending = false;
  if (extra.length) {
    const merged = (sec.items || []).concat(extra.filter(t => !discUsed.has(t.key))).slice(0, 8);
    const fresh = merged.slice((sec.items || []).length);
    sec.items = merged;
    fresh.forEach(t => discUsed.add(t.key));
  }
  if (!(sec.items || []).length) sec.dead = true;
  if (!state.query && state.view === 'discover') paintDiscHome();
}

function renderCurated() {
  $('#discover-title').textContent = 'Keşfet';
  $('#discover-sub').textContent = 'Senin için derlendi — geçmişin, beğenilerin ve kütüphanene göre.';
  discSecs = buildDiscSecs();
  paintDiscHome();
  discSecs.forEach(s => { if (s.enrichArtist && (s.items || []).length < 6) enrichDiscSec(s); });
}

async function runSearch(q) {
  q = (q || '').trim();
  if (!q) return;
  const link = ytLinkRe.exec(q);
  if (link) {
    const t = CURATED.find(c => c.videoId === link[1]) || {
      key: 'yt:' + link[1], source: 'youtube', videoId: link[1],
      title: 'YouTube videosu', artist: 'Bağlantıdan oynatılıyor',
      duration: 0, thumb: `https://i.ytimg.com/vi/${link[1]}/mqdefault.jpg`
    };
    playTrack(t);
    toast('Bağlantı çalınıyor');
    return;
  }
  state.query = q;
  setView('discover');
  const keyed = !!getKey();
  $('#discover-title').textContent = `“${q}”`;
  $('#discover-sub').textContent = keyed
    ? 'YouTube arama sonuçları — kartlara tıkla, + ile listeye ekle.'
    : 'Anahtarsız arama (Piped/Invidious) — kurulum gerekmez, sonuçlar topluluk örneklerinden gelir.';
  $('#discover-home').hidden = true;
  $('#discover-grid').hidden = false;
  $('#results-title').hidden = false;

  if (!navigator.onLine) {
    showDiscoverState(`<i data-lucide="wifi-off"></i><strong>Çevrimdışısın</strong>YouTube araması için internet gerekli. Yerel dosyalar, indirilenler ve daha önce yüklenen sözler çevrimdışı çalışır.`);
    return;
  }
  showDiscoverState(`<span class="spinner"></span><br>“${esc(q)}” aranıyor…`);
  try {
    const list = keyed ? await ytSearch(q, 30) : await ytSearchKeylessList(q, { limit: 24 });
    if (state.query !== q) return;
    if (!list.length) {
      showDiscoverState(keyed
        ? `<i data-lucide="search-x"></i><strong>Sonuç bulunamadı</strong>Farklı bir anahtar kelime dene.`
        : `<i data-lucide="search-x"></i><strong>Anahtarsız arama yanıt vermedi</strong>Topluluk örnekleri şu an yanıt vermiyor olabilir; birkaç dakika sonra dene. İstersen YouTube Data API anahtarı ekleyerek daha geniş sonuç al.
          <br><button class="btn btn-ghost sm" id="btn-open-key"><i data-lucide="key-round"></i> Anahtar ekle</button>`);
      $('#results-title').hidden = true;
      return;
    }
    showDiscoverState(null);
    renderCards(list);
  } catch (err) {
    if (err.code === 'NO_KEY' && keyed) { runSearch(q); return; }
    const msg = err.status === 403
      ? 'Anahtar geçersiz veya API kotası dolmuş (403)'
      : (keyed ? 'YouTube API hatası: ' : 'Anahtarsız arama hatası: ') + (err.message || err.status || '');
    showDiscoverState(`<i data-lucide="triangle-alert"></i><strong>Arama başarısız</strong>${esc(msg)}`);
  }
}

/* --------------------------- 8. Canlı arama ----------------------------- */
let searchTimer = null, sdCursor = -1, sdResults = [], sdSeq = 0;

function openDropdown() { $('#search-dropdown').hidden = false; }
function closeDropdown() { $('#search-dropdown').hidden = true; sdCursor = -1; }

function sdStatus(html) {
  const el = $('#sd-status');
  if (!html) { el.hidden = true; el.innerHTML = ''; return; }
  el.hidden = false;
  el.innerHTML = html;
  icons();
}

/* Arama kaynağı notu: anahtarsız sonuçların nereden geldiğini dürüstçe yazar */
function sdNote(html) {
  const el = $('#sd-note');
  if (!el) return;
  if (!html) { el.hidden = true; el.innerHTML = ''; return; }
  el.hidden = false;
  el.textContent = html;
}

function renderDropdown(list) {
  sdResults = list;
  $('#sd-list').innerHTML = list.map((t, i) => `<li class="sd-item" data-i="${i}">
    <img src="${IMG_PH}" data-src="${esc(t.thumb)}" decoding="async" alt="" loading="lazy" onerror="this.style.visibility='hidden'">
    <div class="sd-text">
      <div class="sd-title">${esc(t.title)}</div>
      <div class="sd-sub">${esc(t.artist)}</div>
    </div>
    <span class="sd-dur">${fmt(t.duration)}</span>
    <button class="sd-add" data-add="${i}" title="Listeye ekle"><i data-lucide="list-plus"></i></button>
  </li>`).join('');
  sdCursor = -1;
  $('#sd-footer').hidden = !list.length;
  icons();
}

/* Canlı arama israfını kes: aynı sorgu 60 sn içinde ağa tekrar gitmez,
   iki istek arasında boşluk bırakılır ve uçuştaki eski yanıt geçersiz sayılır.
   Anahtarsız arama 17 topluluk örneğine birden gittiği için hızlı yazmak
   istek yağmuruna dönüşüyordu. */
const SD_CACHE = new Map();                 // sorgu → { at, list }
const SD_CACHE_MS = 60000, SD_CACHE_MAX = 20;
const SD_GAP_FREE = 1200, SD_GAP_KEYED = 400;
let sdNextAt = 0, sdRetry = null;

function sdCacheGet(q) {
  const hit = SD_CACHE.get(q);
  if (!hit) return null;
  if (Date.now() - hit.at > SD_CACHE_MS) { SD_CACHE.delete(q); return null; }
  return hit.list;
}
function sdCachePut(q, list) {
  SD_CACHE.set(q, { at: Date.now(), list });
  while (SD_CACHE.size > SD_CACHE_MAX) SD_CACHE.delete(SD_CACHE.keys().next().value);
}

function liveSearch(q) {
  clearTimeout(sdRetry);
  const cached = sdCacheGet(q);
  if (cached) {
    if ($('#search-input').value.trim() !== q) return;   // kullanıcı devam etti
    ++sdSeq;                                             // uçuştaki eski yanıt geçersiz
    sdStatus(null);
    sdNote(getKey() ? '' : 'Anahtarsız arama · Piped/Invidious örnekleri');
    renderDropdown(cached);
    return;
  }
  const wait = Math.max(0, sdNextAt - Date.now());
  if (wait) { sdRetry = setTimeout(() => liveSearch(q), wait); return; }
  sdNextAt = Date.now() + (getKey() ? SD_GAP_KEYED : SD_GAP_FREE);
  return runLiveSearch(q);
}

async function runLiveSearch(q) {
  const seq = ++sdSeq;
  const keyed = !!getKey();
  if (!navigator.onLine) {
    sdStatus('Çevrimdışısın — canlı arama için internet gerekli.');
    $('#sd-list').innerHTML = ''; $('#sd-footer').hidden = true;
    sdNote('');
    return;
  }
  sdStatus(`<span class="spinner"></span> aranıyor…`);
  sdNote(keyed ? '' : 'Anahtarsız arama · Piped/Invidious örnekleri');
  $('#sd-list').innerHTML = ''; $('#sd-footer').hidden = true;
  try {
    const list = keyed ? await ytSearch(q, 7) : await ytSearchKeylessList(q, { limit: 7 });
    if (seq !== sdSeq) return;
    sdStatus(null);
    if (list.length) sdCachePut(q, list);
    if (!list.length) {
      sdStatus(keyed ? 'Sonuç yok' : 'Sonuç yok — anahtarsız arama sınırlı olabilir');
      sdNote(keyed ? '' : 'Anahtarsız arama · sonuç yok');
      return;
    }
    renderDropdown(list);
  } catch (err) {
    if (seq !== sdSeq) return;
    sdStatus(err.status === 403 ? 'Anahtar geçersiz veya kota dolu (403)' : 'Arama hatası: ' + (err.message || ''));
  }
}

function bindSearch() {
  const input = $('#search-input');
  input.addEventListener('input', () => {
    const q = input.value.trim();
    $('#search-clear').hidden = !q;
    clearTimeout(searchTimer);
    if (q.length < 2) { closeDropdown(); sdStatus(null); return; }
    openDropdown();
    searchTimer = setTimeout(() => liveSearch(q), 320);
  });
  input.addEventListener('focus', () => { if (input.value.trim().length >= 2) openDropdown(); });
  input.addEventListener('keydown', e => {
    const items = $$('.sd-item');
    if (e.key === 'ArrowDown' && items.length) { e.preventDefault(); sdCursor = clamp(sdCursor + 1, 0, items.length - 1); }
    else if (e.key === 'ArrowUp' && items.length) { e.preventDefault(); sdCursor = clamp(sdCursor - 1, 0, items.length - 1); }
    else if (e.key === 'Escape') { closeDropdown(); input.blur(); return; }
    else if (e.key === 'Enter') {
      e.preventDefault();
      if (sdCursor >= 0 && sdResults[sdCursor]) { playTrack(sdResults[sdCursor], sdResults.slice()); closeDropdown(); }
      else { closeDropdown(); runSearch(input.value); }
      return;
    } else return;
    items.forEach((el, i) => el.classList.toggle('is-cursor', i === sdCursor));
    if (items[sdCursor]) items[sdCursor].scrollIntoView({ block: 'nearest' });
  });
  $('#search-clear').addEventListener('click', () => { input.value = ''; $('#search-clear').hidden = true; closeDropdown(); sdNote(''); state.query = ''; renderCurated(); showDiscoverState(null); input.focus(); });

  $('#sd-list').addEventListener('click', e => {
    const add = e.target.closest('[data-add]');
    const li = e.target.closest('.sd-item');
    if (!li) return;
    const i = +li.dataset.i;
    const t = sdResults[i];
    if (!t) return;
    if (add) { e.stopPropagation(); addToLibrary(t); return; }
    playTrack(t, sdResults.slice());
    closeDropdown();
  });
  $('#sd-footer').addEventListener('click', () => { const q = $('#search-input').value.trim(); closeDropdown(); if (q) runSearch(q); });
  document.addEventListener('click', e => { if (!e.target.closest('#search-wrap')) closeDropdown(); });
}

/* ------------------------------ 9. Keşfet kartları ---------------------- */
function bindDiscover() {
  $('#view-discover').addEventListener('click', e => {
    const artistCard = e.target.closest('.card[data-artist]');
    if (artistCard) {
      if (state.selMode) return;                 // seçim modunda sanatçı kartı seçilemez
      const name = artistCard.dataset.artist;
      $('#search-input').value = name;
      $('#search-clear').hidden = false;
      runSearch(name);
      return;
    }
    const addBtn = e.target.closest('[data-add]');
    const ytBtn = e.target.closest('[data-yt]');
    const card = e.target.closest('.card');
    if (!card) return;
    const i = +card.dataset.idx;
    const t = state.results[i];
    if (!t) return;
    if (state.selMode && state.selView === 'discover') { toggleSelItem(card, t); return; }   // seçim modunda tık = seç
    if (ytBtn) { e.stopPropagation(); openOnYouTube(t); return; }
    if (addBtn) { e.stopPropagation(); addToLibrary(t); return; }
    playTrack(t, state.results.slice());
  });
  $('#genre-chips').addEventListener('click', e => {
    const chip = e.target.closest('.chip');
    if (!chip) return;
    const q = chip.dataset.q;
    $('#search-input').value = q;
    $('#search-clear').hidden = false;
    runSearch(q);
  });
  document.addEventListener('click', e => {      if (e.target.closest('#btn-open-key, #btn-open-key-sd')) { onbDismissed = false; updateKeyOnboarding(); openSettings(); }
  });
}

