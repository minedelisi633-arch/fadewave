/* FadeWave — 03-player.js
   oynatıcı, ses akışı sağlayıcı zinciri, prefetch
   app.js'ten bölündü; dosya sırası index.html'deki script sırasıdır (paylaşılan global kapsam). */

/* ------------------------------ 4. Oynatici ----------------------------- */
/* İki oynatıcı elemanı — BİLİNÇLİ AYRIM:
   #audio-player → yerel dosyalar; EQ (Web Audio) zinciri yalnız buraya bağlanır.
   #yt-audio     → YouTube ses akışı; Web Audio'a ASLA bağlanmaz:
     * createMediaElementSource() çapraz kaynak medyada Chromium'da çıktıyı
       sıfırlar (ilerleme ilerler, ses gelmez),
     * iOS arka planda AudioContext'i "interrupted" yapar → aynı sessizlik.
   Bağımsız eleman = arka plan/kilit ekranında kesintisiz ses, EQ bozulmaz. */
const audio = $('#audio-player');
const ytAudio = $('#yt-audio');
function mEl() { return ytSes.active ? ytAudio : audio; }   // etkin oynatıcı
/* Bu YouTube parçası cihazda indirilmiş mi? İndirilmişse akış yerine
   IndexedDB blob'u <audio> ile çalar → internet gerekmez. */
const fromBlob = t => !!(t && t.source === 'youtube' && offlineRec(t));
let ytPlayer = null, ytReady = false, ytPending = false, ytFailed = 0;
const objUrls = new Map();

/* --- Akıllı atlama: bu oturumda oynatılamayan olarak işaretlenen videolar --- */
const BLOCKED = new Set();      // hata 150/101/100/153 veren videoId'ler (sadece oturum)
let skipStreak = 0;             // art arda kaç oynatma denemesi başarısız oldu
let lastDragEnd = 0;            // sürükleme sonrası tıklamayı yut (yönlendirme)

const isBlocked = t => !!(t && t.source === 'youtube' && t.videoId && BLOCKED.has(t.videoId));
function markBlocked(t) { if (t && t.videoId) BLOCKED.add(t.videoId); }

/* Kendisi hariç, sıradaki oynatılabilir parçanın indeksi (döngüsel tarama) */
function nextPlayableIndex(from) {
  const n = state.queue.length;
  for (let k = 1; k < n; k++) {
    const i = (from + k) % n;
    if (!isBlocked(state.queue[i])) return i;
  }
  return -1;
}

function giveUpPlayback(t) {
  setPlaying(false);
  /* Liste tükendi: işaretleri bırak — kullanıcı yeniden bastığında (ya da
     sağlayıcılar düzeldiğinde) parçalar yeniden denenebilsin. */
  BLOCKED.clear();
  ytNoSrcTries.clear();
  skipStreak = 0;
  if (document.querySelector('.toast.with-action')) return; // tek bildirim yeter
  toastAction('Sıradaki parçaların ses kaynağı şu an bulunamadı',
    t ? "YouTube'da aç" : 'Tamam', () => t && openOnYouTube(t));
}

/* Hata sonrası: sessizce sıradaki oynatılabilir parçaya geç */
function handlePlaybackFailure(t) {
  if (!state.queue.length) return;
  skipStreak++;
  const next = nextPlayableIndex(state.index);
  if (next < 0 || skipStreak > state.queue.length) { skipStreak = 0; giveUpPlayback(t); return; }
  state.index = next;
  saveQueue(); renderPlaylist();
  loadCurrent(true);
}

/* --- YouTube gömme (iframe) TAMAMEN KALDIRILDI ---------------------------
   Tüm YouTube oynatması ses akışı (<audio>) üzerinden yürür: arka planda
   çalar, kilit ekranı/Media Session kontrolleri çalışır ve EQ devreye girer.
   Akış çözümlemesi katmanlıdır: Invidious → Piped → Cobalt. Hiçbiri
   beceremezse gömme oynatıcıya DÖNÜLMEZ; parça atlanır ve kullanıcı bilgi
   alır. Yt API betiği artık yüklenmez (daha hızlı açılış, daha az istek). */
function loadYTScript() {
  const holder = $('#yt-holder');
  if (holder) { holder.hidden = true; holder.innerHTML = ''; }
  ytReady = false;
}

/* Gömme çağrıları sessizce yok sayılır (kodun kalanı güvenle çağırır) */
function onYTState() { /* iframe yok — boş */ }

function current() { return state.queue[state.index] || null; }

function setPlaying(p) {
  state.playing = p;
  /* oynatıcı vurgusu (kapak ışıması) yalnız CSS ile: gövdede tek sınıf */
  document.body.classList.toggle('is-playing', p);
  $('#btn-play').innerHTML = `<i data-lucide="${p ? 'pause' : 'play'}"></i>`;
  const fpb = $('#fp-play');
  if (fpb) fpb.innerHTML = `<i data-lucide="${p ? 'pause' : 'play'}"></i>`;
  /* kilit ekranında/arka planda oynatma durumu doğru yansınsın */
  if ('mediaSession' in navigator) {
    try { navigator.mediaSession.playbackState = p ? 'playing' : 'paused'; } catch (e) {}
  }
  if (p) { requestWakeLock(); skipStreak = 0; }   // ses gerçekten başladı: atlama sayacı sıfır
  else releaseWakeLock();
  icons();
  broadcastPopout();        // açılır oynatıcıdaki çal/dur ikonu anında güncellensin
}

/* --- PWA: çalarken ekran kilitlenmesin / uygulama uyumasın --------------
   Wake Lock API: oynatma sürdükçe ekranı uyanık tutar (arka plan sesi kesilmez). */
let wakeLock = null, wakeWanted = false;
async function requestWakeLock() {
  if (!('wakeLock' in navigator)) return;
  wakeWanted = true;
  try {
    if (wakeLock && !wakeLock.released) {
      if (typeof fpWakeSync === 'function') fpWakeSync();
      return;
    }
    wakeLock = await navigator.wakeLock.request('screen');
  } catch (e) { wakeLock = null; }               // izin verilmediyse sessiz geç
  if (typeof fpWakeSync === 'function') fpWakeSync();   // rozet kilitle senkron
}
function releaseWakeLock() {
  wakeWanted = false;
  /* TAM OYNATICI AÇIKKEN KİLİT KORUNUR: kullanıcı tam ekranda duraklatsa da
     ekran uyumasın (20-wakelock.js'teki sözleşme). Kilit yalnız tam ekran
     kapalıyken bırakılır. */
  if (typeof fpWakeOpen === 'function' && fpWakeOpen()) {
    if (typeof fpWakeSync === 'function') fpWakeSync();
    return;
  }
  try { if (wakeLock) wakeLock.release(); } catch (e) {}
  wakeLock = null;
  if (typeof fpWakeSync === 'function') fpWakeSync();   // rozeti gizle
}
/* sekme/görünür hâl gelince kilit düşmüşse yeniden iste + OS kontrolleri tazele */
document.addEventListener('visibilitychange', () => {
  bgOnVisibility();                    // PWA arka plan: YouTube oynatmayı sürdür
  if (document.visibilityState !== 'visible') return;
  if (wakeWanted && state.playing) requestWakeLock();
  const t = current();
  if (t) { updateMediaSession(t); updatePositionState(); }   // kilit ekranı bilgisi tazelensin
  try { lastPaintAt = 0; tick(); } catch (e) {}   // gizliyken duran çizim hemen devralsın
});

/* kilit ekranı ilerleme çubuğu (yaklaşık 2 sn'de bir tazelenir) */
function updatePositionState() {
  if (!('mediaSession' in navigator) || !navigator.mediaSession.setPositionState) return;
  try {
    /* Oynatıcı cihaz kendi elemanını, kumanda ana cihazın saatini bildirir */
    const dur = activeDur();
    const pos = (state.paired && !iAmMaster()) ? hostClockNow() : getPosition();
    if (!isFinite(dur) || dur <= 0) return;
    navigator.mediaSession.setPositionState({
      duration: dur, position: clamp(pos, 0, dur), playbackRate: 1
    });
  } catch (e) {}
}

function getTrackUrl(track) {
  if (track.source !== 'local') return '';
  if (objUrls.has(track.id)) return objUrls.get(track.id);
  const rec = state.library.find(r => r.id === track.id);
  if (!rec || !rec.blob) return '';
  const u = URL.createObjectURL(rec.blob);
  objUrls.set(track.id, u);
  return u;
}

/* --- Temiz geçiş: önceki parçanın izi yeni parçaya ASLA taşınmaz ----------
   Kaynak değiştirilmeden ÖNCE currentTime sıfırlanır ve eski src bırakılır;
   böylece yeni akış ne eski konumu ne de eski süreyi miras alır. Ayrıca
   seeker/süre çizim önbelleği (ui) ve YouTube devir konumu sıfırlanır.

   mediaGen: her parça geçişinde artan nesil sayacı. Önceki parçadan kalan
   async yükleyiciler (ytAudioTry / ytRecover) bu sayaç değişince kendilerini
   İPTAL eder; aksi hâlde eski bekleme çözüldüğünde yeni akışa eski
   currentTime'ı yazıyorlardı ("yeni şarkı eski saniyeden başlıyor"). */
let mediaGen = 0;
function resetMediaState() {
  mediaGen++;                        // bu andan önceki tüm async yüklemeler bayat
  if (ytRecTimer) { clearTimeout(ytRecTimer); ytRecTimer = 0; }   // eski kurtarma döngüsü
  ytHoReset();
  xfStop();                          // önceki parçanın crossfade zamanlayıcısı
  xfArmed = ''; xfLvl = 1;
  try { audio.pause(); } catch (e) {}
  try { audio.currentTime = 0; } catch (e) {}   // kaynak değişmeden önce
  try { ytAudio.pause(); } catch (e) {}
  try { ytAudio.currentTime = 0; } catch (e) {}
  try { audio.removeAttribute('src'); audio.load(); } catch (e) {}  // süre/akış bırakılır
  try { ytAudio.removeAttribute('src'); ytAudio.load(); } catch (e) {}
  ytSes.lastPos = 0;                 // devir konumu da sıfırdan başlar
  ytSes.srcAlive = false;
  uiReset();                         // seeker + saat çizim önbelleği temizlenir
  const sk = $('#seek');
  if (sk) { sk.value = 0; sk.style.setProperty('--p', 0); }
  const fsk = $('#fp-seek');
  if (fsk) fsk.value = 0;
  const c0 = $('#time-cur'); if (c0) c0.textContent = '0:00';
  const d0 = $('#time-dur'); if (d0) d0.textContent = '0:00';
  const fc = $('#fp-cur'); if (fc) fc.textContent = '0:00';
  const fd = $('#fp-dur'); if (fd) fd.textContent = '0:00';
}

/* --- Aktif satır senkronu: parça değişince TÜM listelerde vurgu taşınır
   (kütüphane / beğeniler / indirilenler / geçmiş / liste detayı / kuyruk).
   Yeniden çizim yok: yalnız sınıf farkı olan satırlara dokunulur. */
function syncRowPlaying() {
  const key = (current() || {}).key || '';
  const lists = document.querySelectorAll('.track-list .row[data-key]');
  for (let i = 0; i < lists.length; i++) {
    const r = lists[i];
    const on = !!key && r.dataset.key === key;
    if (r.classList.contains('is-playing') !== on) {
      r.classList.toggle('is-playing', on);
      if (on) r.setAttribute('aria-current', 'true'); else r.removeAttribute('aria-current');
    }
  }
  /* kuyruktaki “sıradaki” etiketi de yeni konuma taşınır */
  const q = $('#playlist-list');
  if (q && q.children.length) {
    for (let i = 0; i < q.children.length; i++) {
      const r = q.children[i];
      const want = +r.dataset.idx === state.index + 1 && +r.dataset.idx !== state.index;
      const b = r.querySelector('.badge.next-up');
      if (b && !want) b.remove();
    }
  }
}

/* F5 sonrası "kaldığı yerden devam": diskten gelen konum bir sonraki yüklemede
   bir kez uygulanır (resetMediaState konumu sıfırladığı için burada tutulur). */
let resumePos = 0, resumeKey = '';

function resumeStartFor(t) {
  if (!t || !resumeKey || resumeKey !== t.key) return 0;   // başka parça: yanlış yerden başlama
  if (resumePos <= 0.5) return 0;
  /* Sonuna kadar dinlenmiş parça baştan açılır: kaldığı yer = son 2 saniye
     ise "oynat"a basıldığında ekran anında sona atlıyor ve parça bitiyordu. */
  const dur = +(t.duration || 0);
  if (dur && resumePos >= dur - 2) return 0;
  return resumePos;
}

function loadCurrent(autoplay = true) {
  if (!iAmMaster()) return;   // kumandaysam ses oynatıcı cihazda çalar
  const t = current();
  if (!t) return;
  resetMediaState();                 // önceki parçanın konumu/süresi temizlenir
  /* yalnız aynı parça için geçerli (sayfa yenilendi → kaldığı yer) */
  const startAt = resumeStartFor(t);
  resumePos = 0; resumeKey = '';
  ytSesStop();                       // önceki oturum (varsa) kapatılır
  ytAutoWanted = !!autoplay;         // yeni parça: çalma isteği tazelenir
  ytHandoffFor = '';
  ytHoFail = '';                       // bu parça için devir yeniden denenebilir
  ytHoReset();                       // devir yeniden deneme kuyruğu sıfırlanır
  ytBadUrls.clear();                  // yeni parça: eski uçlar yeniden denenebilir
  ytRecTries = 0;
  ytFailStreak = 0;                  // sayaç sıfırlanır, soğuma korunur (sunucu gerçeği)
  ytIframeStopped = false;            // bu yüklemede iframe baştan dolanıyor
  if (isBlocked(t)) {
    /* işaretli parça: hiç denemeden doğrudan oynatılabilir olanına geç */
    const next = nextPlayableIndex(state.index);
    if (next < 0) { giveUpPlayback(t); return; }
    state.index = next;
    saveQueue(); renderPlaylist();
    loadCurrent(true);
    return;
  }
  audio.pause();
  bgIntent = !!autoplay; bgStop(); bgTries = 0;   // yeni parça: arka plan niyeti tazelenir
  /* İndirilmiş YouTube parçası: ağa hiç çıkmadan IndexedDB blob'undan çalar.
     Bu sayede uçak modunda/çevrimdışıyken de çalışır ve online iken de
     akış çözümlemesinden daha hızlı başlar. */
  const offUrl = offlineUrlFor(t);
  if (t.source === 'youtube' && !offUrl && !navigator.onLine) {
    /* net uyarı + tek dokunuşla offline kütüphaneye geçiş */
    toastAction('Çevrimdışısın — bu parça cihazda yok, indirilene kadar çalmaz',
      'İndirilenler', () => setView('downloads'), 'err');
  }
  if (t.source === 'youtube' && !offUrl) {
    /* iframe YOK: parça doğrudan ses akışından çalınır (aşağıda maybeHandoff). */
    ytFailed = 0;
    ytPending = !!autoplay;
    /* devir, getPosition() → ytSes.lastPos üzerinden başlar */
    if (startAt > 0.5) ytSes.lastPos = startAt;
  } else {
    const url = offUrl || getTrackUrl(t);
    if (!url) { toast('Dosya bulunamadı, dosyayı yeniden ekle', 'err'); return; }
    if (ytPlayer && ytReady) { try { ytPlayer.stopVideo(); } catch (e) {} }
    audio.src = url;
    try { audio.load(); audio.currentTime = 0; } catch (e) {}   // baştan: eski konum miras alınmaz
    /* sayfa yenilendiyse kayıtlı konuma bir kez dön (metadata hazır olunca) */
    if (startAt > 0.5) {
      audio.addEventListener('loadedmetadata', () => {
        try { audio.currentTime = Math.min(startAt, (audio.duration || startAt)); } catch (e) {}
      }, { once: true });
    }
    audio.volume = state.muted ? 0 : state.volume / 100;
    if (autoplay) audio.play().catch(() => toast('Oynatma başlatılamadı (tarayıcı izni)', 'err'));
  }
  /* Crossfade: yeni parça sessiz başlar, ~320 ms'de hedef sese çıkar */
  xfStop(); xfArmed = ''; xfLvl = autoplay ? 0 : 1;
  xfApply();
  if (autoplay) xfRamp(1, 320);
  renderNow();
  syncRowPlaying();                  // vurgu yalnız yeni parçada kalır
  if (conn && conn.open && iAmMaster()) pushHostState();   // parça değişimi kumandaya beklemeden gitsin
  loadLyrics(t);
  recordRecent(t);
  updatePlayerActions();
  if (!lyrics.userToggled && lyricsAutoOpenAllowed()) toggleLyrics(true);   // masaüstünde aç; mobilde yalnız kullanıcı açar
  if (t.source === 'youtube' && !offUrl && autoplay) maybeHandoff(t).catch(() => {});   // arka plana hazırla
  /* Sıradaki parça için akışı arka planda çöz — geçişte bekleme olmasın.
     Kısa gecikme: mevcut parçanın başlangıcıyla ağ için yarışmasın. */
  const nx = state.queue[state.index + 1];
  if (nx && nx.source === 'youtube' && nx.videoId && !offlineRec(nx)) {
    clearTimeout(ytNextPreTimer);
    ytNextPreTimer = setTimeout(() => {
      ytNextPreTimer = 0;
      if (current() === t) ytPrefetch(nx);   // hâlâ aynı parça çalıyorsa
    }, 1500);
  }
}
let ytNextPreTimer = 0;

/* Kuyruğun hangi kayıtlı listeden geldiğini bulur: tam ekran liste paneli
   açılırken o listenin parçalarını gösterir. Karıştırılmış olsa da aynı
   parça kümesi eşleşir; kütüphane/arama gibi liste olmayan kuyruklarda null
   döner (panel listelerin kökünü gösterir). */
function srcListFor(list) {
  if (!Array.isArray(list) || !list.length) return null;
  const keys = list.map(t => t && t.key);
  if (keys.some(k => !k)) return null;
  const pool = new Set(keys);
  const same = p => {
    const it = (p && p.items) || [];
    if (it.length !== keys.length) return false;
    for (let i = 0; i < it.length; i++) if (!it[i] || !pool.has(it[i].key)) return false;
    return true;
  };
  const l = (state.playlists || []).find(same);
  if (l) return { id: l.id, remote: false };
  if (typeof iAmMaster === 'function' && iAmMaster()) return null;   // uzak listeler ana cihazda yok
  const r = (state.remotePlaylists || []).find(same);
  return r ? { id: r.id, remote: true } : null;
}

function playTrack(track, list) {
  if (track && !track.g) track.g = genreFromContext(track);   // Wrapped için tür etiketi (yalnız bellekte)
  /* Kullanıcı parçayı açıkça seçti: oturum içi “oynatılamaz” işaretini ve
     atlama sayacını temizle — tekrar denemek için yeni bir şans. */
  if (track) {
    if (track.videoId) BLOCKED.delete(track.videoId);
    ytNoSrcTries.delete(track.key);
  }
  /* UZAKTAN KUMANDA: parça seçimi OYNATICI CİHAZDA yapılır. Buradaki eski
     davranış (state.master = connRole + xfer) tıklamada rolü zorla devralıyor,
     müziği tablete taşıyor ve PC'yi ikinci cihaza düşürüyordu. Kumanda artık
     yalnızca seçimi bildirir; kendi sesini başlatmaz. Yetki devri sadece açık
     "çalma bu cihaza al" düğmesiyle yapılır. */
  if (track && state.paired && !iAmMaster()) {
    const hostQ = Array.isArray(state.queue) ? state.queue : [];
    const inHost = hostQ.findIndex(t => t.key === track.key);
    /* Kuyruk listesi GÖNDERİLMEZ: kumandanın açtığı liste (koca kütüphane)
       ana cihazın kuyruğunu habersiz değiştirmemeli. Tek parça bildirilir,
       ana cihaz onu kendi kuyruğunda arar; yoksa çalanın ardına ekler. */
    let ok = false;
    if (inHost >= 0) ok = remote({ t: 'jump', i: inHost });
    else ok = remote({ t: 'pick', key: track.key, track: cleanTrack(track) });
    if (ok) toast(`“${track.title}” ana cihazda çalınıyor`);
    else toast('Ana cihaz bağlı değil — parça burada çalınamaz', 'err');
    return;
  }
  if (list && list.length) {
    state.srcList = srcListFor(list);      // tam ekran liste paneli bunu açar
    state.queue = list.slice();
    state.index = Math.max(0, state.queue.findIndex(t => t.key === track.key));
  } else {
    const i = state.queue.findIndex(t => t.key === track.key);
    if (i >= 0) state.index = i;
    else { state.queue.push(track); state.index = state.queue.length - 1; }
  }
  saveQueue();
  loadCurrent(true);
  renderPlaylist();
}

function addToQueue(track) {
  if (state.queue.some(t => t.key === track.key)) { toast('Bu parça zaten sırada', 'err'); return; }
  const wasEmpty = state.queue.length === 0;
  state.queue.push(track);
  saveQueue();
  renderPlaylist();
  if (wasEmpty) { state.index = 0; loadCurrent(true); }
  toast(`“${track.title}” sıraya eklendi`);
}

/* “Sıradaki olarak çal”: parça anında çalanda bir sonraki sıraya geçer.
   Sırada zaten varsa silinip oraya taşınır (kopya biriktirmez). */
function playNextTrack(track) {
  if (!track) return;
  if (!state.queue.length) { addToQueue(track); return; }
  const i = state.queue.findIndex(t => t.key === track.key);
  if (i === state.index) { toast('Bu parça zaten çalıyor'); return; }
  if (i >= 0) {
    state.queue.splice(i, 1);
    if (i < state.index) state.index--;
  }
  const at = Math.min(state.queue.length, state.index + 1);
  state.queue.splice(at, 0, track);
  saveQueue();
  renderPlaylist();
  toast(i >= 0 ? `“${track.title}” sıraya alındı` : `“${track.title}” sıradaki olarak eklendi`);
}

/* --- Karıştırma torbası -------------------------------------------------
   Eski davranış her "sonraki"de rastgele bir dizin seçiyordu (yerine koyarak):
   bu yüzden birkaç parça dönüp duruyor, listenin çoğu hiç çalmıyordu. Artık
   kuyruk bir kez Fisher-Yates ile karıştırılıp torba gibi tüketilir — her parça
   bir kez çalar. Torba bitince tekrar-all ya da elle "sonraki" yeni bir
   karışım açar. Torba oturumluktur, kalıcı kayda yazılmaz.
   Kuyruk değişirse (parça ekleme/silme/sıralama) torba kendini yeniden kurar. */
let shOrder = [], shPos = -1, shSig = '';
function shQueueSig() { return state.queue.map(t => t.key).join('\u0001'); }
function shBuild(anchor) {
  shSig = shQueueSig();
  shOrder = state.queue.map((_, i) => i);
  for (let i = shOrder.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const x = shOrder[i]; shOrder[i] = shOrder[j]; shOrder[j] = x;
  }
  /* Çalan parça torbada başta olsun: sıradaki kesin BAŞKA bir parça olur. */
  const at = shOrder.indexOf(anchor);
  if (at > 0) { shOrder[at] = shOrder[0]; shOrder[0] = anchor; }
  shPos = Math.max(0, shOrder.indexOf(anchor));
}
function shSync() {
  if (shQueueSig() !== shSig) { shBuild(state.index); return; }
  /* Elle başka bir parçaya atlandıysa torbadaki yerine yerleş (sıra bozulmasın). */
  if (shOrder[shPos] !== state.index) {
    const at = shOrder.indexOf(state.index);
    if (at >= 0) shPos = at; else shBuild(state.index);
  }
}
function resetShuffleBag() {
  shOrder = []; shPos = -1; shSig = '';
  if (state.shuffle && state.queue.length > 1) shBuild(state.index);
}

function goNext(auto = false) {
  if (remote({ t: 'next' })) return;
  if (!state.queue.length) return;
  if (state.repeat === 'one' && auto) { seekTo(0); play(); return; }
  if (state.shuffle && state.queue.length > 1) {
    shSync();
    if (shPos + 1 < shOrder.length) shPos++;
    else if (state.repeat === 'all' || !auto) { shBuild(state.index); shPos = 1; }  // torba bitti: yeni karışım
    else { setPlaying(false); return; }                                            // tek tur tamamlandı
    state.index = shOrder[shPos];
  } else if (state.index < state.queue.length - 1) state.index++;
  else if (state.repeat === 'all') state.index = 0;
  else {
    if (auto) { setPlaying(false); return; }
    state.index = 0;
  }
  saveQueue();
  loadCurrent(true);
  renderPlaylist();
}

function goPrev() {
  if (remote({ t: 'prev' })) return;
  if (!state.queue.length) return;
  if (getPosition() > 4) { seekTo(0); return; }
  if (state.shuffle && state.queue.length > 1) {
    shSync();
    shPos = shPos > 0 ? shPos - 1 : shOrder.length - 1;   // aynı karışım içinde geri
    state.index = shOrder[shPos];
  } else {
    state.index = state.index > 0 ? state.index - 1 : state.queue.length - 1;
  }
  saveQueue();
  loadCurrent(true);
  renderPlaylist();
}

function handleEnded() {
  if (!iAmMaster()) return;   // bitişi ve sırayı oynatıcı cihaz yönetir, senkron paket gelir
  if (state.repeat === 'one') { seekTo(0); play(); return; }
  goNext(true);
}

/* Parçanın sesi gerçekten yüklü mü? Sayfa yenilendikten sonra ikisi de boş
   olur (yerel: src yok, YouTube: aktif oturum yok) → oynatma önce yüklemeli. */
function trackSourceReady(t) {
  if (!t) return false;
  if (t.source === 'youtube') {
    if (fromBlob(t)) { try { return !!(audio.currentSrc || audio.getAttribute('src')); } catch (e) { return false; } }
    return !!(ytSes.active && ytSes.url);
  }
  try { return !!(audio.currentSrc || audio.getAttribute('src')); } catch (e) { return false; }
}

function play() {
  if (remote({ t: 'play' })) return;   // kumandaysam oynatıcı cihazı oynat
  const t = current();
  if (!t) { if (state.queue.length) { state.index = 0; loadCurrent(true); } else toast('Önce bir parça seç', 'err'); return; }
  /* Sayfa yenilendi: parça biliniyor ama kaynak yüklenmedi → yükle (kaldığı yerden) */
  if (!trackSourceReady(t)) { loadCurrent(true); return; }
  /* Çevrimdışı + indirilmemiş YouTube parçası: "çalıyor" gibi davranma.
     Ses hiç gelmeyeceği için düğme oynatma durumuna geçmesin. */
  if (t.source === 'youtube' && !fromBlob(t) && !navigator.onLine) {
    setPlaying(false);
    if (!document.querySelector('.toast.with-action')) {
      toastAction('Çevrimdışısın — bu parça cihazda yok', 'İndirilenler', () => setView('downloads'), 'err');
    }
    return;
  }
  bgIntent = true; bgTries = 0;         // oynatma niyeti: arka planda da sürsün
  ytAutoWanted = true;
  if (t.source === 'youtube' && !fromBlob(t) && !ytSesOn(t)) {
    /* iframe yok: doğrudan ses akışı çözümü (devir) */
    ytPending = true;
    maybeHandoff(t).catch(() => {});
  } else {
    const el = mEl();
    if (el === audio) resumeEq();              // EQ yalnız yerel dosyalarda çalışır
    el.play().catch(() => toast('Oynatma başlatılamadı', 'err'));
  }
  setPlaying(true);
}
function pause() {
  bgIntent = false; bgStop();           // açık kullanıcı duraklatması: arka plan devamı yok
  ytAutoWanted = false;
  if (remote({ t: 'pause' })) return;
  if (!current()) return;
  const t = current();
  if (t.source === 'youtube' && !fromBlob(t) && !ytSesOn(t)) { try { ytAudio.pause(); } catch (e) {} }
  else mEl().pause();
  /* crossfade ortasında duraklatıldıysa ses seviyesini geri yükle */
  if (xfLvl < 1) { xfStop(); xfLvl = 1; xfArmed = ''; xfApply(); }
  setPlaying(false);
  saveLastPos();                     // tam durduğu yer kaydedilsin (F5 sonrası)
}
function togglePlay() { state.playing ? pause() : play(); }

function getPosition() {
  const t = current();
  if (!t) return 0;
  try {
    /* Kaynak henüz DOĞRULANMADIYSA elemanın currentTime'ı (0) gösterilmez:
       aday denenirken 0.00 ↔ 0.01 titremesinin kaynağı buydu. İstenen konum
       gösterilir; ses gerçekten başlayınca elemandan okunur. */
    if (t.source === 'youtube' && !fromBlob(t)) {
      if (!ytSesOn(t)) return ytSes.lastPos || 0;
      if (!ytSes.srcAlive) return ytSes.lastPos || 0;
    }
    /* sayfa yenilendi: kaynak henüz yüklenmedi — çubuk kayıtlı konumda dursun
       (tick 250 ms'de bir 0 yazıp göstergeyi sıfırdan başlatmasın) */
    if (!trackSourceReady(t) && resumeStartFor(t) > 0) return resumeStartFor(t);
    return mEl().currentTime || 0;
  } catch (e) { return 0; }
}
function getDuration() {
  const t = current();
  if (!t) return 0;
  try {
    if (t.source === 'youtube' && !fromBlob(t)) {
      if (!ytSesOn(t) || !ytSes.srcAlive) return t.duration || 0;   // 0:00 gösterme
      const d = ytAudio.duration;
      return (isFinite(d) && d ? d : 0) || t.duration || 0;
    }
    const d = mEl().duration;
    return isFinite(d) && d ? d : (t.duration || 0);
  } catch (e) { return t.duration || 0; }
}
function seekTo(sec) {
  if (remote({ t: 'seek', v: Math.round(sec) })) {
    hostClockSeek(sec);          // yanıt paketini beklemeden çubuk yeni konuma gelsin
    uiSample(hostClockNow(), ui.dur, hostClock.playing);
    scheduleFrame();
    return;
  }
  const t = current();
  if (!t) return;
  if (t.source === 'youtube' && !fromBlob(t) && !ytSesOn(t)) { ytSes.lastPos = +sec || 0; }
  else if (!trackSourceReady(t)) { resumePos = Math.max(0, +sec || 0); resumeKey = t.key; }   // henüz yüklü değil: konum saklanır
  else { try { mEl().currentTime = sec; } catch (e) {} }
  /* sona yaklaşırken fade-out başlamışsa geri sarınca ses geri gelsin */
  if (xfArmed && (getDuration() - sec) > xfCfg.sec + 1) { xfArmed = ''; xfRamp(1, 240); }
}
function setVolume(v, save = true) {
  /* Yerel ses: birlikte dinlerken her cihaz kendi seviyesini tutar. Uzaktan
     kumanda modunda bu yol yalnız ANA cihazda çalışır (kumandanın sürgüsü
     oraya komut yollar) — bkz. userSetVolume(). */
  state.volume = clamp(Math.round(v), 0, 100);
  if (state.volume > 0) {
    state.muted = false;
    /* slider'a kıstıktan sonra dokunulduğunda ses kendiliğinden açılsın */
    if (ytReady && ytPlayer && ytPlayer.unMute) { try { ytPlayer.unMute(); } catch (e) {} }
  }
  audio.volume = state.volume / 100;
  ytAudio.volume = state.volume / 100;        // iki eleman da aynı seste kalsın
  if (ytReady && ytPlayer && ytPlayer.setVolume) ytPlayer.setVolume(state.volume);
  const seek = $('#seek');
  void seek;
  const vi = $('#volume');
  if (vi) { vi.value = state.volume; vi.style.setProperty('--p', state.volume); }
  if (xfLvl !== 1) xfApply();          // crossfade sürüyorsa yeni seviyeyle ölçekle
  updateVolIcon();
  if (save) store.set('volume', state.volume);
  pushAudioState();
}
/* Sessiz durumu MUTLAK ayarlanır (toggle değil): iki cihaz arasında aynı anda
   ters işlem olursa yön kaybolmasın (PeerJS paketi 'on' alanı taşır). */
function setMuted(on) {
  state.muted = !!on;
  if (state.muted) {
    audio.volume = 0; ytAudio.volume = 0;
    if (ytReady && ytPlayer && ytPlayer.mute) { try { ytPlayer.mute(); } catch (e) {} }
  } else {
    audio.volume = state.volume / 100; ytAudio.volume = state.volume / 100;
    if (ytReady && ytPlayer && ytPlayer.unMute) { try { ytPlayer.unMute(); } catch (e) {} }
    if (ytReady && ytPlayer && ytPlayer.setVolume) { try { ytPlayer.setVolume(state.volume); } catch (e) {} }
  }
  updateVolIcon();
  pushAudioState();
}
function toggleMute() { setMuted(!state.muted); }
function updateVolIcon() {
  const off = state.muted || state.volume === 0;
  $('#btn-mute').innerHTML = `<i data-lucide="${off ? 'volume-x' : state.volume < 50 ? 'volume-1' : 'volume-2'}"></i>`;
  $('#btn-mute').setAttribute('aria-pressed', String(off));
  $('#btn-mute').setAttribute('aria-label', off ? 'Sesi aç' : 'Sessize al');
  syncFullVolume();
  icons();
}

/* Tam ekrandaki ses satırı (mute · −5 · sürgü · +5 · yüzde) her yerden
   tek noktadan senkronlanır: yerel değişim, kumanda komutu, ana cihaz paketi. */
function syncFullVolume() {
  const s = $('#fp-volume');
  if (s) {
    if (document.activeElement !== s) s.value = state.volume;
    s.style.setProperty('--p', state.volume);
    s.disabled = false;
  }
  const lab = $('#fp-vol-val');
  if (lab) lab.textContent = state.muted ? 'sessiz' : state.volume + '%';
  const m = $('#fp-mute');
  if (m) {
    const off = state.muted || state.volume === 0;
    m.classList.toggle('is-active', off);
    m.setAttribute('aria-pressed', String(off));
    const want = off ? 'volume-x' : state.volume < 50 ? 'volume-1' : 'volume-2';
    if (!m.firstElementChild || m.firstElementChild.dataset.lucide !== want) {
      m.innerHTML = `<i data-lucide="${want}"></i>`;
      icons();
    }
  }
}

/* --- Karıştır / Tekrar: TEK kaynak ------------------------------------
   Aynı durum dört yerde görünür (yan panel, mini çubuk, tam oynatıcı, kumanda
   aynası). Her yer kendi sınıfını yazdığı için biri bayat kalabiliyordu
   ("düğme çalışmıyor" hissi). Artık hepsi buradan tazelenir. */
function syncTransportUI() {
  const sh = !!state.shuffle;
  const rp = state.repeat || 'off';
  [[$('#btn-shuffle'), 'Karıştır (shuffle)'], [$('#fp-shuffle'), 'Karıştır']].forEach(([b, base]) => {
    if (!b) return;
    b.classList.toggle('is-active', sh);
    b.setAttribute('aria-pressed', String(sh));
    b.title = sh ? 'Karıştırma açık — kapat' : base;
  });
  const label = rp === 'off' ? 'Tekrar: kapalı' : rp === 'all' ? 'Tekrar: liste' : 'Tekrar: parça';
  const icon = rp === 'one' ? 'repeat-1' : 'repeat';
  [[$('#btn-repeat')], [$('#fp-repeat')]].forEach(([b]) => {
    if (!b) return;
    b.classList.toggle('is-active', rp !== 'off');
    b.setAttribute('aria-pressed', String(rp !== 'off'));
    b.title = label + (rp === 'off' ? ' — açmak için tıkla' : ' — değiştirmek için tıkla');
    if (!b.firstElementChild || b.firstElementChild.dataset.lucide !== icon) {
      b.innerHTML = `<i data-lucide="${icon}"></i>`;
      icons();
    }
  });
}

/* --- PWA arka plan: YouTube oynatıcısı ---
   Mobilde/PWA'de sayfa gizlendiğinde YouTube iframe'i kendiliğinden duraklatır
   (yerel dosyalarda bu olmaz). bgIntent “kullanıcı oynatmak istiyor” niyetidir:
   yalnız niyet açıkken ve sayfa gizliyken playVideo() ile devam ettirilir;
   kullanıcı/kilit ekranı duraklatırsa niyet kapanır ve deneme durur. */
let bgIntent = false, bgTimer = 0, bgTries = 0;
const BG_MAX_TRIES = 20;                // ~1 dk sonra pes (pil/kuota saygısı)

function bgStop() { if (bgTimer) { clearTimeout(bgTimer); bgTimer = 0; } }
function bgIsYT() { const t = current(); return !!(t && t.source === 'youtube' && !fromBlob(t)); }

function bgSchedule() {
  if (bgTimer) return;                  // zaten deneme kuyruğunda
  if (bgTries >= BG_MAX_TRIES) return;
  const delay = bgTries < 3 ? 450 : 3000;   // ilk denemeler hızlı, sonra seyrek
  bgTimer = setTimeout(() => {
    bgTimer = 0;
    if (!bgIntent || !document.hidden || !bgIsYT()) return;
    bgTries++;
    try { if (ytReady && ytPlayer && ytPlayer.playVideo) ytPlayer.playVideo(); } catch (e) {}
    bgSchedule();
  }, delay);
}

function bgOnVisibility() {
  if (ytSes.active) {
    /* Ses <audio>'de: Android/PWA arka plan ve kilit ekranı bu yolla sürer.
       Bazı Android sürümleri uygulama arka plana alınırken medya elemanını
       kendiliğinden durdurur — niyet hâlâ açıksa GİZLİYKEN bile yeniden
       başlatmayı dene (hata sessizce yutulur) ve kilit ekranı durumunu
       her geçişte tazele. */
    try {
      if ('mediaSession' in navigator) {
        navigator.mediaSession.playbackState = state.playing ? 'playing' : 'paused';
      }
    } catch (e) {}
    if (bgIntent && state.playing && ytAudio.paused) ytAudio.play().catch(() => {});
    if (document.hidden) return;
    if (bgIntent && state.playing && ytAudio.paused) ytAudio.play().catch(() => {});
    return;
  }
  if (document.hidden) {
    if (bgIntent && bgIsYT()) { bgTries = 0; bgSchedule(); }
    return;
  }
  /* görünür hâl: denemeyi durdur, durakladıysa tek seferlik kurtarma dene */
  bgStop();
  if (bgIntent && bgIsYT()) {
    try {
      const st = (ytReady && ytPlayer && ytPlayer.getPlayerState) ? ytPlayer.getPlayerState() : -1;
      if (st !== 1) { bgTries = 0; ytPlayer.playVideo(); setTimeout(bgVerifyVisible, 2600); }
    } catch (e) {}
  }
}
function bgVerifyVisible() {
  if (document.hidden || !bgIntent || !bgIsYT()) return;
  try {
    const st = (ytReady && ytPlayer && ytPlayer.getPlayerState) ? ytPlayer.getPlayerState() : -1;
    if (st === 2) { bgIntent = false; setPlaying(false); }   // hâlâ duraklatılmış → arayüzü dürüst göster
  } catch (e) {}
}

/* --- YouTube ses akışı: arka plan oynatma + indirme ortak altyapısı -----
   YouTube, iframe sayfa gizlenince kendiliğinden duraklatır (mobilde
   kurtarma denemeleri genelde boşa düşer). Bu yüzden ses akışı çözümlenip
   <audio> öğesine devredilir: arka plan/kilit ekranı sorunsuz sürer, EQ
   devreye girer ve aynı akış indirme için kullanılır. Kaynak: Invidious
   topluluk örnekleri — anahtar gerekmez, API yanıtları CORS'dur. */
const YT_MAIN_HOST = 'yt.chocolatemoo53.com';
/* --- SAĞLAYICI LİSTELERİ (2026-11 taraması, gerçek ölçüm) ---------------
   Tarama: 28 Invidious örneği + 12 Piped + 9 Cobalt denenmiş, ses akışı
   verenler tutulmuş. Ölçüm sonucu:
     • Invidious: yalnız `yt.chocolatemoo53.com` ses (itag 140) veriyor.
       Diğerleri 403/401/451/503/530/ölü; api.invidious.io listesindeki
       projectsegfau.lt "has shutdown" diyor, protokolla.fi HTML dönüyor.
     • Piped: private.coffee ve ducks.party 200 dönüyor ama audioStreams=0
       (ses akışı vermiyorlar) → yedek katman olarak duruyor, birincil değil.
     • Cobalt: tüm genel uçlar `error.api.auth.jwt.missing` (anonim kapalı)
       → ilk hatadan sonra katman oturum boyunca KAPATILIR, her parçada
       boşa POST atılmaz.
   Liste sabit değil: tarayıcıda arka plan sağlık taraması + api.invidious.io
   keşfi çalışan örnekleri öne alır (IP/bölge farkı yüzünden burada 403 olan
   bir örnek başka cihazda çalışabilir). */
const AUDIO_INSTANCES = [
  YT_MAIN_HOST,                                  // doğrulanmış birincil ses kaynağı
  'inv.nadeko.net', 'invidious.nerdvpn.de', 'yewtu.be', 'invidious.protokolla.fi',
  /* Yedek havuz: 403/429/timeout veren örnek sağlık sıralamasıyla sona düşer,
     çalışan bir sonraki örneğe otomatik geçilir. */
  'invidious.jing.rocks', 'iv.ggtyler.dev', 'invidious.f5.si',
  'invidious.privacyredirect.com', 'yt.artemislena.eu', 'invidious.site'
];
const PIPED_HOSTS = [
  'api.piped.private.coffee', 'pipedapi.ducks.party',   // 200; ses akışı yok → yedek
  'pipedapi.adminforge.de', 'pipedapi.reallyaweso.me',
  'pipedapi.kavin.rocks', 'pipedapi.drgns.space'
];
const COBALT_HOSTS = [
  'https://api.cobalt.tools', 'https://cobalt-backend.canine.tools'
];
let ytCobaltOff = false;      // JWT/auth hatası görüldü → katman kapalı

/* --- KENDİ UÇ NOKTALARI (isteğe bağlı) ----------------------------------
   Topluluk örnekleri kapandığında uygulama tek bir host'a mahkûm kalmasın:
   kullanıcı kendi Invidious/Piped API adresini ekleyebilir. Adres yalnız
   localStorage'da tutulur ve deneme sıralamasının BAŞINA geçer; çalışmazsa
   yerleşik havuz aynen devam eder. */
const YT_CUSTOM_KEY = 'customHosts';
function ytCustomHosts() {
  const raw = store.get(YT_CUSTOM_KEY, []);
  return Array.isArray(raw) ? raw.filter(x => x && x.host) : [];
}
function ytCustomHostNames(kind) {
  return ytCustomHosts().filter(x => (x.kind || 'inv') === kind).map(x => x.host);
}
function ytAllAudioHosts() {
  const custom = ytCustomHostNames('inv');
  const rest = AUDIO_INSTANCES.filter(h => custom.indexOf(h) < 0);
  return custom.concat(rest);
}
function ytAllPipedHosts() {
  const custom = ytCustomHostNames('piped');
  const rest = PIPED_HOSTS.filter(h => custom.indexOf(h) < 0);
  return custom.concat(rest);
}
/* Adres → {host, kind}. "piped" içeren ad veya /streams ucu Piped, gerisi Invidious. */
function ytParseCustomHost(input) {
  const s = String(input || '').trim();
  if (!s) return null;
  let u;
  try { u = new URL(/^https?:\/\//i.test(s) ? s : 'https://' + s); } catch (e) { return null; }
  if (!/^https?:$/.test(u.protocol) || !u.hostname || u.hostname.indexOf('.') < 0) return null;
  if (u.hostname === 'localhost') return null;
  const host = u.hostname.toLowerCase();
  const kind = /piped/i.test(host) || /^\/streams\b/.test(u.pathname) ? 'piped' : 'inv';
  return { host, kind };
}
function ytAddCustomHost(input) {
  const p = ytParseCustomHost(input);
  if (!p) return { ok: false, msg: 'Geçerli bir adres değil (örn. https://invidious.example.com)' };
  const list = ytCustomHosts();
  if (list.some(x => x.host === p.host)) return { ok: false, msg: 'Bu adres zaten ekli' };
  if (ytAllAudioHosts().indexOf(p.host) >= 0 || ytAllPipedHosts().indexOf(p.host) >= 0) {
    return { ok: false, msg: 'Bu adres zaten yerleşik listede' };
  }
  list.unshift({ host: p.host, kind: p.kind, addedAt: Date.now() });
  store.set(YT_CUSTOM_KEY, list.slice(0, 8));
  return { ok: true, host: p.host, kind: p.kind };
}
function ytRemoveCustomHosts() { store.del(YT_CUSTOM_KEY); }
let ytCobaltErr = '';

/* --- HOST SAĞLIĞI -------------------------------------------------------
   Her host için son başarı/hata ve gecikme tutulur. Sıralama: sağlıklı
   (hızlı önce) → bilinmeyen → yeni düşmüş (10 dk atlanır). Böylece ölü bir
   örnek her parçada yeniden denenip saniyeler yemez. */
const YT_HOSTS_KEY = 'fw.ytHosts.v1';
const ytHost = new Map();     // host → { ms, okAt, failAt }
let ytHostSaved = 0;
(function ytHostLoad() {
  try {
    const raw = store.get(YT_HOSTS_KEY, null);
    if (!Array.isArray(raw)) return;
    raw.forEach(r => { if (r && r.h) ytHost.set(r.h, { ms: +r.ms || 0, okAt: +r.okAt || 0, failAt: +r.failAt || 0 }); });
  } catch (e) {}
})();
function ytHostSave() {
  if (Date.now() - ytHostSaved < 5000) return;
  ytHostSaved = Date.now();
  const rows = [...ytHost.entries()].map(([h, v]) => ({ h, ms: Math.round(v.ms || 0), okAt: v.okAt || 0, failAt: v.failAt || 0 }));
  try { store.set(YT_HOSTS_KEY, rows.slice(0, 40)); } catch (e) {}
}
function ytHostOk(host, ms) {
  if (!host) return;
  ytHost.set(host, { ms: +ms || 0, okAt: Date.now(), failAt: 0, fails: 0 });
  ytHostSave();
}
function ytHostBad(host) {
  if (!host) return;
  const prev = ytHost.get(host) || {};
  /* TEK hata host'u karantinaya almaz: kimi videolar tek tek 404/403 olabilir.
     İki vuruş kuralı — aksi hâlde çalışan tek örnek bir bozuk video yüzünden
     yarım saat devre dışı kalırdı. */
  ytHost.set(host, { ms: prev.ms || 0, okAt: 0, failAt: Date.now(), fails: (+prev.fails || 0) + 1 });
  ytHostSave();
}
const YT_HOST_DOWN_MS = 10 * 60 * 1000;     // düşen host 10 dk atlanır
function ytHostDown(host) {
  const v = ytHost.get(host);
  if (!v || !v.failAt || v.okAt) return false;
  if ((v.fails || 0) < 2) return false;
  return Date.now() - v.failAt < YT_HOST_DOWN_MS;
}
function ytRankHosts(list) {
  const now = Date.now();
  const score = h => {
    const v = ytHost.get(h);
    if (!v) return 1e6;                                     // bilinmeyen: ortada
    if (v.okAt && now - v.okAt < 6 * 3600e3) return v.ms || 500;   // sağlıklı: hızlı önce
    if (ytHostDown(h)) return 9e9;                          // düşmüş: en sona
    return 5e5;
  };
  return list.slice().sort((a, b) => score(a) - score(b));
}

/* --- SAĞLIK ÖZETİ (cihazda kalır) ---------------------------------------
   Her ses çözümlemesinin başarısı ve süresi son 30 kayıtta tutulur; Ayarlar →
   API panelindeki "Oynatma sağlığı" kartı buradan beslenir. Amaç, bir
   sağlayıcı bozulduğunda bunu tahmin etmek yerine ÖLÇMEK. */
const YT_DIAG_KEY = 'ytDiag';
const ytDiag = (() => {
  const raw = store.get(YT_DIAG_KEY, null);
  const plays = raw && Array.isArray(raw.plays)
    ? raw.plays.filter(x => x && typeof x.ok === 'boolean').slice(-29) : [];
  return { plays };
})();
function ytDiagSave() {
  try { store.set(YT_DIAG_KEY, { plays: ytDiag.plays.slice(-30) }); } catch (e) {}
}
function ytDiagResolve(ok, ms) {
  ytDiag.plays.push({ at: Date.now(), ok: !!ok, ms: Math.round(+ms || 0) });
  if (ytDiag.plays.length > 30) ytDiag.plays = ytDiag.plays.slice(-30);
  ytDiagSave();
}
function ytHealthSnapshot() {
  const plays = ytDiag.plays || [];
  const okN = plays.filter(x => x.ok).length;
  const times = plays.filter(x => x.ok).map(x => x.ms).filter(ms => ms > 0).sort((a, b) => a - b);
  const q = f => times.length ? times[Math.min(times.length - 1, Math.round((times.length - 1) * f))] : 0;
  const rows = [];
  const add = (list, kind) => list.forEach(h => {
    const v = ytHost.get(h) || {};
    const state = ytHostDown(h) ? 'down'
      : (v.okAt && Date.now() - v.okAt < 6 * 3600e3) ? 'ok'
      : v.failAt ? 'fail' : 'unknown';
    rows.push({
      host: h, kind, state, ms: Math.round(v.ms || 0), fails: +v.fails || 0,
      custom: ytCustomHostNames(kind).indexOf(h) >= 0
    });
  });
  add(ytAllAudioHosts(), 'inv');
  add(ytAllPipedHosts(), 'piped');
  const rank = s => s === 'ok' ? 0 : (s === 'down' || s === 'fail') ? 2 : 1;
  rows.sort((a, b) => rank(a.state) - rank(b.state) || (a.ms || 1e9) - (b.ms || 1e9));
  return {
    plays: plays.length, ok: okN,
    rate: plays.length ? Math.round((okN / plays.length) * 100) : -1,
    median: q(0.5), p95: q(0.95), rows
  };
}
const ytAudCache = new Map();     // videoId → {url, itag, mime, ext, host, tier, exp}
const ytAudMiss = new Map();      // videoId → zaman damgası (kısa olumsuz önbellek)

/* İlk başarılı sözü döndür (yanlış/ölü örnekler bekletmesin) */
function firstOk(list) {
  return new Promise(resolve => {
    let left = list.length, done = false;
    if (!left) { resolve(null); return; }
    list.forEach(p => Promise.resolve(p).then(v => {
      if (done) return;
      if (v) { done = true; resolve(v); return; }
      if (--left === 0) resolve(null);
    }, () => { if (!done && --left === 0) resolve(null); }));
  });
}

/* Invidious yanıtından ses-only formatı seç: m4a (iOS uyumu) → en yüksek bit hızı */
function pickAudioFmt(j) {
  if (!j) return null;
  const all = (Array.isArray(j.adaptiveFormats) ? j.adaptiveFormats : [])
    .concat(Array.isArray(j.formats) ? j.formats : []);
  const audio = all.filter(f => f && f.url && String(f.type || '').startsWith('audio'));
  if (!audio.length) return null;
  const score = f => (/mp4/.test(String(f.type)) ? 1e9 : 0) + (parseInt(f.bitrate || f.average_bitrate || 0, 10) || 0);
  const best = audio.slice().sort((a, b) => score(b) - score(a))[0];
  return {
    url: best.url, itag: best.itag || 140, mime: String(best.type || ''),
    ext: /mp4/.test(String(best.type)) ? 'm4a' : 'weba'
  };
}

/* --- Katman 2: Piped ---------------------------------------------------- */
function pickPipedAudio(j, host) {
  if (!j) return null;
  const list = (Array.isArray(j.audioStreams) ? j.audioStreams : []).filter(s => s && s.url);
  if (!list.length) return null;
  const score = s => (/m4a|mp4/.test(String(s.mimeType || '')) ? 1e9 : 0) + (parseInt(s.bitrate || 0, 10) || 0);
  const best = list.slice().sort((a, b) => score(b) - score(a))[0];
  const mime = String(best.mimeType || best.format || '');
  return {
    url: best.url, itag: best.itag || 140, mime,
    ext: /m4a|mp4/.test(mime) ? 'm4a' : 'weba', host, tier: 2
  };
}
async function resolvePiped(videoId, ms) {
  const hosts = ytRankHosts(ytAllPipedHosts()).filter(h => !ytHostDown(h));
  return firstOk(hosts.map(h => {
    const t0 = performance.now();
    return fetchJson(`https://${h}/streams/${videoId}`, ms)
      .then(j => {
        const f = pickPipedAudio(j, h);
        /* 200 + ses yok = kullanışsız örnek: düşmüş say (her parçada denenmesin) */
        if (f) ytHostOk(h, performance.now() - t0); else ytHostBad(h);
        return f;
      })
      .catch(() => { ytHostBad(h); return null; });
  }));
}

/* --- Katman 3: Cobalt (POST) -------------------------------------------
   Güncel API (v10): POST /  { url, downloadMode:"audio", audioFormat:"mp3|m4a" }
   Yanıt: { status:"tunnel"|"redirect"|"stream", url } ya da
          { status:"error", error:{ code } }.
   Genel uçlar anonim kullanımda `error.api.auth.jwt.missing` döndürüyor →
   bu kodu görünce katman oturum boyunca kapatılır (her parçada 2 saniye
   boşa POST atmak yerine hiç denenmez). */
async function resolveCobalt(host, videoId, ms) {
  if (ytCobaltOff) return null;
  const ctrl = new AbortController();
  const timer = setTimeout(() => { try { ctrl.abort(); } catch (e) {} }, ms);
  try {
    const r = await fetch(String(host).replace(/\/$/, '') + '/', {
      method: 'POST', signal: ctrl.signal,
      headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
      body: JSON.stringify({
        url: 'https://www.youtube.com/watch?v=' + videoId,
        downloadMode: 'audio', audioFormat: 'm4a'
      })
    });
    let j = null;
    try { j = await r.json(); } catch (e) { j = null; }
    const code = j && j.error && (j.error.code || j.error);
    if (code) {
      ytCobaltErr = String(typeof code === 'string' ? code : JSON.stringify(code)).slice(0, 80);
      /* yetki/captcha hataları kalıcıdır: tüm Cobalt katmanını kapat */
      if (/auth|jwt|api\.key|turnstile|captcha/i.test(ytCobaltErr)) ytCobaltOff = true;
      ytHostBad(host);
      return null;
    }
    if (!r.ok) { ytHostBad(host); return null; }
    const u = (j && (j.url || (Array.isArray(j.picker) && j.picker[0] && j.picker[0].url))) || '';
    if (!u || typeof u !== 'string') { ytHostBad(host); return null; }
    ytHostOk(host, 0);
    return { url: u, itag: 140, mime: 'audio/mp4', ext: 'm4a', host, tier: 3 };
  } catch (e) { return null; }
  finally { clearTimeout(timer); }
}
async function resolveCobaltAll(videoId, ms) {
  return firstOk(COBALT_HOSTS.map(h => resolveCobalt(h, videoId, ms)));
}

/* --- Katman 1: Invidious ----------------------------------------------- */
async function resolveInvidious(videoId, ms) {
  /* Sağlıklı örnekler önde; düşenler listeye hiç girmez (hızlı düşüş). */
  const hosts = ytRankHosts(ytAllAudioHosts()).filter(h => !ytHostDown(h));
  return firstOk(hosts.map(h => {
    const t0 = performance.now();
    /* `local=true`: örnek ses URL'lerini KENDİ origin'inden verir
       (`https://ornek/videoplayback?...`). Bu URL hem <audio> ile çalar hem
       fetch() ile okunur → offline indirme gerçekten çalışır; CORS'suz 302
       zinciri (/latest_version → companion) tamamen atlanır. */
    return fetchJson(`https://${h}/api/v1/videos/${videoId}?local=true`, ms)
      .then(j => {
        const f = pickAudioFmt(j);
        if (!f) { ytHostBad(h); return null; }
        ytHostOk(h, performance.now() - t0);
        return Object.assign({ host: h, tier: 1 }, f);
      })
      .catch(() => { ytHostBad(h); return null; });
  }));
}

/* Tüm katmanları SIRAYLA dener: 1 başarılıysa durur, değilse 2 ve 3 paralel. */
/* Üç katman PARALEL yarışır: eskiden Invidious beklenir, başarısızsa Piped +
   Cobalt denenirdi → ölü Invidious 7 sn + katmanlar 7 sn = 14 sn boş bekleme.
   Artık ilk ses veren katman kazanır (~1,4 sn). Aynı video için 3 katman
   isteği paralel gider; hepsi ücretsiz/anahtarsız uçlar. */
async function resolveYTTiers(videoId, ms) {
  const out = [];
  const tiers = [
    resolveInvidious(videoId, ms).catch(() => null),
    resolvePiped(videoId, ms).catch(() => null),
    resolveCobaltAll(videoId, ms).catch(() => null)
  ];
  const winner = await firstOk(tiers);
  if (winner) out.push(winner);
  /* kazanan yoksa kaybedenler de birer sonuç döndürebilir (yedek URL) */
  if (out.length) {
    const rest = await Promise.all(tiers).catch(() => []);
    rest.forEach(r => { if (r && r.url && (!out[0] || r.url !== out[0].url)) out.push(r); });
  }
  return out;
}

async function resolveYTAudio(videoId, opts) {
  const o = opts || {};
  if (!videoId) return null;
  const now = Date.now();
  const tResolve = performance.now();
  if (!o.force) {
    const hit = ytAudCache.get(videoId);
    if (hit && hit.exp > now) return hit;
    if (ytAudMiss.get(videoId)) return null;      // kısa süreliğine tekrar deneme
  }
  const list = await resolveYTTiers(videoId, o.ms || 7000);
  const res = list[0] || null;
  if (res) {
    res.exp = now + 5 * 60 * 60 * 1000;          // akış imzası ~6 saat geçerli
    ytAudCache.set(videoId, res);
    ytAudMiss.delete(videoId);
    ytNoteSuccess();                              // sağlayıcı yeniden sağlıklı
  } else {
    /* kısa olumsuz önbellek: örnekler ölüp dirilebilir, elle yeniden denemeyi
       kilitlemesin — kurtarma döngüsü kısa süre sonra tekrar dener */
    ytAudMiss.set(videoId, now);
    setTimeout(() => ytAudMiss.delete(videoId), 10000);
  }
  if (!res) ytDiscoverInstances();          // örneklere yenilerini ekle (arka planda)
  ytDiagResolve(!!res, performance.now() - tResolve);
  return res;
}

/* Örnek listesi canlı tutulur: Invidious ekosistemi hızla döner.
   Resmî listeden API destekli https örnekleri aday listesinin başına eklenir. */
let ytDiscAt = 0;
async function ytDiscoverInstances() {
  if (Date.now() - ytDiscAt < 600000) return;      // en fazla 10 sn'de bir değil, 10 dk'da bir
  ytDiscAt = Date.now();
  try {
    const j = await fetchJson('https://api.invidious.io/instances.json', 8000);
    const rows = Array.isArray(j) ? j : [];
    rows.forEach(r => {
      const m = r && r[1];
      if (!m || m.type !== 'https' || m.api !== true) return;
      const h = String(r[0] || '').trim();
      if (h && AUDIO_INSTANCES.indexOf(h) < 0) AUDIO_INSTANCES.unshift(h);
    });
  } catch (e) {}
}

/* Proxy adayları: örneğin kendi /latest_version?local=true ucu medyayı
   ÖRNEĞİN origin'inden akıtır (302 yok, imza IP'ye bağlı değil). Eski
   yt-comp* "companion" tünelleri 2026 itibarıyla tamamen ölü: her biri
   ~1 sn bekletip hata veriyor, üstüne soğuma kilidini tetikliyordu. */
function ytProxyHosts() {
  const all = [YT_MAIN_HOST].concat(ytAllAudioHosts());
  const uniq = all.filter((h, i) => h && all.indexOf(h) === i && !ytHostDown(h));
  return ytRankHosts(uniq);
}
function ytAudioProxyUrls(res, videoId) {
  const itag = (res && res.itag) || 140;
  const path = `/latest_version?id=${encodeURIComponent(videoId)}&itag=${itag}&local=true`;
  /* En fazla 3 aday: ilk aday çalışan hosttur, kalanı yedek. Ölü hostlar
     sıralamada sona düştüğü için burada görünmez. */
  return ytProxyHosts().slice(0, 3).map(h => `https://${h}` + path);
}

/* --- Arka plan sağlık taraması ------------------------------------------
   Açılıştan sonra boşta çalışır: bilinen + resmî listeden keşfedilen
   örnekleri ufak bir istekle sınar, çalışanları hıza göre öne alır. Böylece
   ilk şarkıda ölü örnek sırası beklenmez; sonuçlar cihazda saklanır. */
let ytHealthAt = 0, ytHealthBusy = false;
const YT_PROBE_ID = 'dQw4w9WgXcQ';      // sabit, herkese açık test videosu
async function ytProbeHost(h) {
  const t0 = performance.now();
  try {
    const j = await fetchJson(`https://${h}/api/v1/videos/${YT_PROBE_ID}?fields=adaptiveFormats,formatStreams`, 3500);
    const f = pickAudioFmt(j);
    if (f) ytHostOk(h, performance.now() - t0); else ytHostBad(h);
    return !!f;
  } catch (e) { ytHostBad(h); return false; }
}
/* Piped ucu: /streams yanıtı ses akışı içermeli (200 + boş liste = kullanışsız) */
async function ytProbePipedHost(h) {
  const t0 = performance.now();
  try {
    const j = await fetchJson(`https://${h}/streams/${YT_PROBE_ID}`, 3500);
    if (pickPipedAudio(j, h)) { ytHostOk(h, performance.now() - t0); return true; }
    ytHostBad(h); return false;
  } catch (e) { ytHostBad(h); return false; }
}
async function ytHealthCheck(force) {
  if (ytHealthBusy) return;
  if (!force && Date.now() - ytHealthAt < 6 * 3600e3) return;   // 6 saatte bir
  ytHealthBusy = true;
  ytHealthAt = Date.now();
  try {
    await ytDiscoverInstances();
    const pool = ytAllAudioHosts().filter((h, i, a) => a.indexOf(h) === i).slice(0, 10);
    const pipedPool = ytAllPipedHosts().filter((h, i, a) => a.indexOf(h) === i).slice(0, 4);
    /* Paralel sınama: sırayla 14 uç × 3,5 sn = 49 sn'ye kadar sürüyordu;
       hepsi aynı anda ~4 sn'de biter (uçlar zaten ücretsiz/anahtarsız). */
    const ok = [];
    const invResults = await Promise.all(pool.map(h =>
      ytProbeHost(h).then(v => ({ h, v })).catch(() => ({ h, v: false }))));
    invResults.forEach(r => { if (r.v) ok.push(r.h); });
    await Promise.all(pipedPool.map(h => ytProbePipedHost(h).catch(() => false)));
    if (ok.length) {
      /* Yalnız YERLEŞİK örnekleri yeniden sırala: kullanıcının eklediği adres
         sabit listeye yazılmaz (silinince kalıntı kalmasın). */
      const custom = ytCustomHostNames('inv');
      const builtinOk = ok.filter(h => custom.indexOf(h) < 0);
      const rest = AUDIO_INSTANCES.filter(h => builtinOk.indexOf(h) < 0);
      AUDIO_INSTANCES.length = 0;
      ytRankHosts(builtinOk).concat(rest).forEach(h => AUDIO_INSTANCES.push(h));
      ytHostSave();
    }
  } catch (e) {}
  finally { ytHealthBusy = false; }
}
function ytHealthStart() {
  const run = () => { ytHealthCheck().catch(() => {}); };
  if ('requestIdleCallback' in window) requestIdleCallback(run, { timeout: 6000 });
  else setTimeout(run, 4000);
}

/* --- Oturum: YouTube sesini <audio>'ye devretme --------------------------
   PWA'de arka plan/kilit ekranında sesin sürmesinin TEK güvenli yolu sesi
   <audio>'ye devretmektir (iframe sayfa gizlenince kendiliğinden durur).
   Oturum asla sessizce ölmez; her katman sırayla denenir:
     1) doğrudan uçlar — companion tünelleri + örnek /latest_version
        (API çağrısı gerekmez; <audio> oynatmak için CORS da gerekmez)
     2) taze API çözümlemesi (Invidious metadata → doğrudan googlevideo URL)
     3) tüm dosyayı indirip blob olarak yerel oynatma (bağlantı kopsa bile sürer)
     4) son çare: YouTube iframe (yalnız görünür hâlde anlamlı)
   Bir aday düşerse kaldığı KONUMDAN diğerine geçilir; gizliyken tekrar denenir. */
const ytSes = { active: false, key: '', vid: '', url: '', ext: '',
                cands: [], ci: 0, lastPos: 0, blob: '',
                srcAlive: false, trying: false, rec: false, starting: false,
                startedAt: 0, refillTried: false };
/* İlk saniyede ölen kaynaklar (0.00 ↔ 0.01 gidip gelip kesilme) bir daha
   denenmez — aynı uç tekrar tekrar denenirse döngü hiç bitmez. */
const ytBadUrls = new Set();
/* Canlı spektrum için CORS'lu akış tercih edilir. CORS'suz bir kaynağı Web
   Audio'ya bağlamak çıkışı sessize aldığından, bu mod yalnızca gerçekten
   CORS'lu bir akış çalarsa analizöre bağlanır; hiçbiri çalmazsa
   `vizCorsGiveUp` ile sessizce eski (CORS'suz) yola dönülür. */
let vizCorsGiveUp = false;
let ytIframeStopped = false;      // iframe yalnız duraklatıldı mı, tamamen bırakıldı mı?

/* Ardışık hızlı hata = sunucu bizi sınırlıyor (429/404). Aynı sunucuya üst üste
   istek atmak durumu kötüleştirir → soğuma: bu süre boyunca istek atılmaz,
   şarkı iframe'den sürer, tekrar deneme soğuma bitimine ertelenir. */
let ytCoolUntil = 0, ytFailStreak = 0, ytFailWin = 0;
function ytCooling() { return Date.now() < ytCoolUntil; }
function ytCoolLeft() { return Math.max(0, ytCoolUntil - Date.now()); }
function ytNoteFailure() {
  const now = Date.now();
  if (now - ytFailWin > 6000) { ytFailWin = now; ytFailStreak = 0; }
  if (++ytFailStreak >= 3) {
    /* 3. hatadan sonra 15 sn → 30 sn → 60 sn (daha fazlası değil: pil/kuot) */
    const extra = Math.min(60000, 15000 * Math.pow(2, Math.min(ytFailStreak - 3, 2)));
    ytCoolUntil = Math.max(ytCoolUntil, now + extra);
  }
}
function ytNoteSuccess() { ytFailStreak = 0; ytFailWin = 0; ytCoolUntil = 0; }
let ytAutoWanted = false;        // kullanıcı oynatmak istiyor (autoplay dahil)
let ytHandoffFor = '';           // başarılı devir yapılan parça (tekrar denenmez)
let ytBgToasted = false;         // "arka plan hazır" bildirimi oturumda bir kez
let ytHoTimer = 0, ytHoN = 0;    // devir yeniden deneme kuyruğu
let ytHoFail = '';               // deviri düşen parça (aynı parça anında tekrar denemez)

function ytSesOn(t) { return !!(t && ytSes.active && ytSes.key === t.key); }

/* --- Yükleme göstergesi -------------------------------------------------
   Kaynak çözülürken ekran 0:00'da donmuş gibi görünüyordu; kullanıcı
   "çalmıyor mu?" diye bekliyordu. Bu bayrak mini çubukta ve tam oynatıcıda
   dönen bir nokta + "hazırlanıyor" metni gösterir. */
let ytLoadingOn = false;
function setYtLoading(on) {
  on = !!on;
  if (on === ytLoadingOn) return;
  ytLoadingOn = on;
  document.body.classList.toggle('is-yt-loading', on);
  const lab = $('#fp-label');
  if (lab) {
    lab.classList.toggle('is-busy', on);
    lab.textContent = on ? 'Ses hazırlanıyor' : 'Şimdi çalıyor';
  }
  const sp = $('#pl-spin');
  if (sp) sp.hidden = !on;
}
function ytHoReset() { if (ytHoTimer) { clearTimeout(ytHoTimer); ytHoTimer = 0; } ytHoN = 0; }

function ytSesStop() {
  const wasBlob = ytSes.blob;
  if (!ytSes.active && !wasBlob) return;
  ytSes.active = false; ytSes.key = ''; ytSes.vid = ''; ytSes.url = ''; ytSes.ext = '';
  ytSes.cands = []; ytSes.ci = 0; ytSes.trying = false; ytSes.rec = false;
  ytSes.blob = ''; ytSes.srcAlive = false; ytSes.startedAt = 0; ytSes.refillTried = false;
  /* active kapandıktan SONRA durdur: 'pause' olayı ytSesOn() = false görsün */
  try { ytAudio.pause(); } catch (e) {}
  try { ytAudio.removeAttribute('src'); ytAudio.load(); } catch (e) {}
  if (wasBlob) setTimeout(() => { try { URL.revokeObjectURL(wasBlob); } catch (e) {} }, 5000);
}

/* Tek aday dene: başlık bilgisi gelirse kabul, hata/7 sn zaman aşımı → sıradaki */
function ytAudioTry(url, pos, deadline) {
  const gen = mediaGen;                 // bu deneme hangi parçaya ait
  return new Promise(resolve => {
    let done = false;
    const dropListeners = () => {
      ytAudio.removeEventListener('loadedmetadata', onOk);
      ytAudio.removeEventListener('error', onBad);
    };
    const fin = ok => {
      if (done) return;
      done = true;
      clearTimeout(tid);
      dropListeners();
      /* parça değişti: bu denemenin sonucu yeni akışa HİÇ dokunmamalı */
      if (gen !== mediaGen) { resolve(false); return; }
      if (!ok) {
        /* Aday bazlı hata (403/404/ölü host) SAĞLAYICI arızası değildir:
           soğuma sayacına YAZILMAZ — yoksa 3 ölü aday tüm oynatmayı 15 sn
           kilitliyordu ("0:00'da takılı kalma"nın ana nedeni). */
        try { ytAudio.removeAttribute('src'); ytAudio.load(); } catch (e) {}
      }
      resolve(ok);
    };
    const onOk = () => {
      /* parça değiştiyse geç gelen metadata'yı yoksay (eski listener yeni
         kaynağa bağlanıp eski saniyeye atlamasın) */
      if (gen !== mediaGen) { fin(false); return; }
      /* kaynak artık geçerli: konum güncellemeleri yeniden açılır ve hedef
         konum anında yazılır (seek tamamlanana kadar gelen timeupdate(0)
         lastPos'u yanlışlıkla sıfırlamasın) */
      ytSes.srcAlive = true;
      try {
        const d = ytAudio.duration;
        const target = pos > 0 ? Math.min(pos, isFinite(d) && d > 1 ? d - 1 : pos) : 0;
        /* hedef HER ZAMAN yazılır: 0 ise de açıkça başa sarılır */
        ytAudio.currentTime = target > 0 ? target : 0;
        ytSes.lastPos = target > 0 ? target : 0;
      } catch (e) {}
      fin(true);
    };
    const onBad = () => fin(false);
    /* Ölü uçlar 'error' ile ~10 ms'de düşer; bu süre yalnız YAVAŞ ama
       sağlam uçlar için (örnek proxy'si ilk baytı ~2,5–4 sn'de verir).
       Eski 3,2 sn sınırı çalışan proxy'leri de "ölü" sayıyordu. */
    /* Görünürken 4 sn: örnek proxy'sinin ilk baytı ~1,5–2,5 sn; 7 sn'lik eski
       sınır ölü uçlarda kullanıcıyı boş bekletiyordu. Gizliyken (arka plan
       kurtarma) daha sabırlıyız. */
    const cap = document.hidden ? 12000 : 4000;
    const left = deadline ? Math.max(1500, deadline - Date.now()) : cap;
    const tid = setTimeout(() => fin(false), Math.min(cap, left));
    ytAudio.addEventListener('loadedmetadata', onOk);
    ytAudio.addEventListener('error', onBad);
    try {
      ytAudio.currentTime = 0;          // kaynak yazılmadan önce konum sıfır
      /* crossOrigin YAZILMAZ: googlevideo ve örnek proxy'leri medyayı
         CORS'suz sunar; öznitelik yüklemeyi tamamen düşürür. (Görselleştirici
         YouTube'da bu yüzden devre dışı; ses her koşulda çalar.) */
      if (ytAudio.hasAttribute('crossorigin')) ytAudio.removeAttribute('crossorigin');
      ytAudio.src = url; ytAudio.load();
      /* Baştan çalınacaksa metadata'yı BEKLEMEDEN oynatmayı başlat: tarayıcı
         ilk ses verisiyle birlikte çalar, aradaki metadata turu (~100-300 ms)
         kullanıcının beklediği sessizliğe eklenmez. Konum > 0 ise seek için
         metadata şart, o durumda eski yol izlenir. */
      if (!(pos > 0.5)) {
        const p = ytAudio.play();
        if (p && typeof p.catch === 'function') p.catch(() => {});
      }
    } catch (e) { fin(false); }
  });
}

/* Çalma adayları: ön hazırlanmış doğrudan URL en önde, sonra API'siz tüneller.
   Doğrudan URL bir tünel yönlendirmesi (302) yaşamaz; ön hazırlama sırasında
   bağlantısı ısıtıldığı için ilk ses ~yarı yarıya erken gelir. URL yoksa
   (ön hazırlama yapılmadı) eski sıra aynen korunur. */
/* CORS'lu oynatma modu KALDIRILDI (ses > görselleştirici).
   googlevideo uçları Access-Control-Allow-Origin göndermez; <<audio>>'ya
   crossorigin yazmak yüklemeyi tamamen düşürüyordu. YouTube sesi artık her
   zaman CORS'suz çalar; canlı spektrum YouTube'da devre dışı kalır (yerel
   dosyalarda ve mikrofon girişinde çalışmaya devam eder). */
function ytCorsOn() { return false; }

/* Aday sırası: 1) çözümlenmiş doğrudan URL (en hızlı, ~0,5 sn)
                2) örnek proxy'leri (yavaş ama IP/imza bağımsız)
   Ölü "companion" tünelleri ya da HTML dönen düz /latest_version uçları
   listeye HİÇ girmez — her biri boşa 1–3 sn yiyordu. */
function ytStreamCandidates(videoId, res) {
  const list = [];
  const add = u => { if (u && list.indexOf(u) < 0) list.push(u); };
  if (!videoId) return list;
  if (res && res.url) add(res.url);
  (res && Array.isArray(res.alt) ? res.alt : []).forEach(add);
  ytAudioProxyUrls(res, videoId).forEach(add);
  return list;
}

/* --- Ön hazırlama (prefetch): tıklamadan önce akışı çöz, bağlantıyı ısıt --
   Kullanıcı satıra hover olduğunda ya da sıradaki parça belli olduğunda
   videoId'nin ses URL'si arka planda çözülür; ayrı ve SESSİZ bir <audio>
   öğesiyle yalnız metadata istenir (dosya indirilmez). Tıklama anında URL
   hazır ve bağlantı sıcak olur: DNS + TLS + 302 beklemesi tıklamanın önüne
   geçmez. Aynı anda tek ön hazırlama çalışır, parça değişirse iptal edilir. */
const ytPre = { vid: '', res: null, el: null, el2: null, at: 0, job: 0 };
const YT_PRE_TTL = 5 * 60 * 1000;        // imzalı URL'ler ~6 saat yaşar; 5 dk taze sayılır

function ytPreDrop() {                    // yalnız ısıtma öğelerini bırak (çözüm saklanır)
  [ytPre.el, ytPre.el2].forEach(el => {
    if (!el) return;
    try { el.pause(); el.removeAttribute('src'); el.load(); } catch (e) {}
  });
  ytPre.el = null;
  ytPre.el2 = null;
}
function ytPreCancel() {
  ytPre.job++;
  ytPreDrop();
  ytPre.vid = ''; ytPre.res = null; ytPre.at = 0;
}
function ytPreResFor(track) {
  if (!track || !track.videoId) return null;
  if (ytPre.vid !== track.videoId || !ytPre.res) return null;
  if (Date.now() - ytPre.at > YT_PRE_TTL) return null;
  return ytPre.res;
}
function ytPreWarm(url) {
  if (!url) return;
  try {
    if (!ytPre.el) {
      const a = document.createElement('audio');
      a.preload = 'metadata';            // birkaç KB: DNS + TLS + ilk blok yeter
      a.muted = true;                    // asla ses çıkarmasın
      a.setAttribute('aria-hidden', 'true');
      ytPre.el = a;
    }
    if (ytPre.el.src !== url) { ytPre.el.src = url; ytPre.el.load(); }
  } catch (e) {}
}
/* Proxy adayını da ısıt: örnek sunucusu medyayı KENDİ origin'inden akıttığı
   için ilk bayt 2,5–4 sn sürebiliyor. Bağlantı önceden kurulunca tıklamada
   bu bekleme büyük ölçüde kayboluyor (doğrudan URL IP'ye bağlıysa kurtarıcı). */
/* Bir ısıtma ucu hata verdiyse (429/403) aynı host'u iki dakika boyunca
   denemeyiz: aksi hâlde her parça seçiminde boşa giden istekler birikiyor. */
const ytWarmSkip = new Map();
function ytPreWarmProxy(url) {
  if (!url) return;
  let host = '';
  try { host = new URL(url).host; } catch (e) {}
  if (host && (ytWarmSkip.get(host) || 0) > Date.now()) return;
  try {
    if (!ytPre.el2) {
      const a = document.createElement('audio');
      a.preload = 'metadata';
      a.muted = true;
      a.setAttribute('aria-hidden', 'true');
      a.onerror = () => { if (a.dataset.host) ytWarmSkip.set(a.dataset.host, Date.now() + 120000); };
      ytPre.el2 = a;
    }
    if (host) ytPre.el2.dataset.host = host;
    if (ytPre.el2.src !== url) { ytPre.el2.src = url; ytPre.el2.load(); }
  } catch (e) {}
}

async function ytPrefetch(track) {
  if (!track || track.source !== 'youtube' || !track.videoId) return;
  if (!navigator.onLine || ytCooling()) return;
  if (ytSes.active && ytSes.vid === track.videoId) return;         // zaten çalıyor
  if (ytPre.vid === track.videoId && ytPre.res && Date.now() - ytPre.at < YT_PRE_TTL) {
    ytPreWarm(ytPre.res.url);                                     // hazır: bağlantıyı tazele
    ytPreWarmProxy(ytAudioProxyUrls(ytPre.res, track.videoId)[0]);
    return;
  }
  const vid = track.videoId;
  const job = ++ytPre.job;
  ytPreDrop();
  ytPre.vid = vid; ytPre.res = null; ytPre.at = Date.now();
  const hit = ytAudCache.get(vid);
  if (hit && hit.exp > Date.now() && hit.url) {                   // önbellekteki URL: anında ısıt
    ytPre.res = hit; ytPreWarm(hit.url);
    ytPreWarmProxy(ytAudioProxyUrls(hit, vid)[0]);
    return;
  }
  if (ytAudMiss.get(vid)) return;                                  // biraz önce başarısız oldu
  const res = await resolveYTAudio(vid, { ms: 6000 }).catch(() => null);
  if (job !== ytPre.job || ytPre.vid !== vid) return;              // bu arada başka parça seçildi
  if (!res) return;
  ytPre.res = res; ytPre.at = Date.now();
  ytPreWarm(res.url);
  /* Doğrudan URL IP'ye bağlı olduğunda oynatma proxy'ye düşer; proxy'nin
     yavaş ilk baytı tıklamada beklemesin diye o da ısıtılır. */
  ytPreWarmProxy(ytAudioProxyUrls(res, vid)[0]);
}

/* Hover: fare bir satır üzerinden geçerken saniyede onlarca istek olmasın —
   140 ms beklenir, aynı satır için tekrar çalışmaz. */
let ytHoverTimer = 0, ytHoverKey = '';
function ytPrefetchSoon(track) {
  if (!track || track.source !== 'youtube' || !track.videoId) return;
  if (track.key === ytHoverKey) return;
  ytHoverKey = track.key;
  clearTimeout(ytHoverTimer);
  ytHoverTimer = setTimeout(() => { ytHoverTimer = 0; ytPrefetch(track); }, 140);
}

/* Adaylar bitince TÜM katmanlardan (Invidious → Piped → Cobalt) yeni
   URL'ler ekle (oturumda bir kez). Katmanlar arası yarış sayesinde tek bir
   topluluk sunucusu ölse bile şarkı kesilmez. */
async function ytRefillCands() {
  if (!ytSes.vid || ytSes.refillTried) return;
  ytSes.refillTried = true;
  if (ytCooling()) return;                          // sunucu sınırlarken istek atma
  let list = await resolveYTTiers(ytSes.vid, 8000).catch(() => []);
  if (!list.length) {
    ytNoteFailure();                                // tüm katmanlar cevap vermedi
    await ytDiscoverInstances();                    // örnek listesi bayat olabilir
    list = await resolveYTTiers(ytSes.vid, 8000).catch(() => []);
  }
  if (list.length) {
    list.forEach(r => {
      if (r && r.url && ytSes.cands.indexOf(r.url) < 0) ytSes.cands.push(r.url);   // katman sırası korunur
      if (r && r.tier === 1) ytStreamCandidates(ytSes.vid, r).forEach(u => {
        if (ytSes.cands.indexOf(u) < 0) ytSes.cands.push(u);
      });
    });
  } else ytNoteFailure();
}

/* Bir sonraki çalışır adayı bulup oynat (ölen uçlar atlanır).
   deadline: bütçe bitince yeni adaya başlanmaz (kullanıcı 0:00'da beklemesin). */
async function ytAdvance(pos, deadline) {
  if (ytSes.ci > ytSes.cands.length) ytSes.ci = ytSes.cands.length;   // sapma koruması
  if (ytSes.ci >= ytSes.cands.length && !(deadline && Date.now() > deadline)) await ytRefillCands();
  while (ytSes.ci < ytSes.cands.length) {
    if (!ytSes.active) return false;                 // parça değişti → bu kuyruk bayat
    if (deadline && Date.now() > deadline) return false;
    if (ytCooling()) return false;                   // sunucu sınırlıyor → istek atma
    const url = ytSes.cands[ytSes.ci];
    if (ytBadUrls.has(url)) { ytSes.ci++; continue; }   // bu uç ilk saniyede ölmüştü
    const ok = await ytAudioTry(url, pos, deadline);
    if (!ytSes.active) return false;                // bu sırada oturum kapatıldı
    if (ok) { ytSes.url = url; return true; }
    ytSes.ci++;
  }
  return false;
}

/* Son katman: dosyanın tamamını tünel üzerinden indirip blob olarak çal.
   Bağlantı kopsa bile oynatma sürer (dosya bellekte). */
async function ytFetchAudioBlob(videoId, deadline) {
  if (!videoId) return null;
  /* En fazla 3 uç ve 8 sn: tüm dosyayı indirmek yedek yol; burada 8 uç × 30 sn
     beklemek "0:00'da takılı kalma"nın en uzun kuyruğuydu. */
  for (const u of ytAudioProxyUrls({ itag: 140 }, videoId).slice(0, 3)) {
    if (deadline && Date.now() > deadline) return null;
    const ac = new AbortController();
    const wait = Math.min(8000, deadline ? Math.max(2500, deadline - Date.now()) : 8000);
    const tid = setTimeout(() => { try { ac.abort(); } catch (e) {} }, wait);
    try {
      const r = await fetch(u, { signal: ac.signal });
      const ct = String((r && r.headers.get('content-type')) || '').toLowerCase();
      if (r && r.ok && ct.indexOf('text/html') !== 0) {
        const b = await r.blob();
        if (b && b.size > 1024) return b;
      }
    } catch (e) { /* sıradaki tünel */ }
    finally { clearTimeout(tid); }
  }
  return null;
}

async function ytBlobPlay(pos, deadline) {
  if (!navigator.onLine || !ytSes.active || !ytSes.vid) return false;
  if (deadline && Date.now() > deadline) return false;
  try {
    const blob = await ytFetchAudioBlob(ytSes.vid, deadline);
    if (!blob || !ytSes.active) return false;
    const url = URL.createObjectURL(blob);
    const ok = await ytAudioTry(url, pos, deadline);
    if (!ok) { try { URL.revokeObjectURL(url); } catch (e) {} return false; }
    ytSes.url = url; ytSes.blob = url; ytSes.ext = 'm4a';
    return true;
  } catch (e) { return false; }
}

/* Metadata gelmesi YETMEZ: başlıkların bir kısmı ilk saniyede ölür ve ekran
   0.00 ↔ 0.01 gidip gelip kesilir. Kaynak, ses GERÇEKTEN ilerleyene kadar
   kararlı sayılmaz; ilerlemiyorsa işaretlenip bir sonrakine geçilir. */
function ytPlayStable(ms) {
  return new Promise(resolve => {
    if (!ytSes.active) { resolve(false); return; }
    let done = false, iv = 0;
    const t0 = performance.now();
    let base = 0;
    try { base = ytAudio.currentTime || 0; } catch (e) { base = 0; }
    const fin = ok => {
      if (done) return;
      done = true;
      clearInterval(iv);
      ytAudio.removeEventListener('error', bad);
      resolve(ok);
    };
    const bad = () => fin(false);
    ytAudio.addEventListener('error', bad);
    iv = setInterval(() => {
      if (done) return;
      if (!ytSes.active || ytAudio.ended) return fin(false);
      let ct = 0;
      try { ct = ytAudio.currentTime || 0; } catch (e) {}
      if (ct >= base + 0.25) return fin(true);        // ilerleme var → kaynak sağ
      if (performance.now() - t0 >= ms) fin(false);
    }, 100);
  });
}

/* oynat + kararlılık sınaması. iframe ancak ses GERÇEKTEN başlarken
   duraklatılır: adaylar arasında geçen sürede şarkı iframe'den devam eder,
   kullanıcı hiçbir sessizlik yaşamaz. */
async function ytStartAndVerify() {
  try { if (ytPlayer && ytReady) ytPlayer.pauseVideo(); } catch (e) {}
  try { await ytAudio.play(); }
  catch (e) {
    await new Promise(r => setTimeout(r, 400));       // Android'de ilk red bir kez tekrarlanır
    try { await ytAudio.play(); } catch (e2) { return false; }
  }
  return ytPlayStable(1400);
}

/* Gömme oynatıcı kaldırıldı: adaylar arasında boşluk kapatma katmanı yok.
   (Fonksiyon çağrı noktaları için korunuyor.) */
function ytKeepIframeAlive() {}

/* Tüm katmanlar: her kaynak OYNATILIPI SINANIR, kararsızsa bir sonrakine geç.
   deadline = bu ana kadar bitmezse iframe'e dön (görünürken uzun sessizlik yok). */
async function ytEnsurePlaying(pos, deadline) {
  const gen = mediaGen;
  const left = () => !deadline || Date.now() < deadline;
  if (ytCooling()) return false;                      // sunucu sınırlıyor → istek atma
  for (let guard = 0; guard < 6; guard++) {
    if (gen !== mediaGen || !ytSes.active) return false;   // parça değişti → bayat deneme
    if (!left() || ytCooling()) break;
    if (!(await ytAdvance(pos, deadline))) break;     // adaylar tükendi / bütçe bitti
    if (await ytStartAndVerify()) { ytNoteSuccess(); return true; }
    if (ytSes.url) ytBadUrls.add(ytSes.url);          // ilk saniyede öldü → bir daha yok
    ytNoteFailure();                                  // art arda hatalar → soğuma
    try { ytAudio.pause(); } catch (e) {}
    if (!ytSes.active) return false;
    ytKeepIframeAlive();                              // aradaki ses boşluğunu kapat
    if (ytCooling()) break;
    await new Promise(r => setTimeout(r, 140));       // istekleri arka arkaya atma (kısa: sıradaki aday hemen)

  }
  /* son katman: dosyanın tamamı indirilip bellekten çalınır */
  if (left() && !ytCooling() && await ytBlobPlay(pos, deadline)) {
    if (await ytStartAndVerify()) { ytNoteSuccess(); return true; }
    if (ytSes.url) ytBadUrls.add(ytSes.url);
    ytNoteFailure();
    try { ytAudio.pause(); } catch (e) {}
  }
  /* CORS'lu hiçbir akış çalmadı: canlı spektrumdan vazgeç ve SESİ KURTAR.
     Analizöre henüz bağlanılmadığı için eleman serbestçe CORS'suz moda
     dönebilir; aday listesi bir kez daha (doğrudan uçlar dahil) denenir. */
  if (!vizYtAnalyser && ytAudio.getAttribute('crossorigin') === 'anonymous') {
    vizCorsGiveUp = true;
    try { ytAudio.removeAttribute('crossorigin'); } catch (e) {}
    ytSes.cands = []; ytSes.ci = 0; ytSes.refillTried = false;
    ytBadUrls.clear();                       // yeni modda eskiler yeniden denenir
    return ytEnsurePlaying(pos, deadline);
  }
  return false;
}

/* Gömme tamamen kaldırıldı → "iframe'e dön" yolu yok.
   Tüm sağlayıcılar düşerse parça sessizce kaybolmaz: kullanıcı bilgilendirilir,
   sıra devam eder ve arka planda artan aralıklarla yeniden denenir. */
let ytNoSrcAt = 0;
/* Akıllı atlama sayacı: aynı parça art arda kaç kez kaynaksız kaldı.
   Çevrimiçiyken 4. denemede parça işaretlenir ve sıradakine geçilir —
   tek bir bozuk video tüm sırayı kilitlemez. Çevrimdışıyken atlanmaz:
   bağlantı gelince aynı parça kaldığı yerden yeniden denenir. */
const ytNoSrcTries = new Map();          // track.key → art arda başarısız deneme
const YT_SKIP_AFTER = 4;
function ytNoSource(track, pos) {
  const now = Date.now();
  setPlaying(false);
  bgIntent = false;
  if (track) {
    const tries = (ytNoSrcTries.get(track.key) || 0) + 1;
    ytNoSrcTries.set(track.key, tries);
    if (tries >= YT_SKIP_AFTER && navigator.onLine !== false && state.queue.length > 1) {
      markBlocked(track);
      if (nextPlayableIndex(state.index) >= 0) {
        toast(`“${track.title}” oynatılamadı — sıradaki parçaya geçildi`, 'err');
      }
      handlePlaybackFailure(track);
      return;
    }
  }
  if (now - ytNoSrcAt > 12000) {
    ytNoSrcAt = now;
    const retry = () => {
      if (!track) return;
      /* olumsuz önbellek + ölü URL işaretleri temizlenir: aynı şarkı hemen
         yeniden denenebilsin, yoksa "tekrar dene" 10 sn boşa beklerdi */
      ytAudMiss.delete(track.videoId || '');
      ytNoSrcTries.delete(track.key);
      ytBadUrls.clear();
      ytSes.refillTried = false;
      ytHoFail = '';
      ytHoReset();
      maybeHandoff(track, true).catch(() => {});
    };
    toastAction(navigator.onLine === false
        ? 'Çevrimdışısın — internet gelince kaldığı yerden sürer'
        : 'Ses kaynağı bulunamadı — sağlayıcılar yanıt vermedi',
      navigator.onLine === false ? 'Tamam' : 'Tekrar dene',
      navigator.onLine === false ? () => {} : retry);
  }
  if (track) scheduleHandoff(track);        // artan aralıklarla tekrar dene
  if (pos !== undefined) ytSes.lastPos = pos;   // dönerse kaldığı yerden
}
/* Eski ad (uyumluluk): gömme yerine kaynak yeniden deneme */
function ytFallbackIframe(track, pos) { ytNoSource(track, pos); }

/* Çalar dururken ses kaynağı düştü: kaldığı konumdan diğer katmana geç */
let ytRecTries = 0, ytRecTimer = 0;
async function ytRecover() {
  if (!ytSes.active || ytSes.rec) return;
  const t = current();
  if (!t || !ytSesOn(t)) return;
  ytSes.rec = true;
  const pos = ytSes.lastPos || 0;
  const age = Date.now() - (ytSes.startedAt || Date.now());
  if (age > 30000) ytRecTries = 0;                  // uzun süredir stabil → sayaç temiz
  ytRecTries++;
  /* kısa sürede öldüyse bu URL bir daha denenmesin (0.01↔0.00 döngüsü budur) */
  if (age < 3000 && ytSes.url) ytBadUrls.add(ytSes.url);
  ytSes.refillTried = false;                        // bu denemede bir taze çözümleme hakkı
  /* Gömme oynatıcı yok: kurtarma da başlatma kadar sabırlı olmalı. Eski
     4 sn bütçesi yavaş proxy adaylarını (ilk bayt ~2,5–4 sn) hep kesiyordu. */
  const maxTries = document.hidden ? 8 : 3;
  let ok = false;
  if (ytRecTries <= maxTries) {
    const budget = document.hidden ? 25000 : 8000;
    try { ok = await ytEnsurePlaying(pos, Date.now() + budget); } catch (e) { ok = false; }
    if (ok) ytSes.startedAt = Date.now();
  }
  ytSes.rec = false;
  if (ok) {
    setPlaying(true);
    toast('Ses kaynağı yenilendi — oynatma sürüyor');
    return;
  }
  if (document.hidden && ytRecTries < 8) {
    if (!ytRecTimer) ytRecTimer = setTimeout(() => { ytRecTimer = 0; ytRecover(); }, 5000);
    return;
  }
  ytRecTries = 0;
  ytSesStop();
  /* gömme yok: kaynak yeniden çözülecek (artan aralıkla) */
  scheduleHandoff(t);
  setPlaying(false);
  toast('Ses akışı kesildi — sağlayıcılar yeniden denenecek', 'err');
}

async function ytSesStart(track, res, pos) {
  /* starting kilidi: çözümleme beklerken ikinci bir çağrı (play + zamanlanmış
     yeniden deneme) aynı oturumu iki kez başlatıp "yükleniyor" bayrağını
     asılı bırakıyordu. */
  if (!track || ytSes.active || ytSes.starting) return false;
  ytSes.starting = true;
  try {
    return await ytSesStartInner(track, res, pos);
  } finally {
    ytSes.starting = false;
    setYtLoading(false);          // bayrak hiçbir yolda asılı kalmaz
  }
}

async function ytSesStartInner(track, res, pos) {
  /* Ön hazırlanmış doğrudan URL varsa aday listesinin BAŞINA o girer */
  if (!res) res = ytPreResFor(track);
  const gen = mediaGen;
  /* ÇÖZÜMLEME ÖNCE: liste yalnızca gerçekten çalınabilir URL'lerden oluşsun.
     Eski akış önce 10 ölü adayı tek tek deniyor, her biri 1–3 sn yiyor ve
     3. hatadan sonra 15 sn "soğuma" kilidi devreye giriyordu → şarkı hiç
     başlamıyor, ekran 0:00'da donuyordu. Çözümleme ~0,7 sn sürer. */
  if (!res && track.videoId) {
    setYtLoading(true);
    const cached = ytAudCache.get(track.videoId);
    res = (cached && cached.exp > Date.now() && cached.url) ? cached
      : await resolveYTAudio(track.videoId, { ms: 6500 }).catch(() => null);
    if (gen !== mediaGen || !current() || current().key !== track.key) { setYtLoading(false); return false; }
  }
  const cands = ytStreamCandidates(track.videoId, res);
  if (!cands.length) { setYtLoading(false); return false; }
  ytSes.active = true; ytSes.key = track.key; ytSes.vid = track.videoId || '';
  ytSes.ext = (res && res.ext) || 'm4a';
  ytSes.cands = cands; ytSes.ci = 0; ytSes.lastPos = pos || 0;
  ytSes.url = ''; ytSes.blob = ''; ytSes.rec = false; ytSes.trying = true;
  ytSes.refillTried = false; ytSes.startedAt = 0;
  /* Yeni devir = temiz sayfa: ölen uçlar bu denemede tekrar sınamaya açılır
     (döngü koruması yalnızca OTURUM İÇİNDE geçerli, sonsuz değil) */
  ytBadUrls.clear();
  /* iframe başlangıçta DURAKLATILMAZ: adaylar denenirken şarkı iframe'den
     sürer; ses gerçekten başlarken duraklatılır (ytStartAndVerify içinde).
     Kaynak kararsız çıkarsa kaldığı yerden aynen devam eder. */
  try { audio.pause(); } catch (e) {}              // çift sese izin yok
  ytAudio.volume = state.muted ? 0 : state.volume / 100;
  /* Web Audio'a bağlanılmaz (sessizlik riski) — bkz. #yt-audio */
  /* Görünürken 7 sn tavan: doğrudan uç (~0,3–1 sn) + proxy (~1,5–2,5 sn) rahat
     sığar; bozuk/ölü video ise 12 sn boş beklemek yerine 7 sn'de NET hata verir.
     Gizliyken (arka plan kurtarma) daha sabırlı davranılır. */
  const budget = document.hidden ? 30000 : 7000;
  const ok = await ytEnsurePlaying(pos || 0, Date.now() + budget);   // kararlılık sınaması dahil
  ytSes.trying = false;
  setYtLoading(false);
  if (gen !== mediaGen) return false;                // bu sırada başka parçaya geçildi
  if (!ok) { ytSesStop(); ytNoSource(track, pos || 0); return false; }
  /* kararlı: oturum aktif — ısıtma öğesi artık gereksiz (bant genişliği) */
  ytSes.startedAt = Date.now();
  ytIframeStopped = true;
  ytPreDrop();
  setPlaying(true);
  bgIntent = true;
  const t = current();
  if (t) { updateMediaSession(t); updatePositionState(); }   // kilit ekranı anında dolu
  if (!ytBgToasted) { ytBgToasted = true; toast('Arka plan oynatma hazır ✓'); }
  return true;
}

/* Devir başarısızsa artan aralıklarla tekrar dene (niyet sürdüğü sürece) */
function scheduleHandoff(track) {
  if (ytHoTimer || ytHoN > 20) return;
  const base = Math.min(20000, 1200 * Math.pow(1.5, Math.min(ytHoN, 6)));
  /* soğuma sürüyorsa deneme SOĞUMA BİTİMİNE ertelenir (sunucuya yüklenme) */
  const delay = Math.max(base, Math.min(60000, ytCoolLeft() + 700));
  ytHoN++;
  ytHoTimer = setTimeout(() => {
    ytHoTimer = 0;
    if (ytCooling()) { scheduleHandoff(track); return; }
    const c = current();
    if (!c || c.key !== track.key || ytSes.active) return;
    if (!state.playing && !ytAutoWanted) return;    // kullanıcı duraklattı → deneme
    maybeHandoff(track, true).catch(() => {});
  }, delay);
}

/* Çalıyorsa (ya da başlatma isteği varsa) ses akışına devret */
async function maybeHandoff(track, force) {
  if (!track || track.source !== 'youtube' || !track.videoId || ytSes.active || !iAmMaster()) return false;
  if (fromBlob(track)) return false;                 // indirilmiş: ağ akışına gerek yok
  if (!force && (ytHandoffFor === track.key || ytHoFail === track.key)) return false;
  if (!state.playing && !ytAutoWanted) return false;
  const cur = current();
  if (!cur || cur.key !== track.key || ytSes.active) return false;
  /* API çözümlemesi BEKLENMEZ ama ön hazırlama zaten URL'yi çözdüyse o kullanılır
     (tıklamada doğrudan, yönlendirmesiz akış). Yoksa doğrudan uçlar sırayla denenir. */
  const ok = await ytSesStart(track, ytPreResFor(track), getPosition());
  if (ok) { ytHandoffFor = track.key; ytHoFail = ''; ytHoReset(); ytNoSrcTries.delete(track.key); }
  else { ytHoFail = track.key; scheduleHandoff(track); }
  return ok;
}

