/* FadeWave — 04-queue-lists.js
   çalma sırası, pop-out, indirme, çalma listeleri, çoklu seçim
   app.js'ten bölündü; dosya sırası index.html'deki script sırasıdır (paylaşılan global kapsam). */

/* --------------------------- 5. Çalma listesi --------------------------- */
/* Kumanda cihazında state.queue ana cihazın aynasıdır: yerel kayda yazılmaz,
   bağlantı kopunca cihazın kendi sırası geri yüklenir (localQueueBefore). */
let hostMirror = false, mirrorSig = '', lastStateAt = 0, localQueueBefore = null;
let hostSeq = 0;      // ana cihazın paket sayacı (artan)
let lastSeq = 0;      // kumandanın gördüğü en yeni paket numarası
function saveQueue() {
  if (hostMirror) return;                      // ayna sıra kalıcı kayda yazılmaz
  store.set('queue', state.queue.slice(-300));
  store.set('index', state.index);
}
function restoreQueue() {
  const q = store.get('queue', []);
  if (!Array.isArray(q)) return;
  state.queue = q.map(t => {
    if (t.source === 'local') {
      const rec = state.library.find(r => r.id === t.id);
      return rec ? Object.assign({}, t, rec) : null;
    }
    return t;
  }).filter(Boolean);
  state.index = clamp(store.get('index', -1), -1, state.queue.length - 1);
  /* Sıra geri yüklenirken index kırpılmış olabilir; kayıtlı konum yalnız aynı
     parçaya aitse kullanılır (karışık sıra/silinen parça durumunda yanlış
     yerden başlamayalım). */
  const last = store.get('lastPos', null);
  const cur = current();
  if (last && last.key && cur && last.key === cur.key) {
    resumeKey = cur.key;
    resumePos = Math.max(0, Math.min(+last.pos || 0, (cur.duration || Infinity)));
  } else {  resumeKey = '';
  resumePos = 0; }
}

/* Son çalan konum: F5 sonrası alt çubuk ve "kaldığı yerden devam" için.
   5 saniyede bir + duraklatınca + sekme kapanırken/gizlenirken yazılır. */
function saveLastPos() {
  const t = current();
  if (!t) return;
  const pos = getPosition();
  if (!isFinite(pos) || pos < 0) return;
  /* Kaynak hiç yüklenmediyse (ör. sayfa yenilendi, oynatma denenmedi) kayıtlı
     konumu 0'a çekip kaybolmasına yol açma. */
  if (!trackSourceReady(t) && pos < 1) return;
  const prev = store.get('lastPos', null);
  if (prev && prev.key === t.key && Math.abs((+prev.pos || 0) - pos) < 1) return;   // aynı yeri tekrar yazma
  store.set('lastPos', { key: t.key, pos: Math.round(pos * 10) / 10 });
}

/* F5 sonrası arayüz: son parça alt çubukta dursun (başlık, sanatçı, kapak,
   süre, kaldığı konum). Ses yüklü değildir; oynata basınca loadCurrent devam
   eder. Hiç parça seçilmemişse burada hiçbir şey yapılmaz — "Çalan parça yok"
   yalnız o durumda görünür. */
function restoreNowPlaying() {
  const t = current();
  if (!t) return;
  const pos = resumeStartFor(t);
  if (t.source === 'youtube' && !fromBlob(t)) ytSes.lastPos = pos;   // getPosition() buradan okur
  renderNow();                                        // başlık, sanatçı, kapak, rozet
  setPlaying(false);
  uiReset();
  const dur = t.duration || 0;
  const pct = dur ? clamp(Math.round((pos / dur) * 1000), 0, 1000) : 0;
  ui.pos = pos; ui.dur = dur; ui.playing = false; ui.ts = performance.now();
  ui.pct = pct; ui.sec = Math.floor(pos); ui.dsec = Math.floor(dur);
  ui.cur = fmt(pos); ui.durTxt = dur ? fmt(dur) : '';
  const sk = $('#seek'); if (sk) { sk.value = pct; sk.style.setProperty('--p', pct / 10); }
  $('#time-cur').textContent = fmt(pos);
  $('#time-dur').textContent = dur ? fmt(dur) : '0:00';
  syncRowPlaying();                                   // sırada son parça vurgulu
  updatePlayerActions();
  icons();
  /* F5 sonrası: oynata basıldığında bekleme olmasın diye akışı şimdiden çöz */
  if (t.source === 'youtube' && !fromBlob(t)) ytPrefetchSoon(t);
}

/* Offline rozetinin ipucu: dosya gerçekten klasörde mi, yoksa yalnız uygulamada mı? */
function offTitle(t, off, ctx) {
  let s = 'Cihazda kayıtlı' + (off && off.size ? ' · ' + sizeLabel(off.size) : '') + ' — internet olmadan çalar';
  if (ctx !== 'downloads') return s;
  if (t && t.filePath) return s + ' · dosya: ' + t.filePath;
  return s + ' · dosya klasörde yok — “Hepsini klasöre yaz” ile yazabilirsin';
}

function rowHtml(t, i, ctx) {
  const th = coverUrl(t);
  const art = th
    ? `<img src="${IMG_PH}" data-src="${esc(th)}" decoding="async" alt="" loading="lazy" onerror="this.style.display='none'">`
    : artPh(t);
  const off = offlineRec(t);
  /* İndirilmemiş YouTube parçası sessizce "youtube" kalmasın: küçük bir
     bulut rozeti (çevrimdışıyken "offline yok") — indirilebilir olduğunu
     hatırlatır ama satırı kalabalıklaştırmaz. */
  const offlineNow = navigator.onLine === false;
  const cloud = t.source === 'youtube' && !off;
  const cloudBadge = !cloud ? ''
    : offlineNow
      ? '<span class="badge off-miss is-warn" title="Bu parça cihazda yok — indirilene kadar çevrimdışı çalmaz">offline yok</span>'
      : '<span class="badge off-miss" title="Yalnız internetle çalar — indir düğmesiyle offline\'a al">bulut</span>';
  const badge = t.source === 'local'
    ? `<span class="badge local${t.missing ? ' missing' : ''}">${t.missing ? 'dosya yok' : 'yerel'}</span>`
    : `<span class="badge">youtube</span>${off ? `<span class="badge off${(ctx === 'downloads' && !t.filePath && off.size) ? ' is-warn' : ''}" title="${esc(offTitle(t, off, ctx))}">offline</span>` : cloudBadge}`;
  const isCur = !!(current() && current().key === t.key);
  const liked = state.likes.some(x => x.key === t.key);
  const acts = [];
  acts.push(`<button class="icon-btn sm${liked ? ' is-active' : ''}" data-act="like" aria-pressed="${liked}" aria-label="${liked ? 'Beğeniyi kaldır' : 'Beğen'}" title="${liked ? 'Beğeniyi kaldır' : 'Beğen'}"><i data-lucide="heart"></i></button>`);
  /* İki işlem görsel olarak ayrışır:
     • data-act="add" → SIRAYA ekle: oynatma oku + liste (list-end)
     • data-act="pl"  → LİSTEYE ekle: klasör + artı (folder-plus)
     title + aria-label hem hover'da hem dokunmatikte net etiket verir. */
  if (ctx !== 'queue') acts.push(`<button class="icon-btn sm act-queue" data-act="add" data-tip="Sıraya ekle" title="Sıraya ekle" aria-label="Sıraya ekle"><i data-lucide="list-end"></i></button>`);
  acts.push(`<button class="icon-btn sm" data-act="next" title="Sıradaki olarak çal" aria-label="Sıradaki olarak çal"><i data-lucide="corner-down-right"></i></button>`);
  acts.push(`<button class="icon-btn sm act-playlist" data-act="pl" data-tip="Listeye ekle" title="Listeye ekle" aria-label="Listeye ekle"><i data-lucide="folder-plus"></i></button>`);
  if (t.source === 'youtube' && t.videoId) acts.push(`<button class="icon-btn sm" data-act="yt" title="YouTube'da aç"><i data-lucide="external-link"></i></button>`);
  if (t.source === 'local') acts.push(`<button class="icon-btn sm" data-act="edit" title="Bilgileri düzenle (başlık / sanatçı)"><i data-lucide="pencil"></i></button>`);
  const offRec = offlineRec(t);
  const dlTitle = offRec ? 'Zaten offline — üzerine yazmak için tıkla'
    : t.source === 'local' ? 'Dosyayı cihaza indir' : 'Ses dosyasını indir (offline) — tıklayınca cihaza iner';
  acts.push(`<button class="icon-btn sm${offRec ? ' is-active' : ''}" data-act="dl" title="${dlTitle}"><i data-lucide="${offRec ? 'hard-drive-download' : 'download'}"></i></button>`);
  const delMap = {
    queue: 'Sıradan çıkar', pldetail: 'Listeden çıkar',
    liked: 'Beğenilerden çıkar', downloads: 'Cihazdan sil — çevrimdışı kopya da silinir', recent: 'Geçmişten çıkar'
  };
  const delTitle = delMap[ctx] || (t.source === 'local' ? 'Kütüphaneden ve cihazdan sil' : 'Kütüphaneden sil');
  acts.push(`<button class="icon-btn sm" data-act="del" title="${delTitle}"><i data-lucide="trash-2"></i></button>`);
  const grip = (ctx === 'pldetail' || ctx === 'queue')
    ? `<button class="row-grip" data-grip title="Sürükleyip sırala" aria-label="Sıralamak için sürükle"><i data-lucide="grip-vertical"></i></button>`
    : '';
  const nxt = (ctx === 'queue' && !isCur && i === state.index + 1)
    ? `<span class="badge next-up">sıradaki</span>` : '';
  /* rozetler TEK ızgara sütununda toplanır: fazladan sütun ikonları alt
     satıra düşürmesin */
  return `<div class="row${(ctx === 'pldetail' || ctx === 'queue') ? ' has-grip' : ''}${isCur ? ' is-playing' : ''}${cloud ? ' is-cloud' : ''}${off ? ' is-offline-ready' : ''}" data-key="${esc(t.key)}" data-ctx="${ctx}" data-idx="${i}">
    ${grip}
    <div class="row-idx">
      <span class="row-idx-txt">${i + 1}</span>
      <span class="eq-bars"><i></i><i></i><i></i></span>
    </div>
    <div class="row-art">${art}</div>
    <div class="row-meta">
      <div class="row-title">${esc(t.title)}</div>
      <div class="row-sub">${esc(t.artist)}</div>
    </div>
    <div class="row-tags">${badge}${nxt}</div>
    <div class="row-dur">${fmt(t.duration)}</div>
    <div class="row-actions">${acts.join('')}</div>
  </div>`;
}

/* --- Liste boyama: ilk ekran hemen gelsin, kalan satırlar boşlukta ---
   Büyük kütüphanelerde tek seferde yüzlerce satır + ikon çizimi ana
   donma kaynağıydı; token bayat turları iptal eder. */
const ROW_CHUNK = 60;
let rowPaintSeq = 0;
function renderRowsInto(list, items, ctx) {
  if (!list) return;
  const token = ++rowPaintSeq;                      // listenin kendi jetonu: listeler birbirini ezmez
  list.__paintToken = token;
  list.innerHTML = '';
  if (!items.length) return;
  /* timeout: sekme arka planda olsa bile parçalar 200 ms içinde boyansın */
  const idle = window.requestIdleCallback
    ? (fn => window.requestIdleCallback(fn, { timeout: 200 }))
    : (fn => setTimeout(fn, 16));
  let i = 0;
  const step = () => {
    if (list.__paintToken !== token) return;        // bu tur bayattı, dur
    const end = Math.min(items.length, i + ROW_CHUNK);
    let html = '';
    for (; i < end; i++) html += rowHtml(items[i], i, ctx);
    list.insertAdjacentHTML('beforeend', html);
    icons();
    if (i < items.length) idle(step);
  };
  step();
}

function renderPlaylist() {
  const list = $('#playlist-list');
  const n = state.queue.length;
  /* Sıradaki parçayı özetin yanında açıkça göster */
  let nextHint = '';
  const cur = current();
  if (n && cur && state.index >= 0 && state.index < n - 1) {
    const nx = state.queue[state.index + 1];
    if (nx) nextHint = ` · <b class="q-next">Sıradaki: ${esc(nx.title)}</b>`;
  } else if (n && cur && state.index === n - 1) {
    nextHint = ` · <span class="q-next">sıra sonunda</span>`;
  }
  $('#playlist-summary').innerHTML = `${n} parça · ${fmt(state.queue.reduce((a, t) => a + (t.duration || 0), 0))}${nextHint}`;
  if (state.view === 'playlists') {          // sıra satırları yalnızca o görünümde
    if (!n) {
      list.innerHTML = '';
      $('#playlist-state').hidden = false;
      $('#playlist-state').innerHTML = `<i data-lucide="list-plus"></i><strong>Sıra boş</strong>Kütüphane veya Keşfet'te bir satırın <b>+</b> düğmesiyle sıraya ekle, listelerden <b>Oynat</b> ile başlat.`;
    } else {
      $('#playlist-state').hidden = true;
      renderRowsInto(list, state.queue, 'queue');
    }
    icons();
  }
  /* uzak liste (bağlı cihaz) detayı da aynı panelde çizilir */
  const rpOpen = typeof activeRemotePlaylist === 'function' ? activeRemotePlaylist() : null;
  if (rpOpen || (state.activePlaylist && findPlaylist(state.activePlaylist))) renderPlaylistDetail();
}

function renderLibrary() {
  const lib = allLibrary();
  const items = lib.filter(t => state.libFilter === 'all' || (state.libFilter === 'local' ? t.source === 'local' : t.source === 'youtube'));
  state.libItems = items;
  $('#nav-count-library').textContent = lib.length;
  $('#lib-summary').textContent = `${lib.length} parça · ${fmt(lib.reduce((a, t) => a + (t.duration || 0), 0))}`;
  $$('#lib-filters .chip').forEach(c => c.classList.toggle('is-active', c.dataset.filter === state.libFilter));
  const list = $('#library-list');
  if (state.view !== 'library') return;      // gizliyken satır çizme (sayaç/özet güncellendi)
  if (!items.length) {
    list.innerHTML = '';
    $('#library-state').hidden = false;
    $('#library-state').innerHTML = state.libFilter === 'local'
      ? `<i data-lucide="folder"></i><strong>Henüz yerel dosya yok</strong>mp3 / m4a dosyalarını buraya sürükle-bırak; IndexedDB'ye kaydedilir ve çevrimdışı oynar.`
      : state.libFilter === 'youtube'
        ? `<i data-lucide="youtube"></i><strong>Kütüphanede YouTube parçası yok</strong>Keşfet'te kartların <b>+</b> düğmesiyle parçaları kütüphanene ekle.`
        : `<i data-lucide="library"></i><strong>Kütüphane boş</strong>Keşfet'ten <b>+</b> ile parça ekle ya da yukarıya dosya sürükle.`;
  } else {
    $('#library-state').hidden = true;
    renderRowsInto(list, items, 'library');
  }
  icons();
}

/* --------------------- Yeni görünümler: beğeni / indirme / son --------------------- */
/* view adı verilirse yalnızca o görünüm ekrandayken satırlar çizilir
   (sayaç/özet her zaman güncellenir — görünmeyen listeyi çizmek boşa iş) */
/* renderSimpleList özet yazdıktan sonra offline dağılımını ekler */
function setListTally(sel, items) {
  const el = $(sel);
  if (!el) return;
  const base = el.textContent.split(' · ').slice(0, 2).join(' · ');
  el.textContent = base + offlineTallyText(items);
}

function renderSimpleList(listEl, stateEl, summaryEl, items, emptyIcon, emptyTitle, emptyDesc, ctx, view) {
  const list = $(listEl), box = $(stateEl), sum = $(summaryEl);
  if (!list || !box) return;
  if (sum) sum.textContent = `${items.length} parça · ${fmt(items.reduce((a, t) => a + (t.duration || 0), 0))}`;
  if (view && state.view !== view) return;   // gizli görünüm: sayaçlar yetti
  if (!items.length) {
    list.innerHTML = '';
    box.hidden = false;
    box.innerHTML = `<i data-lucide="${emptyIcon}"></i><strong>${emptyTitle}</strong>${emptyDesc}`;
  } else {
    box.hidden = true;
    renderRowsInto(list, items, ctx);
  }
  icons();
}

/* Bir liste için "kaç tanesi offline hazır / kaç tanesi internet istiyor"
   özeti: kullanıcı çevrimdışı kalmadan önce neyin eksik olduğunu görsün. */
function offlineTally(items) {
  const list = (items || []).filter(t => t && t.source === 'youtube');
  const off = list.filter(t => offlineRec(t)).length;
  return { total: list.length, off, miss: list.length - off };
}
function offlineTallyText(items) {
  const { total, off, miss } = offlineTally(items);
  if (!total) return '';
  if (!miss) return ` · ${off} parça offline hazır`;
  return ` · ${off}/${total} offline · ${miss} internet ister`;
}

function renderAllLists() {
  state.likedItems = state.likes.map(hydrate);
  state.dlItems = state.downloads.map(hydrate);
  state.recentItems = state.recent.map(hydrate);
  $('#nav-count-liked').textContent = state.likedItems.length;
  $('#nav-count-downloads').textContent = state.dlItems.length;
  $('#nav-count-recent').textContent = state.recentItems.length;
  $('#nav-count-local').textContent = state.library.length;
  renderSimpleList('#liked-list', '#liked-state', '#liked-summary', state.likedItems,
    'heart', 'Henüz beğenilen yok', 'Parçaların yanındaki <b>kalp</b> düğmesine bas; burada toplanır.', 'liked', 'liked');
  setListTally('#liked-summary', state.likedItems);
  renderSimpleList('#downloads-list', '#downloads-state', '#dl-summary', state.dlItems,
    'download', 'Henüz indirilen yok', 'Parçaların yanındaki <b>indir</b> düğmesiyle cihazına indir — internet olmadan da çalar.', 'downloads', 'downloads');
  updateOfflineSummary();                  // süre + offline boyut + cihaz kotası
  syncOfflineResume();                     // yarım iş kartı güncel kalsın
  renderSimpleList('#recent-list', '#recent-state', '#recent-summary', state.recentItems,
    'clock', 'Çalma geçmişin boş', 'Bir parça çaldığında burada görünür.', 'recent', 'recent');
  setListTally('#recent-summary', state.recentItems);
  if (state.view === 'liked')                 // öneriler yalnız o görünümde boyanır
    renderRecSection('liked-recs', state.likedItems,
      'Beğenilerine göre öneriler',
      'Geçmişin, beğeni benzerliğin ve kütüphanene göre derlendi — tıkla, çalsın.', true);
}

/* Beğen / beğenmekten çıkar */
function isLiked(t) { return !!(t && state.likes.some(x => x.key === t.key)); }
function toggleLike(track) {
  const t = track || current();
  if (!t) { toast('Önce bir parça seç', 'err'); return; }
  const i = state.likes.findIndex(x => x.key === t.key);
  const nowLiked = i < 0;
  if (nowLiked) { state.likes.unshift(cleanTrack(t)); toast(`“${t.title}” beğenildi`); }
  else { state.likes.splice(i, 1); toast('Beğenilerden çıkarıldı'); }
  saveLikes();
  refreshLikeUi(t, nowLiked);
  updatePlayerActions();
}

/* Hedefli DOM güncellemesi: beğeni değişince tüm listeleri yeniden çizmek
   yerine yalnız o parçanın satırlarındaki kalp düğmesi yerinde güncellenir.
   Tek istisna görünen "Beğenilenler" listesi — oraya satır eklenip çıkıyor,
   bu yüzden yalnız o liste yeniden çizilir. */
function rowsForKey(key) {
  return Array.from(document.querySelectorAll('.row[data-key]')).filter(r => r.dataset.key === key);
}
function refreshLikeUi(t, liked) {
  const cnt = $('#nav-count-liked');
  if (cnt) cnt.textContent = String(state.likes.length);
  rowsForKey(t.key).forEach(row => {
    const b = row.querySelector('[data-act="like"]');
    if (!b) return;
    b.classList.toggle('is-active', liked);
    b.setAttribute('aria-pressed', String(liked));
    b.title = liked ? 'Beğeniyi kaldır' : 'Beğen';
    b.setAttribute('aria-label', b.title);
  });
  if (state.view === 'liked') {
    state.likedItems = state.likes.map(hydrate);
    renderSimpleList('#liked-list', '#liked-state', '#liked-summary', state.likedItems,
      'heart', 'Henüz beğenilen yok',
      'Parçaların yanındaki <b>kalp</b> düğmesine bas; burada toplanır.', 'liked', 'liked');
    renderRecSection('liked-recs', state.likedItems, 'Beğenilerine göre öneriler',
      'Geçmişin, beğeni benzerliğin ve kütüphanene göre derlendi — tıkla, çalsın.', true);
  }
  icons();
}

/* Çalınan parçayı geçmişin başına yaz (en fazla 40 kayıt) */
function recordRecent(t) {
  if (!t || t.source === 'local' && !t.id) return;
  statsPlay(t);                          // Wrapped: çalma sayacı (oynatıcı cihazda)
  state.recent = state.recent.filter(x => x.key !== t.key);
  state.recent.unshift(cleanTrack(t));
  if (state.recent.length > 40) state.recent.length = 40;
  saveRecent();
  renderAllLists();
}

/* Oynatıcıdaki beğeni/indir düğmelerinin durumu */
function updatePlayerActions() {
  const t = current();
  const like = $('#btn-like'), dl = $('#btn-download');
  if (!like || !dl) return;
  const on = isLiked(t);
  like.classList.toggle('is-active', on);
  like.disabled = !t;
  like.title = !t ? 'Önce bir parça seç' : on ? 'Beğeniyi kaldır' : 'Beğen';
  like.setAttribute('aria-pressed', String(on));
  like.setAttribute('aria-label', like.title);
  dl.disabled = !t;
  const offNow = offlineRec(t);
  dl.classList.toggle('is-active', !!offNow);
  dl.title = !t ? 'Önce bir parça seç'
    : offNow ? 'Zaten offline — üzerine yazmak için tıkla'
      : (t.source === 'local' ? 'Dosyayı cihaza indir' : 'YouTube sesini indir (m4a)');
  icons();
}

/* ------------------------- Açılır oynatıcı (pop-out) ------------------------- */
/* Ana oynatıcıdan ayrı, her zaman üstte duran küçük bir pencere (popout.html).
   İletişim BroadcastChannel üzerinden: pop-out komutları iletir,
   ana pencere çalma durumunu ve parça bilgisini yayınlar. */
const PO_CHANNEL = 'fadewave-popout';
let poWin = null;            // açılan pencere referansı
let poCh = null;             // BroadcastChannel
let poHelloAt = 0;           // pop-out'un son “buradayım” zamanı

/* Pop-out canlı mı? Klasik pencerede referans yeter; Document PiP
   penceresini ana pencere açmadığı için (pop-out kendi açar) referans
   olmayabilir — o durumda son hello zamanına bakılır. */
function poLive() {
  if (poWin && !poWin.closed) return true;
  return Date.now() - poHelloAt < 8000;
}

function poStateMsg() {
  const img = $('#pl-art img');
  const t = current();
  return {
    type: 'state',
    title: $('#pl-title').textContent,
    artist: $('#pl-artist').textContent,
    art: img ? (img.getAttribute('src') || '') : '',
    icon: /file-audio/.test($('#pl-art').innerHTML) ? 'file-audio' : 'music-2',
    playing: state.playing,
    has: !!t,
    key: t ? t.key : '',
    /* söz paneli için canlı konum: ana pencere saati, kumandada senkron saat */
    pos: iAmMaster() ? getPosition() : guestClockNow(),
    dur: iAmMaster() ? getDuration() : (lastHostState ? (+lastHostState.dur || 0) : 0),
    ts: Date.now()
  };
}

/* Söz paneli (pop-out): satırlar değiştiğinde tek seferde gönderilir —
   her durum paketinde değil (imza karşılaştırmasıyla gereksiz trafik yok). */
let poLySig = '';
function poLyricsSig() {
  const t = lyricsTrack();
  return (t ? t.key : '') + '#' + (lyrics.rev || 0) + '#' + lyrics.lines.length + '#' + (lyrics.plain || '').length + '#' + (lyrics.offset || 0);
}
function broadcastPoLyrics(force) {
  if (!poCh || !poLive()) return;
  const sig = poLyricsSig();
  if (!force && sig === poLySig) return;
  poLySig = sig;
  try {
    poCh.postMessage({
      type: 'lyrics', sig,
      plain: lyrics.plain || '',
      lines: lyrics.lines.map(l => ({ t: Math.max(0, +(l.t + (lyrics.offset || 0)).toFixed(3)), text: l.text }))
    });
  } catch (e) {}
}

/* Ana pencerede bir şey değişince pop-out'a bildir (pencere açıksa) */
function broadcastPopout() {
  if (!poCh || !poLive()) return;
  try { poCh.postMessage(poStateMsg()); } catch (e) {}
  broadcastPoLyrics();
}

/* Ana pencere açık olduğu sürece kanalı dinlette (pop-out her açıldığında değil de
   baştan kurulur ki pencere yeniden yüklense bile anında eşleşsin) */
function poEnsure() {
  if (poCh || !('BroadcastChannel' in window)) return poCh;
  poCh = new BroadcastChannel(PO_CHANNEL);
  poCh.onmessage = e => {
    const m = e.data || {};
    if (m.type === 'hello') {
      poHelloAt = Date.now();
      try { poCh.postMessage(poStateMsg()); } catch (err) {}
      broadcastPoLyrics(true);          // açılışta sözler de hemen gitsin
    }
    /* 'bye' yok: pencere yeniden kullanıldığında eski belge de pagehide gönderir;
       canlılık her yerde poWin.closed kontrolüyle sürer */
    else if (m.type === 'cmd') {
      if (m.cmd === 'playpause') togglePlay();
      else if (m.cmd === 'next') goNext();
      else if (m.cmd === 'prev') goPrev();
      else if (m.cmd === 'seek' && isFinite(+m.v)) seekTo(Math.max(0, +m.v));   // pop-out söz satırına tıkladı
      else if (m.cmd === 'pin') togglePopoutPin();                               // her zaman üstte
      else if (m.cmd === 'focus') { try { window.focus(); } catch (err) {} }
    }
  };
  return poCh;
}

/* Her zaman üstte: destekleyen tarayıcılarda Document Picture-in-Picture
   (işletim sistemi düzeyinde üstte kalır), desteklemeyende klasik pencere. */
function diPSupported() {
  return !!(window.documentPictureInPicture && typeof window.documentPictureInPicture.requestWindow === 'function');
}
function closePopoutWin() {
  if (poWin && !poWin.closed) { try { poWin.close(); } catch (e) {} }
  poWin = null;
}
function togglePopoutPin() {
  const on = !store.get('poPin', false);
  store.set('poPin', on);
  const wantPip = on && diPSupported();
  const isPip = !!(poWin && poWin.__fwPip && !poWin.closed);
  if (wantPip === isPip && poWin && !poWin.closed) { broadcastPopout(); return; }  // aynı mod → durumu tazele
  closePopoutWin();
  if (on && !diPSupported()) toast('Tarayıcın “her zaman üstte” penceresini desteklemiyor — yönergeler pop-out içinde', 'err');
  setTimeout(() => openPopout(), 90);
}
async function openPopoutPip() {
  try {
    /* Gerçek always-on-top pencere: 380×140 mini oynatıcı (söz paneli açıkken daha uzun).
       js/pip.js tema değişkenlerini ve göreli yolları PiP belgesine taşır. */
    const w = window.fwPip
      ? await window.fwPip.open({ width: 380, height: store.get('poLy', false) ? 420 : 140 })
      : null;
    if (!w) throw new Error('Document PiP yok');
    w.__fwPip = true;
    w.addEventListener('pagehide', () => { if (poWin === w) poWin = null; });
    poWin = w;
    poLySig = '';                        // yeni pencere sözleri de istesin
    setTimeout(() => { broadcastPopout(); broadcastPoLyrics(true); }, 260);
    toast('Açılır oynatıcı artık her zaman üstte');
  } catch (e) {
    store.set('poPin', false);
    toast('Her zaman üstte pencere açılamadı — klasik açılır oynatıcı kullanılıyor', 'err');
    openPopout();
  }
}

function openPopout() {
  if (poWin && !poWin.closed) { try { poWin.focus(); } catch (e) {} return; }   // zaten açıksa odakla
  /* PiP penceresini pop-out kendi açtıysa referansımız yok — hello ile takip edilir */
  if (poLive()) { toast('Açılır oynatıcı zaten açık'); return; }
  if (!('BroadcastChannel' in window)) { toast('Tarayıcın açılır oynatıcıyı desteklemiyor', 'err'); return; }
  poEnsure();

  /* tercih: her zaman üstte (Document PiP) — destek yoksa klasik pencereye düş */
  if (store.get('poPin', false) && diPSupported()) { openPopoutPip(); return; }

  /* kullanım boyutu: kontrollerin sığması için ~210px (söz paneli açıkken 580px).
     resizeTo dış ölçü kabul ettiği için başlık çubuğu payı da bırakılır. */
  const w = 420, h = store.get('poLy', false) ? 580 : 210;   // söz paneli tercihi kalıcı
  const left = Math.max(0, Math.round((screenX || 0) + innerWidth - w - 24));
  const top = Math.max(0, Math.round((screenY || 0) + innerHeight - h - 48));
  poWin = window.open('popout.html', 'fadewave-popout',
    `popup=yes,width=${w},height=${h},left=${left},top=${top},resizable=yes,scrollbars=no`);
  if (!poWin) { toast('Açılır oynatıcı açılamadı — pop-up engelleyiciyi kontrol et', 'err'); return; }
  /* tarayıcı pencere boyutu isteğini yok sayarsa zorla */
  try { poWin.resizeTo(w, h); poWin.moveTo(left, top); } catch (e) {}
  toast('Açılır oynatıcı açıldı');
}

/* ---------------------------- İndirme ---------------------------- */
const dlBusy = new Set();

function setDlBusy(btn, busy) {
  if (!btn) return;
  if (busy) { btn.dataset.oldHtml = btn.innerHTML; btn.classList.add('is-busy'); btn.disabled = true; btn.innerHTML = '<i data-lucide="loader-2"></i>'; }
  else { btn.classList.remove('is-busy'); btn.disabled = false; if (btn.dataset.oldHtml) btn.innerHTML = btn.dataset.oldHtml; }
  icons();
}

function safeFileName(s) {
  return String(s || 'ses').replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120) || 'ses';
}

function recordDownload(t, saved) {
  const entry = cleanTrack(t);
  /* Dosya gerçekten cihaza yazıldı mı? Satırda ve ipuçlarında gösterilir. */
  if (saved && (saved.to === 'folder' || saved.to === 'android')) {
    entry.fileTo = saved.to;
    entry.filePath = `${saved.folder || (saved.to === 'android' ? 'Music/FadeWave' : dlFolderLabel())}/${saved.name}`;
    entry.fileAt = Date.now();
  }
  state.downloads = state.downloads.filter(x => x.key !== t.key);
  state.downloads.unshift(entry);
  if (state.downloads.length > 120) state.downloads.length = 120;
  saveDownloads();
  renderAllLists();
}

/* Blobu tarayıcının normal indirme akışına ver (dosya cihaza iner) */
function saveBlobToDevice(blob, fname, revokeMs = 20000) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fname;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), revokeMs);
}

/* YouTube sesini tünelden indirir. Hem tek şarkı indirmesi hem de listenin
   offline'a alınması bu yolu kullanır → tek kod, tek davranış. */
async function fetchYtAudioBlob(t, btn, onProg) {
  if (!navigator.onLine) throw new Error('OFF');
  if (btn) btn.title = 'Ses akışı hazırlanıyor…';
  const res = await resolveYTAudio(t.videoId, { force: true, ms: 9000 });
  if (!res) throw new Error('NOAUDIO');
  const ctrl = new AbortController();
  const timer = setTimeout(() => { try { ctrl.abort(); } catch (e) {} }, 180000);
  let r = null;
  try {
    /* tünelleri sırayla dene: takılan/CORS'lu/5xx olan bir sonrakine geç
       (uç başına 25 sn zaman aşımı — tüm çağrı 180 sn'lik genel sınıra sığar) */
    /* proxy uçları + son çare çözümlenmiş doğrudan URL (bazı ağlarda googlevideo
       CORS başlığı gönderir; CORS yoksa istek anında düşer, kayıp yok) */
    /* SIRA ÖNEMLİ: `local=true` URL'si örneğin kendi origin'inden gelir →
       CORS'lu, 302 yok, fetch edilebilir. Proxy /latest_version uçları 302 ile
       companion'a gidiyor ve redirect CORS'suz olduğu için fetch'te düşüyordu
       (offline indirmenin "FETCH" hatası buydu). */
    const urls = (res && res.url ? [res.url] : []).concat(ytAudioProxyUrls(res, t.videoId));
    for (const u of urls) {
      if (ctrl.signal.aborted) break;
      const ac = new AbortController();
      const perTry = setTimeout(() => { try { ac.abort(); } catch (e) {} }, 25000);
      const onOuter = () => { try { ac.abort(); } catch (e) {} };
      ctrl.signal.addEventListener('abort', onOuter, { once: true });
      try {
        const rr = await fetch(u, { signal: ac.signal });
        const ct = String((rr && rr.headers.get('content-type')) || '').toLowerCase();
        if (rr && rr.ok && ct.indexOf('text/html') !== 0) { r = rr; break; }
        if (rr && rr.body && rr.body.cancel) { try { await rr.body.cancel(); } catch (e) {} }
      } catch (e) { /* sıradaki tünel */ }
      finally {
        clearTimeout(perTry);
        ctrl.signal.removeEventListener('abort', onOuter);
      }
    }
  } finally { clearTimeout(timer); }
  if (!r) throw new Error('FETCH');
  const ct = String(r.headers.get('content-type') || '').toLowerCase();
  if (ct.indexOf('text/html') === 0) throw new Error('FETCH');

  /* büyük dosyalarda akışla oku, düğmede yüzde göster */
  let blob;
  const total = +(r.headers.get('content-length') || 0);
  if (r.body && r.body.getReader && total > 2 * 1024 * 1024) {
    const reader = r.body.getReader();
    const chunks = [];
    let got = 0, lastPct = -1;
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      chunks.push(part.value);
      got += part.value.length;
      const pct = Math.min(99, Math.round((got / total) * 100));
      if (pct >= lastPct + 5) {
        lastPct = pct;
        if (btn) btn.title = `%${pct} indiriliyor…`;
        if (onProg) { try { onProg(pct, got, total); } catch (e) {} }
      }
    }
    blob = new Blob(chunks, { type: (ct.split(';')[0] || 'audio/mp4') });
  } else {
    blob = await r.blob();
  }
  if (!blob || !blob.size) throw new Error('FETCH');
  /* Eksik indirme: sunucu boyutu bildirdiyse blob onunla tutmalı. Aksi hâlde
     yarım m4a diske yazılıp "indirildi" denmemeli. */
  if (total > 0 && blob.size < total * 0.92) throw new Error('PARTIAL');
  if (onProg) { try { onProg(100, blob.size, total || blob.size); } catch (e) {} }
  return { blob, ext: res.ext || '' };
}

async function downloadTrack(track, btn, opts = {}) {
  const t = track || current();
  if (!t) { toast('Önce bir parça seç', 'err'); return; }
  if (dlBusy.has(t.key)) return;
  /* Klasör hiyerarşisi: parçanın listesi (yoksa "Tekli İndirmeler") */
  const plName = cleanFolderName(opts.playlistName || playlistNameForTrack(t));
  /* Nereye kaydedileceğini kullanıcıya sor/bildir: klasör seçili değilse bir kez */
  const target = await askDownloadTarget({ reason: `“${t.title}”` });
  const dest = target.kind === 'android' ? `Music/FadeWave/${plName}`
    : target.kind === 'folder' ? `${dlFolderLabel()}/${plName}`
      : 'tarayıcının indirme klasörü (genelde İndirilenler)';
  /* Zaten indirilmişse tekrar indirme: veri harcamadan haber ver, isteyene
     üzerine yazma şansı bırak. */
  if (offlineRec(t) && !opts.force) {
    const rec = offlineRec(t);
    /* Offline kopya varsa internetten tekrar indirme: doğrudan IndexedDB'deki
       Blob'u seçili klasöre (klasör yoksa tarayıcı indirmelerine) aktar. */
    if (rec && rec.blob) {
      dlBusy.add(t.key);
      setDlBusy(btn, true);
      try {
        const fname = dlFileName(t, /\.webm$/i.test(rec.name || '') ? 'weba' : 'm4a');
        const saved = await deliverBlob(rec.blob, fname, plName);
        recordDownload(t, saved);
        toast(`Kopyalandı → ${dlSavedLabel(saved)}`);
      } catch (e) {
        console.warn('[FadeWave] offline kopya aktarılamadı:', e);
        toast('Offline kopya aktarılamadı — tekrar indirmeyi dene', 'err');
      } finally {
        dlBusy.delete(t.key);
        setDlBusy(btn, false);
      }
      return;
    }
    toastAction(`“${t.title}” zaten offline — cihazda kayıtlı`, 'Üzerine yaz',
      () => downloadTrack(t, null, { force: true }), 'ok');
    return;
  }
  dlBusy.add(t.key);
  setDlBusy(btn, true);
  try {
    if (t.source === 'local') {
      const rec = state.library.find(r => r.id === t.id);
      if (!rec || !rec.blob) throw new Error('NOFILE');
      await new Promise(r => setTimeout(r, 250));   // indirme durumu gözlensin
      const fname = (t.name || safeFileName(t.title)) + (/\.[a-z0-9]+$/i.test(t.name || '') ? '' : '.mp3');
      const saved = await deliverBlob(rec.blob, fname, plName);
      recordDownload(t, saved);
      toast(`Kaydedildi → ${dlSavedLabel(saved)}`);
    } else {
      /* YouTube: örnek sunucu üzerinden CORS'lu ses tüneliyle indir */
      dlProgStart(t.title, dest);
      const { blob, ext } = await fetchYtAudioBlob(t, btn, (pct, got, total) =>
        dlProgSet(pct, total ? `${(got / 1048576).toFixed(1)} / ${(total / 1048576).toFixed(1)} MB` : ''));
      /* Dosya adı: "Sanatçı - Şarkı Adı.m4a" (yasak karakterler temizlenir) */
      const fname = dlFileName(t, ext);
      const saved = await deliverBlob(blob, fname, plName);
      /* Aynı blob IndexedDB'ye de yazılır → internet kesilince de çalar */
      let cached = false;
      try { cached = !!(await saveOfflineCopy(t, blob, ext)); }
      catch (e) {
        console.warn('[FadeWave] offline kayıt başarısız:', e);
        if (e && e.quota) toast('Cihazda yer kalmadı — dosya indirildi, offline kopya atlandı', 'err');
      }
      recordDownload(t, saved);
      dlProgDone(saved);
      const mb = (blob.size / 1048576).toFixed(1);
      toast(`İndirildi → ${dlSavedLabel(saved)} · ${mb} MB${cached ? ' · offline hazır' : ''}`);
    }
  } catch (err) {
    dlProgFail();
    const m = err && err.message;
    if (m === 'OFF') toast('Çevrimdışısın — YouTube parçası için internet gerekli', 'err');
    else if (m === 'NOAUDIO') toastAction('Ses akışı bulunamadı — örnek sunucular yanıt vermiyor', "YouTube'da aç", () => openOnYouTube(t));
    else if (m === 'FETCH') toastAction('İndirme reddedildi — sunucu indirmeye izin vermedi', "YouTube'da aç", () => openOnYouTube(t));
    else if (m === 'NOFILE') toast('Dosya bu cihazda yok — önce Kütüphane’den ekle', 'err');
    else if (m === 'PARTIAL') toast('İndirme eksik geldi — bağlantı kesildi, yeniden dene', 'err');
    else if (m === 'NOSPACE') toast('Cihazda yeterli yer yok — yer açıp tekrar dene', 'err');
    else {
      /* ham hata metni kullanıcıya gösterilmez (TypeError/abort gürültüsü) */
      console.warn('[FadeWave] indirme hatası:', err);
      toast('İndirme tamamlanamadı — bağlantını kontrol edip yeniden dene', 'err');
    }
  } finally {
    dlBusy.delete(t.key);
    setDlBusy(btn, false);
    if (btn) btn.title = t.source === 'local' ? 'Dosyayı cihaza indir' : 'YouTube sesini indir (m4a)';
  }
}

/* --------------------- Çalma listeleri (çoklu) --------------------- */
function renderPlaylists() {
  const grid = $('#playlists-grid');
  $('#nav-count-playlists').textContent = state.playlists.length;
  /* ayrı liste sayfası: bir liste açıkken kart ızgarası ve "Çalma Sırası"
     gizlenir, sayfa tamamen o listeye ait olur */
  const viewEl = $('#view-playlists');
  const remoteDetail = typeof activeRemotePlaylist === 'function' ? !!activeRemotePlaylist() : false;
  if (viewEl) viewEl.classList.toggle('is-detail', remoteDetail || !!(state.activePlaylist && findPlaylist(state.activePlaylist)));
  if (state.view === 'playlists') {          // kart ızgarası yalnızca o görünümde
    if (!state.playlists.length) {
      grid.innerHTML = '';
      $('#playlists-empty').hidden = false;
      $('#playlists-empty').innerHTML = `<i data-lucide="list-music"></i><strong>Henüz liste yok</strong>“Yeni liste” ile başla; parçaları satırlardaki <b>liste</b> düğmesiyle ekle.`;
    } else {
      $('#playlists-empty').hidden = true;
      grid.innerHTML = state.playlists.map(plCardHtml).join('');
    }
    icons();
  }
  renderSidePlaylists();   // sol menü her zaman görünür
  renderPlaylist(); // alttaki çalma sırası bölümü
}

/* Sol menüdeki liste yönetimi (oluştur / aç / adlandır / sil) */
function renderSidePlaylists() {
  const ul = $('#side-pl-list');
  if (!ul) return;
  const empty = $('#side-pl-empty');
  if (empty) empty.hidden = state.playlists.length > 0;
  /* vurgu yalnız liste sayfasındayken yanar — başka görünüme geçince söner */
  const activeId = (state.view === 'playlists' && state.activePlaylist) ? state.activePlaylist : null;
  ul.innerHTML = state.playlists.map(p => `<li class="side-pl${activeId === p.id ? ' is-active' : ''}" data-side-pl="${esc(p.id)}">
      <button class="side-pl-name" data-side-act="open" title="${esc(p.name)}">${esc(p.name)}</button>
      <span class="side-pl-count">${p.items.length}</span>
      <span class="side-pl-actions">
        <button class="icon-btn sm" data-side-act="rename" title="Yeniden adlandır"><i data-lucide="pencil"></i></button>
        <button class="icon-btn sm" data-side-act="del" title="Listeyi sil"><i data-lucide="trash-2"></i></button>
      </span>
    </li>`).join('');
  icons();
  if (typeof renderSideRemote === 'function') renderSideRemote();   // bağlı cihaz bölümü
}

function bindSidePlaylists() {
  $('#btn-side-new-pl').addEventListener('click', async () => {
    const name = await openNameDialog({ title: 'Yeni çalma listesi', label: 'Liste adı', ok: 'Oluştur' });
    if (name === null) return;
    const p = createPlaylist(name);
    setView('playlists');
    openPlaylist(p.id);
  });
  $('#side-pl-list').addEventListener('click', e => {
    const li = e.target.closest('[data-side-pl]');
    if (!li) return;
    const p = findPlaylist(li.dataset.sidePl);
    if (!p) return;
    const act = e.target.closest('[data-side-act]');
    const a = act ? act.dataset.sideAct : 'open';
    if (a === 'rename') {
      openNameDialog({ title: 'Listeyi yeniden adlandır', label: 'Yeni liste adı', value: p.name, ok: 'Kaydet' })
        .then(v => { if (v !== null) renamePlaylist(p.id, v); });
    }
    else if (a === 'del') {
      confirmDialog({ title: 'Listeyi sil', text: `“${p.name}” listesi silinsin mi? Parçalar kütüphaneden silinmez.` })
        .then(ok => { if (ok) deletePlaylist(p.id); });
    }
    else { setView('playlists'); openPlaylist(p.id); }   // ayrı liste sayfası
  });
}

function plCardHtml(p) {
  const covers = p.items.map(t => coverUrl(t)).filter(Boolean).slice(0, 4)
    .map(u => `<img src="${IMG_PH}" data-src="${esc(u)}" decoding="async" alt="" loading="lazy" onerror="this.style.display='none'">`).join('');
  const sum = p.items.reduce((a, t) => a + (t.duration || 0), 0);
  return `<article class="playlist-card${state.activePlaylist === p.id ? ' is-active' : ''}" data-pl="${esc(p.id)}">
    <div class="pc-cover">${covers || `<span class="pc-empty"><i data-lucide="music-2"></i></span>`}</div>
    <div>
      <div class="pc-name">${esc(p.name)}</div>
      <div class="pc-sub">${p.items.length} parça · ${fmt(sum)}</div>
    </div>
    <div class="pc-actions">
      <button class="btn btn-primary sm" data-pl-act="play"><i data-lucide="play"></i> Oynat</button>
      <button class="btn btn-ghost sm" data-pl-act="rename" title="Yeniden adlandır"><i data-lucide="pencil"></i></button>
      <button class="btn btn-ghost sm text-red" data-pl-act="del" title="Listeyi sil"><i data-lucide="trash-2"></i></button>
    </div>
  </article>`;
}

function openPlaylist(id) {
  state.activePlaylist = id;
  state.remotePl = null;                    // yerel liste açıldı: uzak detay kapanır
  $('#playlist-detail').hidden = false;
  renderPlaylists();                         // kartlar + liste detayı tek turda
  $('#playlist-detail').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function closePlaylist(silent) {
  state.activePlaylist = null;
  state.remotePl = null;
  $('#playlist-detail').hidden = true;
  const v = $('#view-playlists'); if (v) v.classList.remove('is-detail');   // ızgara geri gelsin
  if (!silent) renderPlaylists();
  if (typeof renderSideRemote === 'function') renderSideRemote();
}

function renderPlaylistDetail() {
  /* Uzak liste (bağlı cihaz): aynı detay paneli kullanılır ama SALT OKUNUR —
     parçalar çalar/kuyruğa girer, kalıcı liste yalnız “kopyala” ile oluşur. */
  const rp = typeof activeRemotePlaylist === 'function' ? activeRemotePlaylist() : null;
  const p = rp || findPlaylist(state.activePlaylist);
  if (!p) { closePlaylist(true); return; }
  if (!rp && repairPlaylist(p)) savePlaylists();   // eksik/anahtar kayıtları onar
  state.plItems = p.items.slice();
  $('#pl-detail-name').textContent = p.name;
  const offN = p.items.filter(t => offlineRec(t)).length;
  const plBtn = $('#btn-pl-offline');
  if (plBtn) plBtn.hidden = !!rp;             // uzak listede cihaz indirmesi yok
  if (plBtn && !rp) {
    const miss = p.items.filter(t => t && t.source === 'youtube' && t.videoId && !offlineRec(t)).length;
    plBtn.innerHTML = `<i data-lucide="hard-drive-download"></i> ${miss ? `Kalan ${miss} parçayı indir` : 'Tümü offline'}`;
    plBtn.disabled = !miss;
    if (!miss) plBtn.title = 'Bu listedeki her şey cihazda';
  }
  $('#pl-detail-summary').textContent = `${p.items.length} parça · ${fmt(p.items.reduce((a, t) => a + (t.duration || 0), 0))}`
    + (rp ? ` · ${peerLabel()} · geçici` : (offN ? ` · ${offN} offline` : ''));
  /* Uzak detayda yalnız oynatma/kuyruk ve “kopyala” açık; yerel listeye
     yazan düğmeler gizlenir (yanlış listeyi değiştirmesinler). */
  const rb = $('#pl-detail-remote'); if (rb) rb.hidden = !rp;
  const rCopy = $('#btn-pl-remote-copy'); if (rCopy) rCopy.hidden = !rp;
  ['btn-pl-add-local', 'btn-pl-share', 'btn-pl-export', 'btn-pl-delete', 'vt-pldetail'].forEach(id => {
    const b = $('#' + id); if (b) b.hidden = !!rp;
  });
  const rSel = document.querySelector('#playlist-detail [data-sel="pldetail"]');
  if (rSel) rSel.hidden = !!rp;
  renderOfflineJob();                    // liste değişse de süren indirme görünür kalsın
  const list = $('#pldetail-list');
  if (state.view !== 'playlists') return;    // detay satırları yalnızca o görünümde
  if (!p.items.length) {
    list.innerHTML = '';
    $('#pldetail-state').hidden = false;
    $('#pldetail-state').innerHTML = `<i data-lucide="list-video"></i><strong>Liste boş</strong>Kütüphane veya Keşfet'te bir satırdaki <b>liste</b> düğmesiyle parça ekle ya da <b>Dosya ekle</b> ile cihazından ses dosyası at.`;
  } else {
    $('#pldetail-state').hidden = true;
    renderRowsInto(list, p.items, 'pldetail');
  }
  /* listenin altında öneriler — kartlardan doğrudan BU listeye ekleme */
  if (rp) { $('#pl-recs').hidden = true; }
  else renderRecSection('pl-recs', p.items, `“${p.name}” için öneriler`,
    'Bu listedeki sanatçılara benzeyen parçalar — dinleme geçmişinle puanlandı.', true, p.id);
  icons();
}

/* --------------- Listenin tamamını offline'a alma (kuyruk) ---------------
   Aynı anda en fazla 2 indirme: mobil veriyi ve örnek sunucuyu boğmadan
   ilerler. Zaten offline olanlar atlanır, başarısızlar sonda toplanır. */
const OFFLINE_PARALLEL = 2;
const offlineJob = {
  token: 0, active: false, paused: false, cancelled: false,
  queue: [], total: 0, done: 0, ok: 0, failed: [], running: 0, plId: null, plName: '',
  dest: '',                      // dosyaların yazıldığı klasör (arayüzde gösterilir)
  writeFiles: false,             // bu işte dosyalar cihaza yazılıyor mu
  written: 0, writeFail: 0       // gerçekten yazılan / yazılamayan dosya sayısı
};

/* --- Yarım kalan indirme kuyruğu ---------------------------------------
   Sayfa yenilenirse/sekme kapanırsa kuyruk kaybolmasın: tamamlanmamış
   parçalar localStorage'da tutulur; açılışta "Devam et" olarak sunulur
   (kendiliğinden başlamaz — mobil veri sürprizi olmasın). */
const OFFLINE_JOB_KEY = 'offlineJob';
function offlineJobPersist() {
  if (!offlineJob.active) return;
  const pending = offlineJob.queue.filter(x => x.state !== 'done').map(x => cleanTrack(x.t));
  if (!pending.length) { store.del(OFFLINE_JOB_KEY); return; }
  try {
    store.set(OFFLINE_JOB_KEY, {
      at: Date.now(), title: offlineJob.title || '', plId: offlineJob.plId || null,
      tracks: pending.slice(0, 120)
    });
  } catch (e) {}
}
function offlineJobClear() { store.del(OFFLINE_JOB_KEY); syncOfflineResume(); }

/* Kayıtlı yarım işi oku (yan etkisi yok) */
function offlineResumeState() {
  const saved = store.get(OFFLINE_JOB_KEY, null);
  if (!saved || !Array.isArray(saved.tracks) || !saved.tracks.length) return null;
  const list = saved.tracks.filter(t => t && t.source === 'youtube' && t.videoId && !offlineRec(t));
  if (!list.length) return null;
  return { list, title: saved.title || '', plId: saved.plId || null };
}

/* İndirilenler görünümündeki kalıcı kart: toast kaçsa da iş kaybolmaz */
function syncOfflineResume() {
  const box = $('#dl-resume');
  if (!box) return;
  if (offlineJob.active) { box.hidden = true; return; }
  const st = offlineResumeState();
  if (!st) { box.hidden = true; return; }
  box.hidden = false;
  const txt = $('#dl-resume-text');
  if (txt) txt.textContent = `${st.list.length} parça tamamlanmadı${st.title ? ` · ${st.title}` : ''} — kaldığı yerden sürdür`;
}

function resumeOfflineJob() {
  const st = offlineResumeState();
  if (!st) { syncOfflineResume(); toast('Sürdürülecek indirme yok'); return; }
  startOfflineFor(st.list, st.title || 'Kaldığı yerden', st.plId);
}

function bindOfflineResume() {
  const go = $('#dl-resume-go'), drop = $('#dl-resume-drop');
  if (go) go.addEventListener('click', resumeOfflineJob);
  if (drop) drop.addEventListener('click', () => {
    offlineJobClear();
    toast('Yarım indirme kaydı silindi');
  });
  /* Sekme kapanırken/arka plana geçerken son ilerleme de yazılsın */
  const save = () => { if (offlineJob.active) offlineJobPersist(); };
  window.addEventListener('pagehide', save);
  document.addEventListener('visibilitychange', () => { if (document.hidden) save(); });
}

function maybeResumeOfflineQueue() {
  const st = offlineResumeState();
  if (!st) { offlineJobClear(); return; }
  syncOfflineResume();
  toastAction(`Yarım kalan indirme: ${st.list.length} parça`, 'Devam et', resumeOfflineJob);
}

function offlineUi() {
  return {
    box: $('#pl-offline'), txt: $('#pl-offline-text'), fill: $('#pl-offline-fill'),
    note: $('#pl-offline-note'), pause: $('#pl-offline-pause'),
    /* her görünümde görünen çubuk */
    gbox: $('#off-job'), gtxt: $('#off-job-txt'), gfill: $('#off-job-fill'),
    gnote: $('#off-job-note'), gpause: $('#off-job-pause')
  };
}
/* Duraklat/devam + iptal: hem liste kutusundan hem global çubuktan çağrılır */
function offlinePauseToggle() {
  if (!offlineJob.active) return;
  if (offlineJob.paused) {
    offlineJob.paused = false;
    renderOfflineJob();
    runOfflineQueue();
  } else {
    offlineJob.paused = true;          // süren indirmeler biter, yenisi başlamaz
    renderOfflineJob();
  }
}
function offlineCancelJob() {
  if (!offlineJob.active) return;
  const done = offlineJob.ok;
  offlineJob.cancelled = true;
  offlineJob.token++;                  // askıdaki işler bayatlar
  offlineJob.active = false;
  offlineJob.paused = false;
  offlineJobClear();
  const u = offlineUi();
  if (u.box) u.box.hidden = true;
  if (u.pause) u.pause.hidden = false;
  if (u.gbox) u.gbox.hidden = true;
  renderAllLists();
  toast(`İndirme iptal edildi — ${done} parça offline'a alındı`);
}

function renderOfflineJob() {
  const u = offlineUi();
  const pct = offlineJob.total ? Math.round((offlineJob.done / offlineJob.total) * 100) : 0;
  const noteTxt = (offlineJob.paused
    ? 'Duraklatıldı — devam etmek için “Devam et”'
    : offlineJob.running ? `${offlineJob.running} indirme sürüyor…` : 'Hazırlanıyor…')
    + (offlineJob.writeFail ? ` · ${offlineJob.writeFail} dosya yazılamadı` : '');
  const destTxt = offlineJob.dest ? ` → ${offlineJob.dest}` : '';
  if (u.box) {
    if (!offlineJob.active) u.box.hidden = true;
    else {
      u.box.hidden = false;
      u.txt.textContent = `${offlineJob.done} / ${offlineJob.total} tamamlandı`;
      u.fill.style.width = pct + '%';
      u.note.textContent = noteTxt + destTxt;
      if (u.pause) { u.pause.hidden = false; u.pause.textContent = offlineJob.paused ? 'Devam et' : 'Duraklat'; }
    }
  }
  if (u.gbox) {
    if (!offlineJob.active) u.gbox.hidden = true;
    else {
      if (u.gbox.hidden) { u.gbox.hidden = false; icons(); }
      u.gtxt.textContent = `${offlineJob.done} / ${offlineJob.total}`;
      u.gfill.style.width = pct + '%';
      u.gnote.textContent = noteTxt + (offlineJob.title ? ` · ${offlineJob.title}` : '') + destTxt;
      const pb = $('#off-job-pause');
      if (pb) pb.title = offlineJob.paused ? 'Devam et' : 'Duraklat';
    }
  }
}

async function offlineWorker(token) {
  for (;;) {
    if (token !== offlineJob.token || offlineJob.cancelled || offlineJob.paused) return;
    const next = offlineJob.queue.find(x => x.state === 'queued');
    if (!next) return;
    next.state = 'running';
    offlineJob.running++;
    renderOfflineJob();
    try {
      if (!offlineRec(next.t)) {
        const { blob, ext } = await fetchYtAudioBlob(next.t, null);
        if (token !== offlineJob.token) return;        // iptal: diske yazılmaz
        await saveOfflineCopy(next.t, blob, ext);
        /* Toplu indirme: cihazda bir hedef varsa (Android köprüsü / seçili
           klasör) dosya Music/FadeWave/{Liste}/ altına da yazılır. Hedef yoksa
           tarayıcı indirmeleri her parça için açılmasın: yalnız offline kopya. */
        let saved = null;
        if (offlineJob.writeFiles) {          // hedef gerçekten bir klasörse dosyayı yaz
          try {
            saved = await deliverBlob(blob, dlFileName(next.t, ext), offlineJob.plName);
            if (saved && (saved.to === 'folder' || saved.to === 'android')) offlineJob.written++;
            else offlineJob.writeFail++;      // sessizce kaybolmasın: say ve bildir
          } catch (e) {
            offlineJob.writeFail++;
            console.warn('[FadeWave] toplu indirme cihaza yazılamadı:', e);
          }
        }
        recordDownload(next.t, saved);
      }
      offlineJob.ok++;                                  // zaten offline → doğrudan sayılır
    } catch (e) {
      offlineJob.failed.push(next.t);
      console.warn('[FadeWave] offline indirme başarısız:', next.t && next.t.title, e);
    } finally {
      offlineJob.running = Math.max(0, offlineJob.running - 1);
      next.state = 'done';
      if (token === offlineJob.token) { offlineJob.done++; offlineJobPersist(); renderOfflineJob(); }
    }
  }
}

function finishOfflineJob() {
  const { ok: good, total, failed } = offlineJob;
  const { box, txt, fill, note, pause } = offlineUi();
  if (box) {
    box.hidden = false;
    txt.textContent = `${good} / ${total} indirildi`;
    fill.style.width = (total ? Math.round((good / total) * 100) : 0) + '%';
    note.textContent = (failed.length ? `${failed.length} parça başarısız` : 'Tümü cihazda — internet olmadan çalar')
      + (offlineJob.writeFail ? ` · ${offlineJob.writeFail} dosya klasöre yazılamadı` : '')
      + (offlineJob.dest ? ` → ${offlineJob.dest}` : '');
    if (pause) pause.hidden = true;
  }
  const u0 = offlineUi();
  if (u0.gbox) {
    u0.gbox.hidden = false;
    if (u0.gtxt) u0.gtxt.textContent = `${good} / ${total}`;
    if (u0.gfill) u0.gfill.style.width = (total ? Math.round((good / total) * 100) : 0) + '%';
    if (u0.gnote) u0.gnote.textContent = (failed.length ? `${failed.length} parça başarısız` : 'Tümü cihazda')
      + (offlineJob.writeFail ? ` · ${offlineJob.writeFail} dosya klasöre yazılamadı` : '')
      + (offlineJob.dest ? ` → ${offlineJob.dest}` : '');
  }
  if (failed.length) {
    try {
      store.set(OFFLINE_JOB_KEY, { at: Date.now(), title: 'Başarısızlar', plId: offlineJob.plId || null, tracks: failed.map(cleanTrack).slice(0, 120) });
    } catch (e) {}
  } else offlineJobClear();
  syncOfflineResume();
  setTimeout(() => {
    if (offlineJob.active) return;                    // bu arada yeni iş başladı
    const u = offlineUi();
    if (u.box) u.box.hidden = true;
    if (u.pause) u.pause.hidden = false;
    if (u.gbox) u.gbox.hidden = true;
  }, 8000);
  renderAllLists(); renderPlaylists();
  if (state.activePlaylist) renderPlaylistDetail();
  if (failed.length) toastAction(`${good} indirildi, ${failed.length} başarısız`, 'Eksikleri tekrar dene',
    () => startOfflineFor(failed, 'Eksikler'));
  else if (offlineJob.writeFail) toast(`${good} parça offline · ${offlineJob.writeFail} dosya klasöre yazılamadı — “Hepsini klasöre yaz” ile tekrar dene`, 'err');
  else toast(`${good} parça indirildi${offlineJob.dest ? ' → ' + offlineJob.dest : ''}`);
}

async function runOfflineQueue() {
  const token = offlineJob.token;
  const workers = Array.from({ length: OFFLINE_PARALLEL }, () => offlineWorker(token));
  await Promise.all(workers);
  if (token !== offlineJob.token || offlineJob.cancelled) return;
  if (offlineJob.paused) { renderOfflineJob(); return; }
  offlineJob.active = false;
  finishOfflineJob();
}

async function startOfflineFor(tracks, title, plId) {
  if (offlineJob.active) { toast('Zaten bir offline indirme sürüyor', 'err'); return; }
  const list = (tracks || []).filter(t => t && t.source === 'youtube' && t.videoId && !offlineRec(t));
  if (!list.length) {
    toastAction('Bu listede indirilecek parça yok — hepsi offline', 'İndirilenler', () => setView('downloads'));
    return;
  }
  if (!navigator.onLine) {
    toast('Çevrimdışısın — indirme için internet gerekli', 'err');
    return;
  }
  /* Hedef: seçili klasör yoksa sor. Klasör seçilmezse dosyalar cihaza yazılmaz;
     iş çubuğunda “uygulama içi çevrimdışı depo” olarak açıkça yazar. */
  const target = await askDownloadTarget({ bulk: true, reason: `“${title || 'Seçilen liste'}” · ${list.length} parça` });
  const plRec = plId ? findPlaylist(plId) : null;
  const plName = plRec ? cleanFolderName(plRec.name) : cleanFolderName(title || 'İndirilenler');
  const writeFiles = (target.kind === 'folder' || target.kind === 'android');
  const destText = !writeFiles
    ? 'uygulama içi çevrimdışı depo (dosya klasörü yok)'
    : dlDestLabelFor(plRec ? plRec.name : (title || 'İndirilenler'));

  /* Mobilde depolama/veri sürprizi olmasın: büyük işlerde önce onay */
  const estMb = Math.round(list.reduce((a, t) => a + (t.duration || 200), 0) * 0.016);
  if (list.length > 25 || estMb > 250) {
    const ok = await confirmDialog({
      title: 'Büyük indirme',
      text: `${list.length} parça indirilecek (~${estMb} MB). Mobil veri ve cihaz deposu kullanılır. Devam edilsin mi?`,
      ok: 'İndir'
    });
    if (!ok) return;
  }
  const space = await ensureFreeSpace(estMb * 1048576, `${list.length} parçalık indirme`);
  if (!space.ok) { toast('İndirme başlatılmadı — yer açıp tekrar dene'); return; }
  offlineJob.token++;
  Object.assign(offlineJob, {
    active: true, paused: false, cancelled: false, plId: plId || null,
    plName, dest: destText, writeFiles,
    queue: list.map(t => ({ t, state: 'queued' })),
    total: list.length, done: 0, ok: 0, failed: [], running: 0,
    written: 0, writeFail: 0
  });
  offlineJob.title = title || '';
  offlineJobPersist();
  syncOfflineResume();               // kart gizlenir, iş çubukta görünür
  renderOfflineJob();
  await runOfflineQueue();
}

function bindPlaylistOffline() {
  /* Beğenilenler / Son çalınanlar: tek tıkla "eksikleri offline yap" */
  const likedAll = $('#btn-liked-offline');
  if (likedAll) likedAll.addEventListener('click', () => startOfflineFor(state.likes, 'Beğenilenler'));
  const recentAll = $('#btn-recent-offline');
  if (recentAll) recentAll.addEventListener('click', () => startOfflineFor(state.recent, 'Son çalınanlar'));
  const dlLocal = $('#btn-dl-local');
  if (dlLocal) dlLocal.addEventListener('click', () => setView('local'));
  /* global çubuk düğmeleri */
  const gjPause = $('#off-job-pause');
  if (gjPause) gjPause.addEventListener('click', offlinePauseToggle);
  const gjCancel = $('#off-job-cancel');
  if (gjCancel) gjCancel.addEventListener('click', offlineCancelJob);

  const btn = $('#btn-pl-offline');
  if (btn) btn.addEventListener('click', () => {
    const p = findPlaylist(state.activePlaylist);
    if (!p) { toast('Önce bir çalma listesi aç', 'err'); return; }
    startOfflineFor(p.items, p.name, p.id);
  });
  const pause = $('#pl-offline-pause');
  if (pause) pause.addEventListener('click', offlinePauseToggle);
  const cancel = $('#pl-offline-cancel');
  if (cancel) cancel.addEventListener('click', offlineCancelJob);
}

/* Satır etkileşimleri (tek dinleyici) */
function rowTrack(ctx, idx) {
  if (ctx === 'queue') return state.queue[idx];
  if (ctx === 'library') return state.libItems[idx];
  if (ctx === 'pldetail') return state.plItems[idx];
  if (ctx === 'liked') return state.likedItems[idx];
  if (ctx === 'downloads') return state.dlItems[idx];
  if (ctx === 'recent') return state.recentItems[idx];
  return null;
}

function removeRow(ctx, idx, track) {
  if (ctx === 'queue') {
    const wasCurrent = idx === state.index;
    state.queue.splice(idx, 1);
    if (state.index > idx) state.index--;
    if (state.queue.length === 0) { state.index = -1; resetPlayer(); }
    else if (wasCurrent) { state.index = clamp(state.index, 0, state.queue.length - 1); loadCurrent(true); }
    saveQueue(); renderPlaylist();
  } else if (ctx === 'pldetail') {
    const p = findPlaylist(state.activePlaylist);
    if (!p) {
      if (state.remotePl) toast('Bağlı cihazın listesi salt okunur — “Kendi Kütüphaneme Kopyala” ile al', 'err');
      return;
    }
    p.items.splice(idx, 1);
    savePlaylists(); renderPlaylistDetail(); renderPlaylists();
  } else if (ctx === 'liked') {
    state.likes = state.likes.filter(t => t.key !== track.key);
    saveLikes(); renderAllLists();
    toast('Beğenilerden çıkarıldı');
  } else if (ctx === 'downloads') {
    /* İndirilenler satırını silmek = cihazdaki çevrimdışı kopyayı silmek:
       IndexedDB blob'u da gider, yer açılır. */
    const rec = offlineRec(track);
    const freed = rec ? (+rec.size || 0) : 0;
    state.downloads = state.downloads.filter(t => t.key !== track.key);
    saveDownloads();
    dropOffline(track.key).then(gone => {
      renderAllLists(); renderPlaylist(); updateOfflineSummary();
      toast(gone
        ? `Cihazdan silindi${freed ? ' · ' + sizeLabel(freed) + ' yer açıldı' : ''}`
        : 'Listeden kaldırıldı — cihazda kopyası yoktu');
    });
  } else if (ctx === 'recent') {
    state.recent = state.recent.filter(t => t.key !== track.key);
    saveRecent(); renderAllLists();
    toast('Geçmişten çıkarıldı');
  } else {
    if (track.source === 'local') deleteLocal(track.id);
    else {
      state.saved = state.saved.filter(t => t.key !== track.key);
      saveLibrary(); renderLibrary();
      toast('Kütüphaneden kaldırıldı');
    }
  }
}

/* ------------------------ Çoklu seçim ------------------------ */
/* Seçim modunda satır/kart tıklaması oynatmak yerine seçimi açar-kapar;
   seçilenler "Listeye ekle" ile tek hamlede çalma listesine gider. */
const SEL_CONT = { library: '#library-list', liked: '#liked-list', downloads: '#downloads-list', recent: '#recent-list', discover: '#view-discover', pldetail: '#pldetail-list' };

function selViewList(view) {
  if (view === 'discover') return state.results;
  if (view === 'library') return state.libItems;
  if (view === 'liked') return state.likedItems;
  if (view === 'downloads') return state.dlItems;
  if (view === 'recent') return state.recentItems;
  if (view === 'pldetail') return state.plItems;
  return [];
}

function updateSelBar() {
  const bar = $('#selbar');
  if (!bar) return;
  if (!state.selMode) { bar.hidden = true; return; }
  bar.hidden = false;
  const n = state.sel.size;
  $('#selbar-count').textContent = n ? `${n} parça seçildi` : 'Listeden veya kartlardan parça seç';
  $('#selbar-add').disabled = !n;
  /* toplu işlem düğmeleri: seçim yokken kapalı, Keşfet'te “Sil” anlamsız */
  ['selbar-queue', 'selbar-like', 'selbar-del'].forEach(id => {
    const b = $('#' + id);
    if (b) b.disabled = !n;
  });
  const del = $('#selbar-del');
  if (del) del.hidden = state.selView === 'discover';
}

function markSelDom() {
  const sel = SEL_CONT[state.selView];
  const cont = sel ? $(sel) : null;
  if (!cont) return;
  Array.from(cont.querySelectorAll('.card, .row')).forEach(el => {
    const t = state.selView === 'discover'
      ? state.results[+el.dataset.idx]
      : rowTrack(state.selView, +el.dataset.idx);
    el.classList.toggle('is-selected', !!(t && state.sel.has(t.key)));
  });
}

function clearSelDom() { $$('.row.is-selected, .card.is-selected').forEach(el => el.classList.remove('is-selected')); }

function toggleSelItem(el, track) {
  if (state.sel.has(track.key)) state.sel.delete(track.key); else state.sel.set(track.key, track);
  el.classList.toggle('is-selected', state.sel.has(track.key));
  updateSelBar();
}

function exitSelMode() {
  if (state.selView) { const sel = SEL_CONT[state.selView]; if (sel && $(sel)) $(sel).classList.remove('sel-mode'); }
  clearSelDom();
  state.sel.clear();
  state.selMode = false;
  state.selView = null;
  $$('[data-sel]').forEach(b => b.classList.remove('is-active'));
  updateSelBar();
}

function toggleSelMode(view) {
  if (state.selMode && state.selView === view) { exitSelMode(); return; }
  if (state.selMode) exitSelMode();
  const sel = SEL_CONT[view];
  if (!sel || !$(sel)) return;
  state.selMode = true;
  state.selView = view;
  $(sel).classList.add('sel-mode');
  $$('[data-sel]').forEach(b => b.classList.toggle('is-active', b.dataset.sel === view));
  updateSelBar();
}

function selAllVisible() {
  const view = state.selView;
  if (!view) return;
  state.sel.clear();
  (selViewList(view) || []).forEach(t => { if (t) state.sel.set(t.key, t); });
  markSelDom();
  updateSelBar();
}

function selClear() { state.sel.clear(); clearSelDom(); updateSelBar(); }

/* --- toplu işlemler: sıraya ekle / beğen / kaldır --- */
function selDone(msg) {
  state.sel.clear();
  clearSelDom();
  updateSelBar();
  if (msg) toast(msg);
}

function selQueue() {
  const picked = Array.from(state.sel.values());
  if (!picked.length) return;
  /* Sıralama seçim MAP'inin tıklama sırası değil, EKRANDAKİ sıra olmalı;
     aksi hâlde çoklu seçim karışık sırayla kuyruğa düşer. */
  const order = new Map();
  (selViewList(state.selView) || []).forEach((t, i) => { if (t) order.set(t.key, i); });
  const rank = t => (order.has(t.key) ? order.get(t.key) : 1e9);
  const tracks = picked.slice().sort((a, b) => rank(a) - rank(b));
  const have = new Set(state.queue.map(t => t.key));   // tek geçişte O(1) kontrol
  const add = tracks.filter(t => !have.has(t.key));
  if (!add.length) { toast('Seçilenler zaten sırada'); selDone(); return; }
  const wasEmpty = state.queue.length === 0;
  state.queue.push(...add);            // hepsi TEK hamlede, atlama yok
  if (wasEmpty) state.index = 0;
  saveQueue();
  renderPlaylist();
  if (wasEmpty) loadCurrent(true);
  selDone(`${add.length} parça sıraya eklendi`);
}

function selLike() {
  const tracks = Array.from(state.sel.values());
  if (!tracks.length) return;
  let n = 0;
  tracks.forEach(t => {
    if (state.likes.some(x => x.key === t.key)) return;
    state.likes.unshift(cleanTrack(t)); n++;
  });
  if (!n) { toast('Seçilenler zaten beğenilmiş'); selDone(); return; }
  saveLikes();
  renderAllLists();
  renderPlaylist();
  selDone(`${n} parça beğenilere eklendi`);
}

function selDelete() {
  const view = state.selView;
  const tracks = Array.from(state.sel.values());
  if (!tracks.length || !view || view === 'discover') return;
  const keys = new Set(tracks.map(t => t.key));

  if (view === 'library') {
    const locals = tracks.filter(t => t.source === 'local');
    const yts = tracks.filter(t => t.source !== 'local');
    const apply = () => {
      if (yts.length) {
        state.saved = state.saved.filter(t => !keys.has(t.key));
        saveLibrary();
      }
      selDone();
      renderLibrary();
      if (yts.length) toast(`${yts.length} parça kütüphaneden kaldırıldı`);
      locals.forEach(t => deleteLocal(t.id));    // kendi onay/bildirimini kendi verir
    };
    if (!locals.length) { apply(); return; }
    confirmDialog({ title: 'Yerel dosyaları sil', text: `${locals.length} yerel dosya bu cihazdan kalıcı olarak silinsin mi? Bu işlem geri alınamaz.` })
      .then(ok => { if (ok) apply(); });
    return;
  }

  if (view === 'liked') { state.likes = state.likes.filter(t => !keys.has(t.key)); saveLikes(); }
  else if (view === 'downloads') {
    state.downloads = state.downloads.filter(t => !keys.has(t.key)); saveDownloads();
    tracks.forEach(t => dropOffline(t.key));     // seçilenlerin offline kopyaları da gider
  }
  else if (view === 'recent') { state.recent = state.recent.filter(t => !keys.has(t.key)); saveRecent(); }
  else if (view === 'pldetail') {
    const p = findPlaylist(state.activePlaylist);
    if (p) { p.items = p.items.filter(t => !keys.has(t.key)); savePlaylists(); }
  } else return;

  const n = tracks.length;
  selDone(`${n} parça kaldırıldı`);
  renderAllLists();
  renderPlaylist();
  if (view === 'pldetail') renderPlaylists();   // detay satırları bu çağrıda yeniden çizilir
}

function bindSel() {
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-sel]');
    if (b) toggleSelMode(b.dataset.sel);
  });
  $('#selbar-add').addEventListener('click', () => {
    if (!state.sel.size) return;
    openPlaylistPicker(Array.from(state.sel.values()));
  });
  $('#selbar-queue').addEventListener('click', selQueue);
  $('#selbar-like').addEventListener('click', selLike);
  $('#selbar-del').addEventListener('click', selDelete);
  $('#selbar-all').addEventListener('click', selAllVisible);
  $('#selbar-clear').addEventListener('click', selClear);
}

document.addEventListener('click', e => {
  const row = e.target.closest('.row');
  if (!row) return;
  if (e.target.closest('[data-grip]')) return;   // tutamak kendi tıklamasını yutar
  if (Date.now() - lastDragEnd < 400) return;    // sürükleme bittikten hemen sonraki tıklama yok sayılır
  const ctx = row.dataset.ctx, idx = +row.dataset.idx;
  if (ctx === 'queue' && state.paired && !iAmMaster()) {
    /* kumandada sıra oynatıcı cihazın sırasıdır: satıra tıkla → o parçaya geç */
    if (!e.target.closest('[data-act]')) remote({ t: 'jump', i: idx });
    return;
  }
  const track = rowTrack(ctx, idx);
  if (!track) return;
  if (state.selMode && state.selView === ctx && SEL_CONT[ctx]) { toggleSelItem(row, track); return; }   // seçim modunda tık = seç
  const act = e.target.closest('[data-act]');
  if (act) {
    e.stopPropagation();
    const a = act.dataset.act;
    if (a === 'add') addToQueue(track);
    else if (a === 'next') playNextTrack(track);
    else if (a === 'edit') openMetaDialog(track);
    else if (a === 'pl') openQuickPlMenu(track, e.clientX || 0, e.clientY || 0);
    else if (a === 'yt') openOnYouTube(track);
    else if (a === 'like') toggleLike(track);
    else if (a === 'dl') downloadTrack(track, act);
    else if (a === 'del') removeRow(ctx, idx, track);
    return;
  }
  if (ctx === 'queue') { state.index = idx; loadCurrent(true); renderPlaylist(); }
  else playTrack(track, ctxList(ctx).slice());
});

