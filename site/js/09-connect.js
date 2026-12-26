/* FadeWave — 09-connect.js
   FadeWave Connect, PIN/QR, çoklu cihaz, paylaşım
   app.js'ten bölündü; dosya sırası index.html'deki script sırasıdır (paylaşılan global kapsam). */

/* ------------------- 12. FadeWave Connect (gerçek cihaz bağlantısı) ------- */
/* PeerJS / WebRTC: ana cihaz PIN üretir (peer id = fadewave-<PIN>),
   ikinci cihaz o id'ye bağlanır; komutlar data channel üzerinden gider. */
const PEER_PREFIX = 'fadewave-';
let peer = null;            // PeerJS nesnesi
let conn = null;            // açık DataConnection
let connRole = null;        // 'host' | 'guest'
let connectMode = 'host';   // modalın gösterdiği mod
let hostPin = '';           // aktif PIN
let hostStateTimer = 0;     // ana cihaz → kumanda durum yayını
let guestOpen = { videoId: '', title: '', artist: '' };   // 2. cihazda açık olacak YouTube parçası
let lastHostState = null;                                 // son gelen durum paketi

function makePin() { return String(Math.floor(100000 + Math.random() * 900000)); }

/* --- İsteğe bağlı ağır kütüphaneler --------------------------------------
   PeerJS (~93 KB) ve QR üretici (~57 KB) yalnız Connect/PIN ekranında
   gerekli. Önceden açılışta senkron <script> olarak iniyor ve derleniyordu;
   artık ilk ihtiyaçta bir kez yüklenir (aynı URL için söz önbelleğe alınır).
   Service worker bu adresleri kurulumda zaten sakladığı için çevrimdışı da
   çalışır. */
const PEERJS_URL = 'https://unpkg.com/peerjs@1.5.4/dist/peerjs.min.js';
const PEERJS_SRI = 'sha384-nlUQ8ZqCbvStErob+biJNzSgltf6urV3VGqhfIfzhmg9RXmpeRm76ELw0pYnKlTR';
const QRCODE_URL = 'https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.js';
const QRCODE_SRI = 'sha384-8FWZA6BGMXhsfO+BLtrJK0We6gg5o1JyO8xQm6peWDEUs17ACA5ziE/NIAkl9z2k';
const lazyScriptJobs = new Map();
function loadScript(url, integrity) {
  const hit = lazyScriptJobs.get(url);
  if (hit) return hit;
  const job = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = url;
    s.async = true;
    if (integrity) { s.integrity = integrity; s.crossOrigin = 'anonymous'; }
    s.onload = () => resolve(true);
    s.onerror = () => { lazyScriptJobs.delete(url); reject(new Error('script yüklenemedi')); };
    document.head.appendChild(s);
  });
  lazyScriptJobs.set(url, job);
  return job;
}

function renderPin(pin) {
  $('#pin-value').textContent = pin;
  /* QR kütüphanesi henüz yüklenmediyse arka planda getir, gelince çiz */
  if (!window.qrcode) {
    $('#qr-code').innerHTML = '';
    loadScript(QRCODE_URL, QRCODE_SRI).then(() => {
      if ($('#pin-value') && $('#pin-value').textContent === pin) renderPin(pin);
    }).catch(() => {});
    return;
  }
  try {
    if (window.qrcode) {
      const qr = qrcode(0, 'M');
      /* QR: ikinci cihaz bu sayfayı kumanda modunda açar, PIN otomatik dolar.
         margin = 4 modül sessiz alan (okutmayı güvenilir kılar). */
      qr.addData(location.origin + location.pathname + '#join=' + pin);
      qr.make();
      $('#qr-code').innerHTML = qr.createSvgTag({ cellSize: 4, margin: 16, scalable: true });
    } else $('#qr-code').innerHTML = '';
  } catch (e) { $('#qr-code').innerHTML = ''; }
}

function pairStatus(text, kind) {
  const st = $('#pair-status');
  if (!st) return;
  st.classList.toggle('ok', kind === 'ok');
  const cls = kind === 'ok' ? 'dot ok' : kind === 'err' ? 'dot err' : 'dot';
  st.innerHTML = `<span class="${cls}"></span> ${text}`;
}

function showConnectMode(mode) {
  connectMode = mode;
  $('#host-block').hidden = mode !== 'host';
  $('#guest-block').hidden = mode !== 'guest';
  $('#mode-switch-label').textContent = mode === 'host'
    ? 'Bu cihazı 2. cihaz yap (PIN ile bağlan)'
    : 'Bu cihazı ana cihaz yap (PIN üret)';
}

function setConnectedUI(on) {
  state.paired = on;
}

function stopHostStateLoop() { if (hostStateTimer) { clearInterval(hostStateTimer); hostStateTimer = 0; } }
function startHostStateLoop() {
  stopHostStateLoop();
  hostStateTimer = setInterval(pushHostState, 1000);
}

function stopPeer() {
  stopHostStateLoop();
  stopHeartbeat();
  stopLinkWatch();
  clearTimeout(reTimer); reTimer = 0;
  clearTimeout(slowTimer); slowTimer = 0;
  clearTimeout(attemptTimer); attemptTimer = 0;
  reTry = 0; linkBusy = false; linkResume = false;
  if (typeof roomReset === 'function') roomReset();
  clearRemoteLists();                       // oturum bitti: uzak listeler silinir
  if (conn) { try { conn.close(); } catch (e) {} }
  conn = null;
  if (peer) { try { peer.destroy(); } catch (e) {} }
  peer = null;
  linkState = '';
}

/* ================= Bağlantı dayanıklılığı (arka plan / kilit ekranı) ======
   Android ekranı kapanınca Chrome sekme zamanlayıcılarını kısar ve WebRTC
   kanalı düşer. Bu GEÇİCİ bir durumdur. Eski kod `close` olayını kalıcı hata
   sayıyordu: peer yok ediliyor, kumanda kendi sırasına dönüyor ve kullanıcıdan
   yeniden PIN/QR isteniyordu ("Network Error" hissi).
   Yeni davranış:
     · `close`/`error` → oturum (rol + PIN) KORUNUR, ekran son karede kalır,
       rol değişmez, hata kutusu gösterilmez.
     · Arka planda hiçbir zamanlayıcı çalışmaz; öne gelince (visibilitychange /
       pageshow / online) bağlantı yoklanır.
     · Kanal hâlâ açıksa mevcut oturum kullanılır; düşmüşse SESSİZCE, aynı PIN'e
       exponential backoff ile bağlanılır (tek uçuşta tek deneme).
     · Heartbeat: ana cihaz 3 sn'de bir {t:'hb'} yollar, kumanda {t:'hbr'} ile
       yanıtlar. 12 sn sessizlik "zayıf", 20 sn "kanalı kurtar" demektir.
       Zaman aşımı tek başına bağlantıyı kapatma gerekçesi DEĞİLDİR. */
const SESSION_KEY = 'fw.session';
const RE_DELAYS = [0, 1500, 3000, 6000, 10000, 15000, 20000, 25000];
const LINK_WEAK = 12000;      // bu süre veri gelmezse "Bağlantı zayıf"
const LINK_DEAD = 30000;      // bu süre sonra kanal SAĞLIĞI kontrol edilir
const SESSION_TTL = 12 * 3600 * 1000;   // 12 saat sonra sessiz yeniden bağlanma denenmez
let linkState = '';           // '' | 'ok' | 'weak' | 'reconnecting' | 'lost' | 'wait'
let lastRxAt = 0;             // son gelen veri (iki yön)
let hbTimer = 0, hbN = 0, watchTimer = 0;
let reTimer = 0, slowTimer = 0, attemptTimer = 0;
let reTry = 0, linkBusy = false, linkResume = false;
let linkHintAt = 0;

function linkLive() { return !!(conn && conn.open); }
/* Kanal AÇIK görünse de kilit/uyku sonrası ölü olabilir: son veri alışverişine
   bakmadan "canlı" saymak, ekran açılınca sessiz bir bağlantıda takılı
   kalmaya yol açıyordu ("kilit açılınca bağlantı gelmiyor"). */
function linkFresh(ms) {
  if (!linkLive()) return false;
  return (Date.now() - (lastRxAt || 0)) < (ms || LINK_DEAD);
}
/* Oturum ROL BAŞINA saklanır: aynı tarayıcıda host sekmesi + kumanda sekmesi
   birlikte açıldığında birbirinin oturumunu ezmesin. */
function sessionKey(role) { return SESSION_KEY + '.' + (role === 'host' ? 'host' : 'guest'); }
function saveSession(role, pin) {
  try {
    store.set(sessionKey(role), { role: role, pin: String(pin || ''), at: Date.now() });
    sessionStorage.setItem('fw.tabRole', role);          // bu sekmenin rolü (yenilemede kalır)
  } catch (e) {}
}
function readSession(role) {
  if (!role) return null;
  try { return store.get(sessionKey(role), null) || null; } catch (e) { return null; }
}
function clearSession(role) {
  try {
    if (role) { store.set(sessionKey(role), null); sessionStorage.removeItem('fw.tabRole'); }
    else { store.set(sessionKey('host'), null); store.set(sessionKey('guest'), null); }
  } catch (e) {}
}
function sessionPin(role) {
  const s = readSession(role || 'guest');
  return s && s.pin ? String(s.pin) : '';
}
/* Bu sekmenin yenilenmeden önceki rolü; yoksa en taze oturum */
function resumeRole() {
  let role = null;
  try { role = sessionStorage.getItem('fw.tabRole'); } catch (e) {}
  if (role === 'host' || role === 'guest') return role;
  const h = readSession('host'), g = readSession('guest');
  if (h && g) return (h.at || 0) >= (g.at || 0) ? 'host' : 'guest';
  return h ? 'host' : (g ? 'guest' : null);
}

function setLink(st) {
  linkState = st;
  if (st !== 'reconnecting') linkHintAt = 0;
  const pill = $('#btn-dev');
  if (pill) {
    pill.dataset.link = st;
    pill.classList.toggle('is-busy', st === 'reconnecting');
    pill.classList.toggle('is-weak', st === 'weak' || st === 'lost');
  }
  renderDevices();
}
/* Bağlantı yokken basılan komut: sessizce yutmak yerine tek seferlik ipucu */
function hintReconnect() {
  const now = Date.now();
  if (now - linkHintAt < 6000) return;
  linkHintAt = now;
  toast(linkState === 'lost' ? 'Ana cihaza erişilemiyor — yeniden deneniyor' : 'Bağlantı yeniden kuruluyor…', 'err');
}

function startHeartbeat() {
  stopHeartbeat();
  lastRxAt = Date.now();
  hbTimer = setInterval(() => {
    if (!linkLive()) return;
    try { conn.send({ t: 'hb', n: ++hbN }); } catch (e) {}
  }, 3000);
}
function stopHeartbeat() { if (hbTimer) { clearInterval(hbTimer); hbTimer = 0; } }

/* Bekçi YALNIZ görünürken karar verir: arka planda zamanlayıcılar kısıtlanır,
   oradaki sessizlik gerçek kopma anlamına gelmez. */
function startLinkWatch() {
  stopLinkWatch();
  watchTimer = setInterval(() => {
    if (document.hidden || !connRole) return;
    if (!linkLive()) {
      if (connRole === 'guest' && hostPin) scheduleGuestRetry();
      return;
    }
    const gap = Date.now() - lastRxAt;
    if (gap > LINK_DEAD) {
      /* Sessizlik TEK BAŞINA kopma kanıtı değil: ana cihazın sekmesi arka
         planda kalmışsa JS zamanlayıcıları dakikaya düşer, ses akmaya devam
         eder. Taşıma katmanı sağlamsa kanalı kapatmayız — yalnız "zayıf"
         gösteririz. Sinyal gerçekten düşmüşse (disconnected/failed) kurtarırız. */
      /* Kanal "sağlıklı" görünse bile ÇOK uzun sessizlik gerçek kopmadır
         (kilit sonrası donmuş WebRTC). 30 sn'de uyar, 60 sn'de kurtar. */
      if (gap > LINK_DEAD * 2) { recoverLink(); return; }
      if (channelHealthy()) {
        if (linkState !== 'weak') setLink('weak');
        try { conn.send({ t: 'hb-ask' }); } catch (e) {}
      } else recoverLink();
      return;
    }
    if (gap > LINK_WEAK) { if (linkState !== 'weak') setLink('weak'); }
    else if (linkState === 'weak') setLink('ok');
  }, 4000);
}
function stopLinkWatch() { if (watchTimer) { clearInterval(watchTimer); watchTimer = 0; } }

/* WebRTC taşıması hâlâ ayakta mı? (PeerJS: conn.peerConnection) */
function channelHealthy() {
  try {
    const pc = conn && conn.peerConnection;
    const st = pc && (pc.connectionState || pc.iceConnectionState);
    return !st || st === 'connected' || st === 'completed' || st === 'new' || st === 'connecting';
  } catch (e) { return true; }
}

/* Kanal ölü: bayat kanalı kapat, temiz kur */
function recoverLink() {
  if (!linkLive()) {
    if (connRole === 'guest') rebuildGuestLink();     // ölü kanal: sıfırdan kur
    return;
  }
  try { conn.close(); } catch (e) {}
  conn = null;
  stopHostStateLoop();
  if (connRole === 'guest') { setConnectedUI(true); rebuildGuestLink(); }
  else setLink('wait');
}

/* Son deneme de tükendi: artık gerçekten erişilemiyor. Ekran kendi hâline
   döner ama oturum silinmez — 30 sn'de bir sessiz tekrar denenir. */
function hardLinkLost() {
  setLink('lost');
  clearRemoteLists();
  if (connRole === 'guest') {
    setConnectedUI(false);
    state.playing = false;
    resetGuestLyrics();
    restoreLocalBar();
  }
  pairStatus('Ana cihaz erişilemiyor — ekranı açınca tekrar denenecek', 'err');
}

function scheduleGuestRetry() {
  if (connRole !== 'guest' || !hostPin) return;
  if (linkLive() || reTimer || linkBusy) return;
  clearTimeout(slowTimer); slowTimer = 0;
  if (reTry >= RE_DELAYS.length) {
    hardLinkLost();
    slowTimer = setTimeout(() => {
      slowTimer = 0;
      if (connRole !== 'guest' || linkLive()) return;
      reTry = Math.max(0, RE_DELAYS.length - 3);   // yavaş tempoda yeniden dene
      scheduleGuestRetry();
    }, 30000);
    return;
  }
  const d = RE_DELAYS[reTry++];
  setLink('reconnecting');
  reTimer = setTimeout(() => { reTimer = 0; attemptGuestConnect(); }, d);
}

/* Aynı anda tek bağlantı denemesi: her deneme 8 sn içinde açılmazsa kapatılır */
function attemptGuestConnect() {
  if (connRole !== 'guest' || !hostPin || linkLive() || linkBusy) return;
  linkBusy = true;
  linkResume = true;
  let p = peer;
  if (!p || p.destroyed) {
    p = newGuestPeer(hostPin);      // peer de ölmüş: aynı PIN ile yenisi (kullanıcıya sorulmaz)
    peer = p;
  }
  const go = () => {
    if (connRole !== 'guest') { linkBusy = false; return; }
    if (linkLive()) { linkBusy = false; return; }
    if (conn) { try { conn.close(); } catch (e) {} conn = null; }
    try {
      conn = p.connect(PEER_PREFIX + hostPin, { reliable: true, metadata: { app: 'fadewave', role: 'kumanda' } });
      setupConn();
    } catch (e) { linkBusy = false; scheduleGuestRetry(); return; }
    clearTimeout(attemptTimer);
    attemptTimer = setTimeout(() => {
      attemptTimer = 0;
      if (linkLive()) return;
      if (conn) { try { conn.close(); } catch (e) {} conn = null; }
      linkBusy = false;
      scheduleGuestRetry();
    }, 8000);
  };
  if (p.open) { go(); return; }
  try { p.reconnect(); } catch (e) {}
  let n = 0;
  const wait = () => {
    if (connRole !== 'guest') { linkBusy = false; return; }
    if (p.open) { go(); return; }
    if (p.destroyed || ++n > 16) { linkBusy = false; scheduleGuestRetry(); return; }
    setTimeout(wait, 500);
  };
  setTimeout(wait, 400);
}

/* Kumanda peer'ı: hata yolları yeniden bağlanmaya bağlanır */
function newGuestPeer(pin) {
  const p = new Peer({ debug: 0 });
  p.on('open', () => {
    if (peer !== p || connRole !== 'guest' || linkLive()) return;
    conn = p.connect(PEER_PREFIX + pin, { reliable: true, metadata: { app: 'fadewave', role: 'kumanda' } });
    setupConn();
  });
  p.on('error', e => {
    if (peer !== p) return;
    const type = e && (e.type || (e.message && String(e.message)));
    if (reTry > 0 || linkState === 'reconnecting') {   // oturum zaten yeniden kuruluyor
      linkBusy = false;
      scheduleGuestRetry();
      return;
    }
    if (type === 'peer-unavailable') pairStatus('Bu PIN ile ana cihaz bulunamadı — PIN kontrol et', 'err');
    else pairStatus('Bağlantı hatası: ' + (type || 'bilinmiyor'), 'err');
  });
  p.on('disconnected', () => {
    if (peer !== p || p.destroyed) return;
    if (!linkLive() && connRole === 'guest') { linkBusy = false; scheduleGuestRetry(); return; }
    try { p.reconnect(); } catch (e) {}
  });
  return p;
}

/* Kumanda bağlantısını SIFIRDAN kur: peer + kanal atılır, aynı PIN ile
   sessizce yeniden bağlanılır (kullanıcıya soru/hata gösterilmez). */
function rebuildGuestLink() {
  if (connRole !== 'guest' || !hostPin) return;
  clearTimeout(reTimer); reTimer = 0;
  clearTimeout(slowTimer); slowTimer = 0;
  clearTimeout(attemptTimer); attemptTimer = 0;
  stopHeartbeat();
  if (conn) { try { conn.close(); } catch (e) {} conn = null; }
  if (peer) { try { peer.destroy(); } catch (e) {} peer = null; }
  reTry = 0; linkBusy = false; linkResume = true;
  setLink('reconnecting');
  pairStatus('Bağlantı yeniden kuruluyor…', 'wait');
  connectAsGuest(hostPin, true);
}

/* Öne gelme / ağ dönüşü: TAZE oturumu kullan, değilse sıfırdan kur.
   Telefon kilidi açıldığında WebRTC kanalı çoğu zaman "open" görünür ama
   ölüdür; bu yüzden yalnız conn.open'a bakmak yetmez. */
function resumeLink() {
  if (!connRole) { if (typeof maybeResumeSession === 'function') maybeResumeSession(); return; }
  if (!navigator.onLine) { setLink('weak'); return; }
  if (connRole === 'guest') {
    if (!hostPin) hostPin = sessionPin('guest');
    if (!hostPin) return;
    if (linkFresh()) {
      lastRxAt = Date.now();                        // dönüşte "zayıf" sayılmasın
      try { conn.send({ t: 'hb-ask' }); } catch (e) {}
      if (linkState === 'weak' || linkState === 'lost') setLink('ok');
      return;
    }
    rebuildGuestLink();
    return;
  }
  /* ana cihaz: dinleyici yoksa/öldüyse aynı PIN ile yeniden aç */
  if (!peer || peer.destroyed) { startHost(hostPin || sessionPin('host')); return; }
  if (peer.disconnected) { try { peer.reconnect(); } catch (e) {} }
  if (conn && !conn.open) { conn = null; }
  if (conn && linkFresh()) {
    lastRxAt = Date.now();
    try { conn.send({ t: 'hb-ask' }); } catch (e) {}
    if (linkState === 'weak') setLink('ok');
  } else if (conn && !linkFresh(LINK_DEAD * 2)) {
    /* çok uzun sessizlik: bayat kanalı kapat, yeni kumanda beklenir */
    try { conn.close(); } catch (e) {}
    conn = null;
    setLink('wait');
    pairStatus('Kumanda bekleniyor · oturum korunuyor', 'wait');
  }
}

function onLinkUp() {
  lastRxAt = Date.now();
  clearTimeout(reTimer); reTimer = 0;
  clearTimeout(slowTimer); slowTimer = 0;
  clearTimeout(attemptTimer); attemptTimer = 0;
  const back = linkState === 'reconnecting' || linkState === 'weak' || linkState === 'lost';
  linkBusy = false; reTry = 0;
  setLink('ok');
  if (connRole === 'guest' && hostPin) saveSession('guest', hostPin);
  if (back && !document.hidden) toast('Bağlantı yeniden kuruldu');
}

/* Soğuk açılış: Android sayfayı tamamen attıysa oturum diskten geri gelir.
   PIN/QR yeniden istenmez (12 saat içinde). */
function maybeResumeSession() {
  if (connRole) return;
  const role = resumeRole();
  if (!role) return;
  const s = readSession(role);
  if (!s || !/^\d{6}$/.test(String(s.pin || ''))) return;
  if (s.at && Date.now() - s.at > SESSION_TTL) { clearSession(role); return; }
  /* Ana cihaz yenilendiyse AYNI PIN ile dinlemeye döner: kumanda sessizce
     aynı odaya bağlanır. Kumanda yenilendiyse otomatik bağlanır. */
  if (role === 'host') { hostPin = String(s.pin); renderPin(hostPin); showConnectMode('host'); startHost(s.pin); }
  else connectAsGuest(s.pin, true);
}

/* Yaşam döngüsü: arka plana geçerken HİÇBİR ŞEY kapatılmaz */
let resumeAt = 0;
function resumeSoon() {
  /* Ekran kilidi açılışında visibilitychange + focus + pageshow üst üste
     gelebilir: 1,5 sn içinde tekrar çalıştırma. */
  const now = Date.now();
  if (now - resumeAt < 1500) return;
  resumeAt = now;
  resumeLink();
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') resumeSoon();
});
/* Page Lifecycle: Android'de kilit açılınca sayfa 'resume' ile geri gelir */
document.addEventListener('resume', resumeSoon);
document.addEventListener('freeze', () => { /* oturum korunur; dönüşte resume */ });
window.addEventListener('focus', () => { if (!document.hidden) resumeSoon(); });
window.addEventListener('pageshow', e => { if (e.persisted) resumeSoon(); });
window.addEventListener('pagehide', () => { /* bilinçli olarak bağlantı kapatılmaz */ });
window.addEventListener('online', () => { if (connRole) resumeLink(); });
window.addEventListener('offline', () => {
  if (!connRole) return;
  setLink('weak');
  pairStatus('Ağ bağlantısı yok · oturum korunuyor', 'wait');
});

/* --- Ana cihaz: PIN ile dinlemeye başlar --- */
async function startHost(keepPin) {
  if (!navigator.onLine) { pairStatus('İnternet yok — Connect eşleşmesi için bağlantı gerekli', 'err'); return; }
  stopPeer();
  connRole = 'host';
  /* Sayfa yenilendiğinde eski PIN korunur: kumanda yeniden PIN girmeden
     aynı odaya dönebilir. Yeni PIN istenirse argümansız çağrılır. */
  hostPin = /^\d{6}$/.test(String(keepPin || '')) ? String(keepPin) : makePin();
  renderPin(hostPin);
  setConnectedUI(false);
  pairStatus('Gerçek Cihaz Bağlantısı Bekleniyor...', 'wait');
  if (typeof Peer === 'undefined') {
    pairStatus('Bağlantı hazırlanıyor…', 'wait');
    try { await loadScript(PEERJS_URL, PEERJS_SRI); } catch (e) {}
    if (hostPin !== $('#pin-value').textContent) return;   // bu arada yeni PIN üretildi
  }
  if (typeof Peer === 'undefined') { pairStatus('PeerJS yüklenemedi — internet bağlantısını kontrol et', 'err'); return; }

  peer = new Peer(PEER_PREFIX + hostPin, { debug: 0 });
  peer.on('open', id => {
    hostPin = id.slice(PEER_PREFIX.length) || hostPin;
    $('#pin-value').textContent = hostPin;
    saveSession('host', hostPin);   // oturum diskte: sayfa yenilense de kaybolmaz
  });
  peer.on('connection', c => {
    /* Yeniden bağlanan kumanda yeni bir DataConnection açar. Eski kanal
       "açık" görünüp yıllardır sessizse (Android dondurması) yenisini
       reddetmek bağlantıyı sonsuza dek kilitler — bayat kanalı kapatıp
       yenisine yer açıyoruz. Canlı kanal varsa yedek bağlantı reddedilir. */
    /* Canlı birincil kanal varken gelen cihaz ARTIK reddedilmez: odaya
       katılır (en fazla ROOM_MAX). Yalnız sınır aşılırsa kapatılır. */
    if (conn && conn.open && (Date.now() - lastRxAt) < 15000) {
      addRoomGuest(c);
      return;
    }
    if (conn) { try { conn.close(); } catch (e) {} }
    conn = c;
    setupConn();
  });
  peer.on('error', e => {
    if (e.type === 'unavailable-id') { startHost(); return; }            // PIN çakışması → yeni PIN
    pairStatus('Bağlantı hatası: ' + (e.type || (e.message && String(e.message)) || 'bilinmiyor'), 'err');
  });
  peer.on('disconnected', () => {
    if (!peer || peer.destroyed) return;
    try { peer.reconnect(); } catch (e) {}
  });
}

/* --- İkinci cihaz: PIN'e bağlanır ---
   resume = true → oturum zaten vardı (ekran açılması / sayfa yenilenmesi):
   kullanıcıya sorulmaz, hata kutusu basılmaz, roller korunur. */
async function connectAsGuest(rawPin, resume = false) {
  const pin = String(rawPin || '').replace(/\D/g, '').slice(0, 6);
  if (pin.length !== 6) { toast('6 haneli PIN gir', 'err'); return; }
  if (!navigator.onLine) { pairStatus('İnternet yok — Connect eşleşmesi için bağlantı gerekli', 'err'); return; }
  if (!resume) {
    stopPeer();
    connRole = 'guest';
    hostPin = pin;
    setConnectedUI(false);
    pairStatus('Ana cihaza bağlanılıyor…', 'wait');
  } else {
    connRole = 'guest';
    hostPin = pin;
    linkResume = true;
    if (!linkState) setLink('reconnecting');
  }
  if (typeof Peer === 'undefined') {
    try { await loadScript(PEERJS_URL, PEERJS_SRI); } catch (e) {}
    if (hostPin !== pin) return;                             // bu arada başka PIN denendi
  }
  if (typeof Peer === 'undefined') {
    if (!resume) pairStatus('PeerJS yüklenemedi — internet bağlantısını kontrol et', 'err');
    return;
  }
  peer = newGuestPeer(pin);
}

/* --- Ortak bağlantı yaşam döngüsü --- */
function setupConn() {
  if (!conn) return;
  conn.on('open', () => {
    setConnectedUI(true);
    state.master = 'host';                      // yeni oturum: varsayılan oynatıcı ana cihaz
    lastHostState = null; peerDevName = ''; peerMob = null;
    const resumed = linkResume;                 // aynı oturumun yeniden kurulması
    linkResume = false;
    onLinkUp();
    startHeartbeat();
    startLinkWatch();
    /* Liste senkronu rol farkı gözetmez ve dal kodundan ÖNCE kurulur:
       aşağıdaki oturum kurulumunda bir hata olsa bile listeler akmaya
       devam eder (listeler dalın sonuna bağlı olduğu için hiç gitmiyordu). */
    hookRemoteListSync();
    sendRemoteLists();
    requestRemoteLists();
    renderSideRemote();
    startRplsWatch();
    if (connRole === 'host') {
      pairStatus('Bağlı · Uzaktan kumanda aktif', 'ok');
      pushHostState();
      startHostStateLoop();
      /* Rol sabit: bağlantıyı kuran cihaz oynatıcıdır ve öyle kalır. Mod
         tercihi GÖNDERİLMEZ — "birlikte dinle" kumandanın kendi tercihidir;
         ana cihazın kayıtlı değeri kumandayı yanlışlıkla ses çalmaya itiyordu. */
      if (!resumed) toast('Çalma bu cihazda — diğer cihaz uzaktan kumanda eder');
    } else {
      pairStatus('Ana cihaza bağlandı · kontroller aktif', 'ok');
      /* Kendi sıram yalnız GERÇEK bir oturum başlangıcında saklanır; yeniden
         bağlanmada state.queue zaten ana cihazın aynasıdır — onu "kendi sıram"
         diye kaydetmek kopuşta yanlış listeyi geri getirirdi. */
      if (!resumed) localQueueBefore = { q: state.queue.slice(), i: state.index };
      clearTimeout(attemptTimer); attemptTimer = 0;
      linkBusy = false;
      /* Yeni oturum: paket sayacı/örnekleri baştan (ana cihaz yeniden yayına başladı) */
      lastSeq = 0; lastStateAt = 0;
      hostClock.key = ''; hostClock.ts = 0; hostClock.playing = false;
      hostClock.pos = 0; hostClock.dur = 0; hostClock.rate = 1;
      conn.send({ t: 'hello', pin: hostPin, dev: devName(), mob: devIsMobile() });
      startHostStateLoop();         // oynatıcı bu cihaza geçerse durum yayını hazır olsun
      /* Rol sabit: kumanda cihazı bağlanırken ASLA yerel çalmaya başlamaz.
         (Eski "birlikte dinle" tercihi diskte kalmış olsa bile varsayılan
         uzaktan kumandadır; kullanıcı isterse panelden açar.) */
      if (!remoteMode) setRemoteMode(true, false);
      guestStopLocal();             // ses YALNIZCA oynatıcı cihazdan çıkar
      loadYTScript();          // söz senkronu için oynatıcı hazır dursun
      startGuestLyricsTick();  // söz vurgusu 250 ms'de bir aksın
      if (lastHostState) guestSyncLyrics(lastHostState);
      if (!resumed) toast('Ana cihaza bağlandı — ses ve sözler senkron');
    }
    renderDevices();
    if (typeof roomRender === 'function') roomRender();
    icons();
    /* Liste senkronu oturum kurulurken zaten başlatıldı (yukarı bkz.);
       canlı güncellemeler savePlaylists kancasından akar. */
  });
  conn.on('data', d => {
    if (!d || typeof d !== 'object') return;
    lastRxAt = Date.now();                     // her paket canlılık kanıtıdır
    /* Heartbeat: ana cihaz yollar, kumanda yanıtlar. Durum paketi 1/sn
       akmaya devam ettiği için bu yalnızca "gerçekten kopuk mu" sorusunu
       cevaplar; tek başına bağlantı kapatma gerekçesi değildir. */
    if (d.t === 'hb') {
      if (connRole === 'guest') { try { conn.send({ t: 'hbr', n: d.n }); } catch (e) {} }
      return;
    }
    if (d.t === 'hbr') { if (linkState === 'weak') setLink('ok'); return; }
    if (d.t === 'hb-ask') {
      if (connRole === 'host' && iAmMaster()) pushHostState();
      else { try { conn.send({ t: 'hb', n: ++hbN }); } catch (e) {} }
      return;
    }
    if (d.t === 'state') { onHostState(d); return; }
    if (d.t === 'audio') { applyHostVolume(d); return; }   // ana cihazın anlık sesi
    if (d.t === 'xfer') { onPeerTransfer(d); return; }
    if (d.t === 'xfer-ask') { if (iAmMaster()) sendXfer(); return; }
    if (d.t === 'hello') {
      const name0 = peerDevName, mob0 = peerMob;
      if (d.dev) peerDevName = d.dev;
      if (d.mob != null) peerMob = !!d.mob;
      if (peerDevName !== name0 || mob0 !== peerMob) renderDevices();
      if (connRole === 'host') pushHostState();
      /* Karşı taraf artık hazır: listeleri hemen paylaş ve onunkileri iste.
         İlk anda yollanan paket, dinleyici kurulmadan kaybolabiliyordu. */
      scheduleRemoteLists(120);
      setTimeout(requestRemoteLists, 300);
      return;
    }
    /* Mod: yeni istemci {remote:bool}, eski istemci {on:bool} yollar */
    if (d.t === 'sync') { setRemoteMode(d.remote != null ? !!d.remote : !d.on, false); return; }
    if (d.t === 'mode') { setRemoteMode(!!d.remote, false); return; }
    if (d.t === 'pl-share') { onSharePlaylist(d); return; }         // karşı cihaza liste geldi
    if (d.t === 'rpls') { applyRemoteLists(d); return; }             // karşı cihazın listeleri (RAM)
    if (d.t === 'rpls-req') { sendRemoteLists(); return; }           // istek geldi: listeleri yolla
    if (d.t === 'rpls-ack') return;                                  // liste ulaştı onayı
    if (iAmMaster()) onGuestCommand(d);   // komutlar yalnızca oynatıcı cihazda çalışır
  });
  conn.on('close', onConnLost);
  conn.on('error', onConnLost);
}

/* Bağlantı düştü. Android'de ekran kapanınca bu olay NORMALDİR:
   oturum silinmez, peer yok edilmez, rol değişmez, ekran son karede kalır.
   Gerçek bir kopuş ancak tüm yeniden bağlanma denemeleri tükendiğinde
   (hardLinkLost) veya kullanıcı eşleşmeyi kaldırdığında (endSession) olur. */
function onConnLost() {
  const wasRemote = state.paired && !iAmMaster();   // uzaktan kumandadaysam kendi çubuğuma dönerim
  const wasMirror = !remoteMode && !!guestVid;      // eşzamanlı çalma vardı → kendi parçasına dön
  stopHeartbeat();
  conn = null;
  stopHostStateLoop();
  clearRemoteLists();                               // kopuş: uzak listeler anında silinir
  peerDevName = '';
  peerMob = null;
  state.master = 'host';                            // rol tanımı değişmez: ana cihaz ana cihazdır
  if (connRole === 'host') {
    setConnectedUI(false);
    setLink('wait');
    pairStatus('Kumanda bekleniyor · oturum korunuyor', 'wait');   // ana cihaz yeni misafir bekler
    if (wasRemote) { guestStopLocal(); state.playing = false; resetGuestLyrics(); restoreLocalBar(); }
    renderDevices();
    return;
  }
  if (connRole === 'guest') {
    /* Rol kilidi: yeniden bağlanma sırasında kumanda KUMANDA kalır
       (state.paired true → yerel oynatma yolu hiç açılmaz, çift ses olmaz). */
    setConnectedUI(true);
    guestStopLocal();          // aynalı yerel oynatma (varsa) durur
    if (!hostPin) hostPin = sessionPin('guest');
    setLink('reconnecting');
    pairStatus('Bağlantı aralıklı · yeniden bağlanılıyor…', 'wait');
    if (!document.hidden && hostPin) scheduleGuestRetry();   // arka planda bekle, dönüşte denenir
    else if (!hostPin) { setConnectedUI(false); hardLinkLost(); }
    renderDevices();
    return;
  }
  setConnectedUI(false);
  renderDevices();
}

/* Oturumu GERÇEKTEN bitirir (kullanıcı eşleşmeyi kaldırdı / mod değiştirdi). */
function endSession(reason) {
  clearSession(connRole || undefined);
  const wasGuest = connRole === 'guest';
  stopPeer();
  connRole = null;
  setConnectedUI(false);
  state.master = 'host';
  peerDevName = ''; peerMob = null;
  linkState = '';
  if (wasGuest) {
    guestStopLocal();
    state.playing = false;
    resetGuestLyrics();
    restoreLocalBar();
  }
  renderDevices();
  if (reason) pairStatus(reason, 'wait');
}

/* --- İkinci cihazdan gelen komutlar (ana cihazda çalışır) --- */
function onGuestCommand(d) {
  if (!d || typeof d !== 'object') return;
  switch (d.t) {
    case 'toggle': togglePlay(); break;
    case 'play': play(); break;
    case 'pause': pause(); break;
    case 'next': goNext(); break;
    case 'prev': goPrev(); break;
    /* Ses: yeni istemci 0–1 ('v01'), eski istemci 0–100 ('v') yollar */
    case 'vol': setVolume(d.v01 != null ? (+d.v01) * 100 : +d.v); break;
    case 'seek': seekTo(+d.v); break;          // mutlak saniye
    case 'mute': setMuted(d.on != null ? !!d.on : !state.muted); break;
    case 'shuffle': toggleShuffle(); break;
    case 'repeat': cycleRepeat(); break;
    case 'jump': {
      const i = +d.i;
      if (i >= 0 && i < state.queue.length) {
        state.index = i; saveQueue(); loadCurrent(true); renderPlaylist();
      }
      break;
    }
    /* Kumanda başka bir listeden parça seçti (kendi kuyruğunda olmayan).
       Oynatıcı parçayı KENDİ kuyruğunda arar; yoksa gönderilen listedeki
       yerini kuyruk yapıp çalar. Kumanda hiçbir zaman yerel oynatmaz. */
    case 'pick': {
      let i = state.queue.findIndex(t => t.key === d.key);
      if (i < 0 && Array.isArray(d.list) && d.list.length) {
        const list = d.list.filter(t => t && t.key).map(cleanTrack);
        const j = list.findIndex(t => t.key === d.key);
        if (j >= 0) { state.queue = list; i = j; }
      }
      if (i < 0 && d.track && d.track.key) {
        const t = cleanTrack(d.track);
        if (t.source === 'local') { toast('Bu yerel dosya ana cihazda yok', 'err'); break; }
        state.queue.push(t); i = state.queue.length - 1;
      }
      if (i >= 0) {
        state.index = i; saveQueue(); loadCurrent(true); renderPlaylist();
      }
      break;
    }
    case 'hello': break;
    default: return;
  }
  pushHostState();     // ses/sessiz değişimi kumandaya anında yansısın
}

/* --- Ana cihaz → kumanda durum paketi --- */
function buildHostState() {
  const t = current();
  return {
    t: 'state',
    master: state.master, dev: devName(), mob: devIsMobile(),
    playing: !!state.playing,
    title: t ? t.title : '', artist: t ? t.artist : '', thumb: (t && t.thumb) || '',
    source: (t && t.source) || '', videoId: (t && t.videoId) || '',
    cur: getPosition(), dur: getDuration(),
    /* Ses: yüzde (eski alan) + 0–1 (yeni alan) + sessiz bayrağı.
       MediaSession bu paketten bağımsızdır; yerel sürgüler yalnız UI'yı çizer. */
    volume: state.volume, volume01: +(state.volume / 100).toFixed(3), muted: !!state.muted,
    shuffle: state.shuffle, repeat: state.repeat,
    index: state.index,
    key: t ? t.key : '',               // çalan parçanın kimliği: saat bu değişince sıfırlanır
    seq: ++hostSeq,                    // artan sayaç: eski paket yenisini ezemez
    at: Date.now(),                    // gecikmiş/eski paketleri ayıklamak için (yedek ölçüt)
    queue: state.queue.map((q, i) => Object.assign(cleanTrack(q), { now: i === state.index }))
  };
}
function pushHostState() {
  if (!iAmMaster()) return;
  const st = buildHostState();
  if (conn && conn.open) { try { conn.send(st); } catch (e) {} }
  if (typeof roomBroadcast === 'function') roomBroadcast(st);   // odadaki ek cihazlar
}

/* --- Ana cihazdan gelen durum (kumanda cihazında görselleştirilir) --- */
function onHostState(d) {
  if (!d || d.t !== 'state') return;
  if (iAmMaster()) return;              // oynatıcı bensem (eski) paketi yoksay
  const name0 = peerDevName, mob0 = peerMob;
  if (d.dev) peerDevName = d.dev;
  if (d.mob != null) peerMob = !!d.mob;
  if (peerDevName !== name0 || mob0 !== peerMob) renderDevices();
  /* Eski/gecikmiş paket yenisini ezmesin. Birincil ölçüt artan sayaç: cihaz
     saatleri birbirinden farklı olabilir, sayaç öyle bir sorun taşımaz. */
  if (d.seq != null) {
    if (lastSeq && d.seq <= lastSeq) return;
    lastSeq = d.seq;
  } else if (d.at && lastStateAt && d.at < lastStateAt) return;   // eski istemci
  if (d.at) lastStateAt = d.at;
  lastHostState = d;
  d.recvAt = Date.now();                         // yerel saat buradan akar (gecikme hissi azalır)
  /* Karıştır/tekrar durumu kumandada da AYNALANIR: düğmelerin rengi ve
     "sonraki" davranışı ana cihazla aynı olsun (eskiden kumandanın kendi
     bayat bayrağı kalıyordu → düğme açık görünürken sıra rastgele değildi). */
  state.shuffle = !!d.shuffle;
  state.repeat = d.repeat === 'one' || d.repeat === 'all' ? d.repeat : 'off';
  applyHostQueue(d);      // sıra + vurgu tek kaynaktan (ana cihazın gerçek durumu)
  renderGuestBar(d);      // ana oynatıcı çubuğu da ana cihazla eşleşir
  /* Uzaktan kumanda: ses ana cihazda; bu cihazda hiçbir ses elemanı çalışmaz.
     Birlikte dinle: iki cihaz da senkron çalar (ses bağımsız). */
  if (!remoteMode) guestSyncPlay(d);
  else if (guestVid || !audio.paused || ytSes.active || !ytAudio.paused) guestStopLocal();
  applyHostVolume(d);     // ana cihazın sesi/sessizliği kumandanın arayüzüne yansır
  guestSyncLyrics(d);     // sözler aynı kaynaktan, vurgu ana cihazla satır satır
}

/* --- 2. cihaz: ana oynatıcı çubuğunu ana cihazın durumuyla eşle --- */
let lastBarSig = '';
/* Paket süre taşımıyorsa parçanın kayıtlı süresi kullanılır (yanlış süre
   göstermektense bilinen süre). */
function guestDur(d) {
  const dur = +d.dur || 0;
  if (dur > 0) return dur;
  return +(guestTrackForLyrics(d).duration) || 0;
}

function renderGuestBar(d) {
  const has = !!d.title;
  /* içerik (kapak/başlık/rozet/ikonlar) yalnız değişince yazılır */
  const sig = [d.title, d.artist, d.thumb, d.source, d.videoId, d.playing ? 1 : 0,
    d.shuffle ? 1 : 0, d.repeat, has ? 1 : 0].join('|');
  if (sig !== lastBarSig) {
    lastBarSig = sig;
    $('#pl-title').textContent = has ? d.title : 'Çalan parça yok';
    $('#pl-artist').textContent = has ? (d.artist || '—') : "Keşfet'ten bir şey çal";
    const art = $('#pl-art');
    art.innerHTML = d.thumb ? `<img src="${IMG_PH}" data-src="${esc(d.thumb)}" decoding="async" alt="">`
      : `<i data-lucide="${d.source === 'local' ? 'file-audio' : 'music-2'}"></i>`;
    const badge = $('#pl-source');
    badge.hidden = !has;
    badge.textContent = 'uzaktan';
    badge.classList.remove('local');
    guestOpen = { videoId: d.videoId || '', title: d.title || '', artist: d.artist || '' };
    $('#btn-open-yt').hidden = !guestOpen.videoId;
    setPlaying(!!d.playing);                     // ana çubuk + açılır oynatıcı ikonu
    syncTransportUI();                       // karıştır/tekrar: tek kaynak
    if (d.thumb) $('#lyrics-bg').style.backgroundImage = `url("${d.thumb}")`;
    if (d.title) document.title = `${d.title} · ${d.artist} — FadeWave`;
    /* Tam ekran oynatıcı da ana cihazı izler: kumandada "sonraki"ye basınca
       başlık/kapak mini çubukla birlikte güncellenir (eskiden bayat kalıyordu
       — parça değişiyor ama tam ekranda eski şarkı görünüyordu). */
    if (fpOpen) syncFullPlayer();
    icons();
  }
  /* Konum/süre: gelen paket saati HİZALAR (hostClockSync), çizimi rAF yapar.
     Ham d.cur'ı doğrudan yazmak her pakette ağ gecikmesi kadar GERİ sıçrama
     üretiyordu — kumandadaki titremenin kaynağı buydu. */
  hostClockSync(d);
  uiSample(hostClockNow(), guestDur(d), !!d.playing);
  scheduleFrame();
  broadcastPopout();          // açılır oynatıcı ana cihazla eşleşsin
}

/* --- 2. cihaz: ana cihazın sırası tek gerçek kaynak ---
   Kumandanın kendi kuyruğu ekranda kullanılmaz; ana cihazın kuyruğu ve
   indeksi state'e kopyalanır. Vurgu (syncRowPlaying), "sıradaki" etiketi,
   çalan parça başlığı/kapağı ve süre hep aynı yerden okunur — ayrışamaz. */
function applyHostQueue(d) {
  const q = Array.isArray(d.queue) ? d.queue : [];
  let idx = +d.index;
  if (!Number.isFinite(idx)) idx = -1;
  idx = Math.max(-1, Math.min(idx, q.length - 1));
  const sig = q.length + '#' + idx + '#' +
    q.map(t => (t.key || '') + '~' + (t.title || '') + '~' + (t.source || '')).join('|');
  if (hostMirror && sig === mirrorSig) { syncRowPlaying(); syncGuestSrcList(); return; }   // değişiklik yok: yeniden çizme
  hostMirror = true; mirrorSig = sig;
  state.queue = q.map(t => Object.assign({}, t));   // ayna (kayda yazılmaz)
  state.index = idx;
  if (state.view === 'playlists') renderPlaylist();  // sıra listesi + özet
  syncRowPlaying();                                  // vurgu/sıradaki etiketi tazelenir
  syncGuestSrcList();                                // tam ekran liste paneli kaynağı
}

/* --- Kumanda: ana cihazın çaldığı liste panelde seçili gelsin ---
   Ana cihaz bir çalma listesini oynattığında onun listesi kumandaya uzak liste
   olarak düşer; kuyruğu listeyle eşleştirip state.srcList'e yazıyoruz. Böylece
   tam ekrandaki liste düğmesi doğrudan o listeyi açar ve satırlardan parça
   seçilebilir (seçim ana cihazda çalar). */
let guestSrcSig = '';
function syncGuestSrcList() {
  if (iAmMaster()) return;
  const s = typeof srcListFor === 'function' ? srcListFor(state.queue) : null;
  if (!s) { state.srcList = null; guestSrcSig = ''; return; }
  state.srcList = s;
  const sig = s.id + '|' + (s.remote ? 1 : 0);
  if (sig === guestSrcSig) return;        // aynı liste: paneli yeniden kurma
  guestSrcSig = sig;
  if (typeof fpListsFollowSource === 'function') fpListsFollowSource();
}

/* --- Bağlantı kesilince 2. cihaz kendi çubuğuna döner --- */
function restoreLocalBar() {
  guestOpen = { videoId: '', title: '', artist: '' };
  /* ayna sırası yerine cihazın kendi sırasına dön */
  if (hostMirror) {
    hostMirror = false; mirrorSig = ''; lastStateAt = 0; lastSeq = 0;
    if (localQueueBefore) {
      state.queue = localQueueBefore.q.slice();
      state.index = localQueueBefore.i;
      localQueueBefore = null;
    }
  }
  lastBarSig = '';                                     // ayna önbelleği sıfırlansın
  const t = current();
  const art = $('#pl-art');
  if (t) {
    $('#pl-title').textContent = t.title;
    $('#pl-artist').textContent = t.artist;
    art.innerHTML = t.thumb ? `<img src="${IMG_PH}" data-src="${esc(t.thumb)}" decoding="async" alt="">` : `<i data-lucide="${t.source === 'local' ? 'file-audio' : 'music-2'}"></i>`;
    const badge = $('#pl-source');
    badge.hidden = false;
    badge.textContent = t.source === 'local' ? 'yerel' : 'youtube';
    badge.classList.toggle('local', t.source === 'local');
    $('#btn-open-yt').hidden = t.source !== 'youtube';
    $('#lyrics-bg').style.backgroundImage = t.thumb ? `url("${t.thumb}")` : '';
    document.title = `${t.title} · ${t.artist} — FadeWave`;
  } else {
    $('#pl-title').textContent = 'Çalan parça yok';
    $('#pl-artist').textContent = "Keşfet'ten bir şey çal";
    art.innerHTML = '<i data-lucide="music-2"></i>';
    $('#pl-source').hidden = true;
    $('#btn-open-yt').hidden = true;
    $('#lyrics-bg').style.backgroundImage = '';
    document.title = 'FadeWave — Hibrit Müzik Çalar';
  }
  setPlaying(state.playing);
  setVolume(state.volume, false);
  renderPlaylist();
  broadcastPopout();
  icons();
}

/* --- Kumanda cihazından gönderim; ana cihazdaysa yerel çalışır --- */
function remote(msg) {
  if (state.paired && !iAmMaster() && conn && conn.open) {
    try { conn.send(msg); return true; } catch (e) { return false; }
  }
  /* Bağlantı yeniden kuruluyor: komut sessizce yutulmasın, tek sefer ipucu.
     Kullanıcı dokunduysa (sayfa kesin görünür) toparlanmayı da dürt. */
  if (state.paired && !iAmMaster()) { hintReconnect(); resumeLink(); }
  return false;
}

/* --- Spotify Connect tarzı çoklu cihaz ---------------------------------
   Bağlantı topolojisi değişmez (ana cihaz PIN ile dinler, kumanda bağlanır);
   state.master kimin oynatıcı olduğunu söyler: 'host' | 'guest'.
   Oynatıcı olmayan cihaz uzaktan kumandadır; Transfer ile yetki taşınır. */
let peerDevName = ''; // bağlı diğer cihazın adı
let peerMob = null;   // diğer cihaz telefon mu? (paketlerde duyurulur)

function iAmMaster() {
  if (!state.paired || !connRole) return true;   // eşleşme yoksa her cihaz kendi oynatıcısı
  return (connRole === 'host') === (state.master === 'host');
}
function otherSide() { return connRole === 'host' ? 'guest' : 'host'; }
/* Sekme başına kimlik: aynı makinedeki iki sekme = iki ayrı "cihaz".
   Ad, o sekmenin ömrünce kalıcıdır (sessionStorage) — gerçek iki cihazda
   zaten ayrı depolar vardır. */
let DEV_TAB = '';
try {
  DEV_TAB = sessionStorage.getItem('fwTabId') || '';
  if (!DEV_TAB) { DEV_TAB = Math.random().toString(36).slice(2, 8); sessionStorage.setItem('fwTabId', DEV_TAB); }
} catch (e) { DEV_TAB = 'tab'; }
function devIsMobile() { return /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent); }
function devName() {
  /* sekmeye özel kayıt + genel kayıt: F5/yeni sekme/yeni pencere hepsinde aynı ad */
  const n = store.get('devName.' + DEV_TAB, '') || store.get('devName', '');
  if (n) return n;
  return devIsMobile() ? 'Telefon' : 'Bilgisayar';
}
function peerLabel() { return peerDevName || (connRole === 'host' ? '2. cihaz' : 'Ana cihaz'); }
/* uzaktan kumandaysam oynatıcı cihazın süresi, değilsem kendi sürem */
function activeDur() {
  if (state.paired && !iAmMaster() && lastHostState) {
    if (+lastHostState.dur > 0) return +lastHostState.dur;
    return +(current() || {}).duration || 0;   // süre pakette yoksa parçanın kayıtlı süresi
  }
  return getDuration();
}
/* Arayüzün okuduğu konum/süre: oynatıcı cihazda yerel eleman, kumandada ana
   cihazın doğrulanmış saati. Yerel eleman kumandada boş olduğu için 0 döner. */
function uiPosition() { return (state.paired && !iAmMaster()) ? hostClockNow() : getPosition(); }
function uiDuration() { return activeDur(); }

function xferPayload(target) {
  return {
    t: 'xfer', master: target, dev: devName(), mob: devIsMobile(),
    queue: state.queue.map(cleanTrack),
    index: state.index, position: Math.round(getPosition()),
    playing: state.playing, shuffle: state.shuffle, repeat: state.repeat
  };
}
/* Oynatıcı bensem sırayı diğer cihaza verip sesi keserim */
function sendXfer() {
  if (!iAmMaster() || !conn || !conn.open) return false;
  try { conn.send(xferPayload(otherSide())); } catch (e) { return false; }
  state.master = otherSide();
  becomeRemote(`Çalma ${peerLabel()} cihazına aktarıldı`);
  return true;
}
/* Yetki benden gitti: sesi kes, uzak kumanda görünümüne geç */
function becomeRemote(reason) {
  lastHostState = null;
  guestStopLocal();
  setPlaying(false);
  if (connRole === 'host') stopGuestLyricsTick();
  renderDevices();
  if (reason) toast(reason);
}
/* Transfer geldi: bu cihaz yeni oynatıcı olur (veya yetki karşıya geçti) */
function onPeerTransfer(d) {
  if (!d || (d.master !== 'host' && d.master !== 'guest')) return;
  if (d.dev) peerDevName = d.dev;
  if (d.mob != null) peerMob = !!d.mob;
  state.master = d.master;
  if (iAmMaster()) applyTransferIn(d);
  else becomeRemote(`Çalma ${peerLabel()} cihazına geçti`);
  renderDevices();
}
function applyTransferIn(d) {
  let skipped = 0, newIdx = 0;
  const resolved = [];
  (Array.isArray(d.queue) ? d.queue : []).forEach((t, i) => {
    if (!t || !t.key) return;
    let nt = t;
    if (t.source === 'local') {
      const rec = state.library.find(r => 'local:' + r.id === t.key);
      if (rec) nt = Object.assign({ source: 'local', key: 'local:' + rec.id }, rec);
      else { skipped++; return; }              // dosya bu cihazda yoksa atla
    }
    if (i < (d.index | 0)) newIdx = resolved.length + 1;
    resolved.push(nt);
  });
  if (!resolved.length) {
    state.master = otherSide();
    toast('Aktarım iptal: bu cihazda oynatılacak parça yok' + (skipped ? ` (${skipped} yerel dosya burada yok)` : ''), 'err');
    renderDevices();
    return;
  }
  state.queue = resolved;
  state.index = clamp(newIdx, 0, resolved.length - 1);
  state.shuffle = !!d.shuffle;
  state.repeat = d.repeat === 'one' || d.repeat === 'all' ? d.repeat : 'off';
  saveQueue(); renderPlaylist();
  lastHostState = null;
  guestStopLocal();                                  // eski ayna/çıktı temizlensin
  loadCurrent(d.playing !== false);
  if (skipped) toast(`${skipped} yerel parça bu cihazda olmadığından atlandı`, 'err');
  restorePos(Math.max(0, Math.round(+d.position || 0)));
  toast('Çalma bu cihaza alındı' + (d.dev ? ` · kaynak: ${d.dev}` : ''));
  renderDevices();
}
/* Aktarılan konumu oynatıcı hazır olana dek geri yükle */
function restorePos(pos) {
  if (pos <= 0) return;
  let tries = 0;
  const step = () => {
    if (!iAmMaster()) return;
    const cur = getPosition() || 0;
    if (Math.abs(cur - pos) <= 1.5) return;
    seekTo(pos);
    if (++tries < 20) setTimeout(step, 400);
  };
  setTimeout(step, 450);
}
/* Bağlantı künyesi: oynatıcı rozeti (topbar) + modal cihaz listesi.
   İkonlar GERÇEK cihaz türüne göre seçilir (telefon → smartphone, masaüstü → monitor). */
function renderDevices() {
  const paired = !!(conn && conn.open) && state.paired;
  const here = iAmMaster();
  /* Bağlantı durumu rozeti: yeniden bağlanırken de görünür kalır */
  const linkBusy = linkState === 'reconnecting' || linkState === 'weak' || linkState === 'lost';
  const peerIsPhone = peerMob != null ? peerMob : /telefon|phone|iphone|android|tablet/i.test(peerLabel());
  const setIco = (el, name) => {
    if (!el || el.dataset.ico === name) return;
    /* lucide <i>'yi <svg>'ye çevirir; içe gömme yerine elementin kendisini tazele */
    const fresh = document.createElement('i');
    fresh.setAttribute('data-lucide', name);
    if (el.id) fresh.id = el.id;
    fresh.dataset.ico = name;
    el.replaceWith(fresh);
    icons();
  };
  setIco($('#dev-self-ico'), devIsMobile() ? 'smartphone' : 'monitor');
  setIco($('#dev-peer-ico'), peerIsPhone ? 'smartphone' : 'monitor');
  setIco($('#btn-dev-ico'), linkBusy
    ? (linkState === 'lost' ? 'wifi-off' : 'loader')
    : ((here ? devIsMobile() : peerIsPhone) ? 'smartphone' : 'monitor'));
  const pill = $('#btn-dev');
  if (pill) {
    pill.hidden = !paired && !linkBusy;
    if (linkBusy) {
      $('#btn-dev-name').textContent = linkState === 'lost' ? 'Erişilemiyor'
        : linkState === 'weak' ? 'Bağlantı zayıf' : 'Bağlanıyor…';
      pill.classList.remove('is-active');
      pill.title = 'FadeWave Connect · ' + ($('#btn-dev-name').textContent) + ' — dokunup ayrıntıyı gör';
    } else if (paired) {
      $('#btn-dev-name').textContent = here ? 'Bu cihazda' : `Çalıyor: ${peerLabel()}`;
      pill.classList.toggle('is-active', here);
      pill.title = here
        ? `Çalıyor: ${devName()} — aktarmak için Connect'i aç`
        : `${peerLabel()} çalıyor — buradan uzaktan kumanda et`;
    }
  }
  const list = $('#device-list');
  if (!list) return;
  list.hidden = !paired;
  updateShareBtn();                               // liste paylaşım düğmesi de
  /* "Uzaktan Kumanda Modu" anahtarı yalnız eşleşme kurulunca görünür */
  const stg = $('#remote-toggle');
  if (stg) {
    stg.hidden = !paired;
    const chk = $('#chk-remote-mode');
    if (chk) chk.checked = remoteMode;
  }
  const hint = $('#device-hint');
  if (hint) hint.hidden = paired;
  const nm = $('#dev-name-input');
  if (nm && document.activeElement !== nm) nm.value = devName();
  const sn = $('#dev-self-name'); if (sn) sn.textContent = devName();
  if (!paired) return;
  const sp = $('#dev-self-playing'); if (sp) sp.hidden = !here;
  $('#dev-peer-name').textContent = peerLabel();
  const pp = $('#dev-peer-playing'); if (pp) pp.hidden = here;
  const bp = $('#btn-xfer-to-peer'); if (bp) bp.hidden = !here; // oynatıcı bende → şuna aktar
  const bm = $('#btn-xfer-to-me'); if (bm) bm.hidden = here;    // oynatıcı orada → bana al
}

/* --- 2. cihaz: ana cihazla SENKRON yerel oynatma -------------------------
   Aynı parça bu cihazda da çalar (ses buradan çıkar), ama ses seviyesi
   her cihazda bağımsızdır. Konum/oynatma ana cihazın paketine göre düzeltilir. */
let guestVid = '';        // bu cihazda yükülü videoId
let guestWarned = '';     // yerel dosya uyarısı (parça başına bir kez)

function guestStopLocal() {
  ytSesStop();                      // devreden çıkan cihazdaki ses oturumu da kesilir
  ytAutoWanted = false;
  guestVid = ''; guestWarned = '';
  gMirror.vid = ''; gMirror.ready = 0; gMirror.lastAdj = 0;
  try { audio.pause(); } catch (e) {}
  try { ytAudio.pause(); } catch (e) {}
}

/* --- Aynı anda dinle: 2. cihaz da aynı parçayı SENKRON çalar -------------
   Kapalıyken (varsayılan) ses yalnız oynatıcı cihazdan çıkar. Açıkken bu
   Uzaktan kumanda: ses yalnızca ana cihazdan çıkar (kumandada ses elemanı
   çalışmaz), ses/sessiz iki yönde senkronlanır.
   Birlikte dinle: bu cihaz ana cihazın durum paketlerini (1/sn) yerel
   oynatıcıya uygular — parça yükleme, kayma düzeltme (>1.6 sn), oynat/duraklat;
   ses seviyesi her cihazda bağımsız kalır. */
let remoteMode = (() => {
  const saved = store.get('remoteMode', null);
  /* eski "aynı anda dinle" tercihi varsa ondan türet (anlamı terstir) */
  if (saved === null || saved === undefined) return !store.get('syncListen', false);
  return !!saved;
})();
const gMirror = { vid: '', ready: 0, lastAdj: 0 };

/* Mod paketi tek gönderimde iki sözleşme taşır: eski istemci 'on' (birlikte
   dinle), yeni istemci 'remote' alanını okur — sürüm karışıklığı olmaz. */
function sendMode() {
  if (conn && conn.open) { try { conn.send({ t: 'sync', on: !remoteMode, remote: remoteMode }); } catch (e) {} }
}

function setRemoteMode(on, notify = true) {
  remoteMode = !!on;
  store.set('remoteMode', remoteMode);
  const chk = document.querySelector('#chk-remote-mode');
  if (chk) chk.checked = remoteMode;
  if (notify) {
    sendMode();
    toast(remoteMode
      ? 'Uzaktan Kumanda Modu: açık — ses yalnız ana cihazdan, ses/sessiz iki yönde senkron'
      : 'Uzaktan Kumanda Modu: kapalı — birlikte dinle, ses seviyeleri bağımsız');
  }
  if (iAmMaster()) return;                     // oynatıcı cihaz zaten kendi sesini çalar
  if (remoteMode) { guestStopLocal(); if (lastHostState) applyHostVolume(lastHostState); }
  else if (lastHostState) guestSyncPlay(lastHostState);
}

/* --- Ses/sessiz köprüsü -------------------------------------------------
   Yerel ses elemanları ile PeerJS paketleri ayrı tutulur: sürgü/düğme önce
   arayüzü günceller, sonra ana cihaza komut yollar; gelen durum paketi de
   arayüzü ana cihaza göre düzeltir. MediaSession'a dokunulmaz (orada ses
   API'si yok; kilit ekranı yalnız oynat/duraklat görür). */
function isRemoteControl() {
  return !!(state.paired && conn && conn.open && remoteMode && !iAmMaster());
}
let volTimer = 0, volPending = null;
function flushVol() {
  if (volPending == null) return;
  const v = volPending; volPending = null;
  if (conn && conn.open) { try { conn.send({ t: 'vol', v, v01: +(v / 100).toFixed(3) }); } catch (e) {} }
}
function sendVol(v) {
  volPending = clamp(Math.round(v), 0, 100);
  if (volTimer) return;                 // 60 ms'de bir paket: sürgü akıcı, ağ sakin
  flushVol();
  volTimer = setTimeout(() => { volTimer = 0; flushVol(); }, 60);
}
function sendMute(on) {
  if (conn && conn.open) { try { conn.send({ t: 'mute', on: !!on }); } catch (e) {} }
}
/* Ana cihazdan kumandaya ANINDA ses paketi: tam durum paketi (sıra listesiyle)
   1/sn gider, sürgü hissi için bu hafif paket 60 ms'de bir yayınlanır. */
let audioPushTimer = 0;
function pushAudioState() {
  if (!(conn && conn.open && iAmMaster())) return;
  if (audioPushTimer) return;
  audioPushTimer = setTimeout(() => {
    audioPushTimer = 0;
    if (!(conn && conn.open && iAmMaster())) return;
    try { conn.send({ t: 'audio', volume: state.volume, volume01: +(state.volume / 100).toFixed(3), muted: !!state.muted }); } catch (e) {}
  }, 60);
}
/* Kullanıcının ses sürgüsü: kumandaysa ana cihazın GERÇEK sesini değiştirir */
function userSetVolume(v) {
  const val = clamp(Math.round(v), 0, 100);
  if (isRemoteControl()) {
    const wasMuted = state.muted;
    state.volume = val;
    state.muted = false;                 // sürgüyü yukarı çekmek sessizliği kaldırır
    const vi = $('#volume');
    if (vi) { vi.value = val; vi.style.setProperty('--p', val); }
    audio.volume = val / 100; ytAudio.volume = val / 100;
    updateVolIcon();
    if (wasMuted) sendMute(false);
    sendVol(val);
    return;
  }
  setVolume(val);
}
/* Kullanıcının sessiz düğmesi: kumandaysa ana cihazı susturur */
function userToggleMute() {
  if (isRemoteControl()) {
    const on = !state.muted;
    setMuted(on);
    sendMute(on);
    return;
  }
  toggleMute();
}
/* Ana cihazın sesi/sessizliği → kumandanın arayüzü (sürgü + ikon) */
function applyHostVolume(d) {
  if (!isRemoteControl() || !d) return;
  const raw = d.volume01 != null ? Math.round(+d.volume01 * 100)
    : (d.volume != null ? Math.round(+d.volume) : null);
  let changed = false;
  if (raw != null) {
    const v = clamp(raw, 0, 100);
    if (v !== state.volume) { state.volume = v; changed = true; }
  }
  if (d.muted != null && !!d.muted !== !!state.muted) { state.muted = !!d.muted; changed = true; }
  if (!changed) return;
  const vi = $('#volume');
  /* kullanıcı sürgüyü tutuyorsa değerini ezme — yalnız dolgu güncellenir */
  if (vi) {
    if (document.activeElement !== vi) vi.value = state.volume;
    vi.style.setProperty('--p', state.volume);
  }
  audio.volume = state.muted ? 0 : state.volume / 100;
  ytAudio.volume = state.muted ? 0 : state.volume / 100;
  updateVolIcon();
}

/* Birlikte dinle — YouTube: gömme yok, ses akışı yerel <audio> üzerinden.
   Ana cihazdan gelen konumla kayma > 1.6 sn ise düzeltilir. */
function guestSyncPlay(d) {
  if (iAmMaster() || remoteMode || !d || !d.title) return;
  if (d.source === 'local') { guestMirrorLocal(d); return; }
  const vid = d.videoId || '';
  if (!vid) { if (guestVid) guestStopLocal(); return; }
  const now = Date.now();
  if (guestVid !== vid) {                      // yeni parça → akışı çöz ve başlat
    guestVid = vid; guestWarned = '';
    gMirror.vid = vid; gMirror.ready = now; gMirror.lastAdj = 0;
    const track = guestTrackForLyrics(d);
    state.playing = !!d.playing;
    ytAutoWanted = !!d.playing;
    ytSesStart(track, null, +d.cur || 0).catch(() => {});
    return;                                    // konum düzeltmesi sonraki pakette
  }
  const drift = Math.abs((ytAudio.currentTime || 0) - (+d.cur || 0));
  if (now - gMirror.ready > 2500 && drift > 1.6 && now - gMirror.lastAdj > 2500) {
    gMirror.lastAdj = now;
    try { ytAudio.currentTime = +d.cur || 0; } catch (e) {}
  }
  if (d.playing && ytAudio.paused) ytAudio.play().catch(() => {});
  else if (!d.playing && !ytAudio.paused) ytAudio.pause();
}

function guestMirrorLocal(d) {
  const key = d.key || '';
  const rec = state.library.find(r => 'local:' + r.id === key);
  if (!rec) {
    guestStopLocal();
    if (guestWarned !== key) {
      guestWarned = key;
      toast('Aynı anda dinle: bu yerel dosya bu cihazda yok — parça yalnız oynatıcı cihazda çalıyor', 'err');
    }
    return;
  }
  guestWarned = '';
  const url = getTrackUrl({ source: 'local', id: rec.id });
  if (!url) return;
  const now = Date.now();
  if (guestVid !== key) {                      // yeni parça → yükle
    guestVid = key;
    gMirror.vid = key; gMirror.lastAdj = 0;
    if (ytPlayer && ytReady) { try { ytPlayer.stopVideo(); } catch (e) {} }
    audio.src = url;
    audio.volume = state.muted ? 0 : state.volume / 100;
    const start = () => {
      try { audio.currentTime = +d.cur || 0; } catch (e) {}
      if (d.playing) audio.play().catch(() => {});
    };
    if (audio.readyState >= 1) start();
    else audio.addEventListener('loadedmetadata', start, { once: true });
    return;
  }
  const drift = Math.abs((audio.currentTime || 0) - (+d.cur || 0));
  if (drift > 1.6 && now - gMirror.lastAdj > 2500) {
    gMirror.lastAdj = now;
    try { audio.currentTime = +d.cur || 0; } catch (e) {}
  }
  if (d.playing && audio.paused) audio.play().catch(() => {});
  if (!d.playing && !audio.paused) audio.pause();
}

/* --- 2. cihaz: şarkı sözleri ana cihazla satır satır senkron --- */
let guestLyricKey = '';       // kumandada sözü yüklenen parça
let guestLyricsTimer = 0;     // 250 ms'lik vurgu döngüsü

function guestTrackForLyrics(d) {
  const q = (Array.isArray(d.queue) && d.queue[d.index]) || null;
  return {
    key: (q && q.key) || (d.videoId ? 'yt:' + d.videoId : 'g:' + (d.title || '')),
    title: d.title || '', artist: d.artist || '',
    source: d.source || 'youtube', videoId: d.videoId || '',
    thumb: d.thumb || '', duration: d.dur || 0
  };
}

/* sözlerin ihtiyaç duyduğu "çalan parça" (kumandada ana cihazın parçası) */
function lyricsTrack() {
  if (!iAmMaster() && lastHostState) return guestTrackForLyrics(lastHostState);
  return current();
}

/* kumandada vurgunun hesaplanacağı an: senkron oynatıcının konusu */
function guestLyricsNow() {
  /* eşzamanlı yerel dosya aynası: saat buradan okunur */
  if (guestVid && guestVid.indexOf('local:') === 0) {
    if (!audio.paused) return audio.currentTime || 0;
    return lastHostState ? guestClockNow() : 0;
  }
  if (ytSes.active && !ytAudio.paused) return ytAudio.currentTime || 0;
  return lastHostState ? guestClockNow() : 0;
}

/* --- Kumanda saati: tek doğruluk kaynağı ana cihazın GERÇEK konumu --------
   Paket ~1/sn gelir ve içindeki konum gönderim ANINA aittir; ağ gecikmesi
   kadar geç ulaşır. Her pakette konumu sertçe yazmak, çubuğu saniyede bir
   o gecikme kadar GERİ sıçratıyordu (testere dişi = titreme). Bu yüzden:
   - parça değişti / oynat-duraklat değişti / fark > 1.2 sn (gerçek seek)
     → sert hizalama (tek seferlik, meşru sıçrama)
   - küçük fark → konum asla geri gitmez; oynatma hızı ±%15 oynatılarak fark
     ~1 sn içinde eritilir. Gözle görülür sıçrama olmaz, çubuk tek yönlü akar. */
const hostClock = { key: '', pos: 0, ts: 0, playing: false, dur: 0, rate: 1 };

function hostClockSync(d) {
  if (!d) return;
  const now = performance.now();
  const pos = Math.max(0, +d.cur || 0);
  const dur = Math.max(0, +d.dur || 0);
  const playing = !!d.playing;
  const key = d.key || ('g:' + (d.title || ''));
  const first = !hostClock.ts;
  const hard = first || key !== hostClock.key || playing !== hostClock.playing;
  if (hard) {                                   // yeni parça / play-pause / ilk paket
    hostClock.key = key; hostClock.pos = pos; hostClock.ts = now;
    hostClock.playing = playing; hostClock.dur = dur; hostClock.rate = 1;
    return;
  }
  hostClock.dur = dur;
  if (!playing) {
    /* duraklamış: zaman akmaz — yalnız gerçek bir sıçrama varsa yaz */
    if (Math.abs(pos - hostClock.pos) > 0.35) { hostClock.pos = pos; }
    hostClock.ts = now; hostClock.rate = 1;
    return;
  }
  const elapsed = (now - hostClock.ts) / 1000;
  const expected = hostClock.pos + elapsed * hostClock.rate;
  const delta = pos - expected;                 // +: ana cihaz bizden ileride
  if (Math.abs(delta) > 1.2) {                  // gerçek seek / büyük kayma
    hostClock.pos = pos; hostClock.ts = now; hostClock.rate = 1;
    return;
  }
  hostClock.pos = expected;                     // süreklilik: konum ileri taşınır
  hostClock.ts = now;
  hostClock.rate = clamp(1 + delta / 1.0, 0.85, 1.15);
}

/* Konumu her okumada ilerlet: paketler arası hareket buradan gelir */
function hostClockNow() {
  if (!hostClock.ts) return 0;
  let p = hostClock.pos;
  if (hostClock.playing) p += ((performance.now() - hostClock.ts) / 1000) * hostClock.rate;
  if (hostClock.dur) p = Math.min(p, hostClock.dur);
  return Math.max(0, p);
}

/* Kumandanın kendi seek'i: yanıt paketini beklemeden anında yansısın */
function hostClockSeek(sec) {
  hostClock.pos = Math.max(0, +sec || 0);
  hostClock.ts = performance.now();
  hostClock.rate = 1;
}

function guestClockNow() { return hostClockNow(); }

function guestSyncLyrics(d) {
  if (iAmMaster() || !d || !d.title) return;
  const t = guestTrackForLyrics(d);
  if (t.key === guestLyricKey) return;          // aynı parça → LRCLIB'e tekrar gitme
  guestLyricKey = t.key;
  loadLyrics(t, false);                          // ana cihazla AYNI kaynak (lrclib.net)
  if (!lyrics.userToggled && lyricsAutoOpenAllowed()) toggleLyrics(true);   // masaüstünde ana cihazla aynı davranış
}

function startGuestLyricsTick() {
  stopGuestLyricsTick();
  guestLyricsTimer = setInterval(() => {
    if (connRole !== 'guest') return;
    tickLyrics(false, guestLyricsNow());
  }, 250);
}
function stopGuestLyricsTick() { if (guestLyricsTimer) { clearInterval(guestLyricsTimer); guestLyricsTimer = 0; } }

function resetGuestLyrics() {
  stopGuestLyricsTick();
  guestLyricKey = '';
  lyrics.req++;
  lyrics.lines = []; lyrics.plain = ''; lyrics.active = -1;
  const t = current();
  if (t) { loadLyrics(t); return; }              // kendi parçasına dön
  $('#lyrics-meta').innerHTML = '<div class="lyrics-meta-title">Henüz bir şey çalmıyor</div><div class="lyrics-meta-artist">LRCLIB ve Netease üzerinden zaman damgalı sözler</div>';
  $('#lyrics-lines').innerHTML = '<p class="lyrics-hint">Bir parça seçtiğinde sözler burada, satır satır seninle birlikte aksın.</p>';
  $('#lyrics-source').textContent = '';
  $('#lyrics-bg').style.backgroundImage = '';
}

/* --- Connect: çalma listesi PAYLAŞIMI -----------------------------------
   Eşleşen diğer cihaza doğrudan gönderir; alıcı listeyi aynen upsert eder. */
function updateShareBtn() {
  const b = $('#btn-pl-share');
  if (b) b.hidden = !(conn && conn.open && state.paired);
}
function sharePlaylistToPeer() {
  const p = findPlaylist(state.activePlaylist);
  if (!p) { toast('Önce bir çalma listesi aç', 'err'); return; }
  if (!conn || !conn.open) { toast('Paylaşmak için Connect ile cihaz bağla', 'err'); return; }
  if (!p.items.length) { toast('Liste boş — önce parça ekle', 'err'); return; }
  try {
    conn.send({ t: 'pl-share', pl: { id: p.id, name: p.name, createdAt: p.createdAt, items: p.items.map(cleanTrack) } });
  } catch (e) { toast('Liste gönderilemedi', 'err'); return; }
  toast(`“${p.name}” karşı cihaza gönderildi (${p.items.length} parça)`);
}
function onSharePlaylist(d) {
  const pl = d && d.pl;
  if (!pl || !pl.id) return;
  const items = (Array.isArray(pl.items) ? pl.items : []).filter(t => t && t.key).map(cleanTrack);
  const rec = { id: pl.id, name: String(pl.name || 'Paylaşılan liste').slice(0, 60), createdAt: pl.createdAt || Date.now(), items };
  const i = state.playlists.findIndex(p => p.id === rec.id);
  if (i >= 0) state.playlists[i] = rec; else state.playlists.unshift(rec);
  savePlaylists(); renderPlaylists(); renderSidePlaylists();
  toastAction(`“${rec.name}” paylaşıldı · ${items.length} parça`, 'Görüntüle', () => {
    setView('playlists'); openPlaylist(rec.id);
  });
}

/* --- Connect: canlı uzak çalma listeleri (yalnız RAM) ---------------------
   Eşleşen cihaz, kendi çalma listelerinin metadata'sını (ad, kapak, parça
   listesi: videoId/title/artist/duration/thumbnail) DataChannel üzerinden
   yollar. Alıcı bu listeleri ARŞİVE YAZMAZ — ne IndexedDB ne localStorage:
   yalnız state.remotePlaylists içinde, oturum boyunca bellekte durur.
   Bağlantı kapanınca hepsi silinir; çalan parça ve kuyruk etkilenmez.
   Yerel listelerde her değişiklik (savePlaylists) 400 ms'de bir birleştirilip
   karşı cihaza canlı yayınlanır. */
const RPLS_MAX = 60;          // tek pakette taşınacak en fazla liste
const RPLS_BATCH = 48;        // mesaj başına en fazla ~48 parça (kanal tek parça kalsın)
let rplsTimer = 0;
let rplsHooked = false;
let rplsIn = null;            // çok parçalı paket birleştirici
let rplsWatch = 0;            // liste gelmediyse sessizce yeniden iste
let rplsTries = 0;
let rplsHinted = false;

function remoteConnected() { return !!(state.paired && conn && conn.open); }

function rplsTrack(t) {
  const c = cleanTrack(t);
  return {
    key: c.key, source: c.source, videoId: c.videoId || '',
    title: c.title, artist: c.artist, duration: c.duration, thumb: c.thumb || ''
  };
}
function rplsPayload() {
  return {
    t: 'rpls', dev: devName(), at: Date.now(),
    lists: state.playlists.slice(0, RPLS_MAX).map(p => {
      const first = (p.items || []).find(t => t && coverUrl(t)) || null;
      return {
        id: p.id,
        name: String(p.name || 'Liste').slice(0, 60),
        createdAt: +p.createdAt || 0,
        cover: first ? coverUrl(first) : '',
        items: (p.items || []).filter(t => t && t.key).map(rplsTrack)
      };
    })
  };
}
/* Listeleri mesaj başına ~48 parçalık dilimlere böler: büyük kütüphanede tek
   dev paket kanalda parçalanıp sessizce kaybolabiliyordu. */
function rplsChunks() {
  const all = rplsPayload().lists;
  if (!all.length) return [[]];
  const out = []; let cur = [], n = 0;
  all.forEach(l => {
    const c = (l.items || []).length;
    if (cur.length && (n + c > RPLS_BATCH || cur.length >= 10)) { out.push(cur); cur = []; n = 0; }
    cur.push(l); n += c;
  });
  if (cur.length) out.push(cur);
  return out;
}
function sendRemoteLists() {
  if (!linkLive()) return false;
  const chunks = rplsChunks();
  const total = chunks.length;
  const dev = devName();
  try {
    chunks.forEach((lists, i) => conn.send({
      t: 'rpls', dev: dev, at: Date.now(), part: i, total: total, lists: lists
    }));
    return true;
  } catch (e) { return false; }
}
function scheduleRemoteLists(delay) {
  if (!linkLive() || rplsTimer) return;
  rplsTimer = setTimeout(() => { rplsTimer = 0; sendRemoteLists(); }, delay == null ? 400 : delay);
}
function requestRemoteLists() {
  if (!linkLive()) return;
  try { conn.send({ t: 'rpls-req' }); } catch (e) {}
}
function ackRemoteLists() {
  if (!linkLive()) return;
  try { conn.send({ t: 'rpls-ack' }); } catch (e) {}
}
function stopRplsWatch() { clearTimeout(rplsWatch); rplsWatch = 0; }

/* Bağlantı kuruldu ama liste gelmedi: sessizce birkaç kez yeniden iste.
   Kanal açıldığı anda yollanan tek paket, karşı tarafın dinleyicisi hazır
   değilse kaybolabiliyordu — bu tur onu kapatır. */
function startRplsWatch() {
  stopRplsWatch();
  rplsHinted = false;
  rplsTries = 0;
  const tick = () => {
    rplsWatch = 0;
    if (!linkLive() || state.remotePlaylists.length) return;
    if (rplsTries >= 6) {
      if (!rplsHinted) {
        rplsHinted = true;
        toast('Karşı cihaz liste göndermedi — iki cihazda da güncel sürüm açık olmalı', 'err');
      }
      return;
    }
    rplsTries++;
    if (rplsTries <= 3) sendRemoteLists();   // kendi listelerim de eksik kalmasın
    requestRemoteLists();
    rplsWatch = setTimeout(tick, 1800);
  };
  rplsWatch = setTimeout(tick, 1600);
}

/* Kullanıcı “yenile” dedi: hemen paylaş + iste, sonra yine sessizce dene */
function refreshRemoteLists() {
  if (!linkLive()) { toast('Liste paylaşımı için cihaz bağla', 'err'); return; }
  rplsIn = null;
  sendRemoteLists();
  requestRemoteLists();
  startRplsWatch();
  toast('Bağlı cihaz listeleri yenileniyor…');
}
/* savePlaylists tek geçiş noktasıdır (oluştur/add/çıkar/adlandır/içe aktar):
   burayı bir kez sarmalayınca her değişiklik karşı cihaza yansır. */
function hookRemoteListSync() {
  if (rplsHooked || typeof savePlaylists !== 'function') return;
  rplsHooked = true;
  const base = savePlaylists;
  savePlaylists = function () {
    const out = base.apply(this, arguments);
    scheduleRemoteLists(400);
    return out;
  };
}

function applyRemoteLists(d) {
  if (!d || !Array.isArray(d.lists)) return;
  if (d.dev) peerDevName = d.dev;
  /* Çok parçalı yayın: parçalar birleşmeden listeyi yazma */
  const total = Math.max(1, +d.total || 1);
  if (total > 1) {
    const part = Math.max(0, +d.part || 0);
    if (part === 0 || !rplsIn || rplsIn.total !== total) rplsIn = { total: total, parts: {} };
    rplsIn.parts[part] = d.lists;
    if (Object.keys(rplsIn.parts).length < total) { renderSideRemote(); return; }
    const merged = [];
    for (let i = 0; i < total; i++) merged.push.apply(merged, rplsIn.parts[i] || []);
    rplsIn = null;
    d = { lists: merged, dev: d.dev };
  }
  const lists = d.lists.map(p => ({
    id: String((p && p.id) || ''),
    name: String((p && p.name) || 'Liste').slice(0, 60),
    createdAt: +((p && p.createdAt) || 0),
    cover: p && typeof p.cover === 'string' ? p.cover : '',
    items: (Array.isArray(p && p.items) ? p.items : [])
      .filter(t => t && t.key)
      .map(t => Object.assign(cleanTrack(t), { remote: true }))
  })).filter(p => p.id);
  state.remotePlaylists = lists;             // yalnız bellek — savePlaylists ÇAĞRILMAZ
  syncGuestSrcList();                        // liste geç geldiyse kaynak şimdi eşleşir
  if (state.remotePl && !lists.some(p => p.id === state.remotePl)) {
    state.remotePl = null;                   // liste karşıda silindi → panel kapanır
    const det = $('#playlist-detail'); if (det) det.hidden = true;
  }
  renderSideRemote();
  if (state.remotePl && state.view === 'playlists' && typeof renderPlaylistDetail === 'function') {
    renderPlaylistDetail();
  }
  ackRemoteLists();          // gönderen taraf yeniden denemeyi bırakır
  stopRplsWatch();
}

/* Bağlantı koptu / kullanıcı ayırdı: uzak listeler ANINDA silinir.
   Çalan parça durdurulmaz; yalnız uzak liste paneli kapanır. */
function clearRemoteLists() {
  stopRplsWatch();
  rplsIn = null;
  const wasOpen = !!state.remotePl;
  const had = state.remotePlaylists.length > 0;
  state.remotePlaylists = [];
  guestSrcSig = '';
  state.srcList = null;
  state.remotePl = null;
  if (wasOpen) {
    state.plItems = [];
    const det = $('#playlist-detail'); if (det) det.hidden = true;
    const v = $('#view-playlists'); if (v) v.classList.remove('is-detail');
    const recs = $('#pl-recs'); if (recs) recs.hidden = true;
    if (state.view === 'playlists' && typeof renderPlaylists === 'function') renderPlaylists();
  }
  if (had || wasOpen) renderSideRemote();
}

/* Sol menü bölümü: yalnız Connect bağlantısı açıkken görünür */
function renderSideRemote() {
  const box = $('#side-remote');
  /* Tam ekrandaki liste paneli açıksa o da tazelensin (yerel + uzak) */
  const fplp = $('#fp-lists-panel');
  if (fplp && !fplp.hidden && typeof renderFpLists === 'function') renderFpLists();
  if (!box) return;
  /* Uzak listeler yalnız kumandada gösterilir: ana cihaz (oynatıcı) karşı
     cihazın listelerini listelemez. */
  const on = remoteConnected() && !iAmMaster();
  box.hidden = !on;
  if (!on) {
    /* Rol değiştiyse açık kalan uzak liste detayı da kapanır */
    if (state.remotePl) {
      state.remotePl = null;
      const det = $('#playlist-detail'); if (det) det.hidden = true;
      const v = $('#view-playlists'); if (v) v.classList.remove('is-detail');
      const recs = $('#pl-recs'); if (recs) recs.hidden = true;
      if (state.view === 'playlists' && typeof renderPlaylists === 'function') renderPlaylists();
    }
    return;
  }
  const lab = $('#side-remote-label');
  if (lab) lab.textContent = `${peerLabel()} Listeleri`;
  const empty = $('#side-remote-empty');
  if (empty) empty.hidden = state.remotePlaylists.length > 0;
  const ul = $('#side-remote-list');
  if (ul) {
    ul.innerHTML = state.remotePlaylists.map(p => `<li class="side-pl side-pl-remote${state.remotePl === p.id ? ' is-active' : ''}" data-remote-pl="${esc(p.id)}">
        <button class="side-pl-name" data-remote-act="open" title="${esc(p.name)}">${esc(p.name)}</button>
        <span class="side-pl-count">${p.items.length}</span>
      </li>`).join('');
  }
  icons();
}

function activeRemotePlaylist() {
  if (!state.remotePl) return null;
  return state.remotePlaylists.find(p => p.id === state.remotePl) || null;
}

/* Uzak listeyi sağdaki detay panelinde aç (yerel listeyi kapatır) */
function openRemotePlaylist(id) {
  const p = state.remotePlaylists.find(x => x.id === id);
  if (!p) return;
  state.activePlaylist = null;
  state.remotePl = id;
  if (typeof setView === 'function') setView('playlists');
  const det = $('#playlist-detail'); if (det) det.hidden = false;
  if (typeof renderPlaylists === 'function') renderPlaylists();
  renderSideRemote();
  if (det) det.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

/* “Kendi Kütüphaneme Kopyala”: uzak listeyi kalıcı yerel liste yapar.
   Karşı cihazın YEREL dosyaları bu cihazda olmadığı için atlanır. */
function copyRemotePlaylist() {
  const rp = activeRemotePlaylist();
  if (!rp) return;
  const items = [];
  let skipped = 0;
  rp.items.forEach(t => {
    if (!t || t.source === 'local') { skipped++; return; }
    const ct = cleanTrack(t);
    if (items.some(x => x.key === ct.key)) return;
    items.push(ct);
    if (!state.saved.some(x => x.key === ct.key)) state.saved.unshift(ct);   // kütüphaneye de girsin
  });
  if (!items.length) { toast('Kopyalanacak parça yok — liste yalnız karşı cihazın yerel dosyalarını içeriyor', 'err'); return; }
  saveLibrary();
  const p = { id: uid(), name: rp.name, createdAt: Date.now(), items };
  state.playlists.unshift(p);
  savePlaylists();                            // BİLİNÇLİ kalıcı yazım (kopyalama)
  state.remotePl = null;
  state.activePlaylist = p.id;
  renderPlaylists();
  if (typeof renderPlaylistDetail === 'function') renderPlaylistDetail();
  renderSideRemote();
  toast(`“${p.name}” kütüphanene kopyalandı · ${items.length} parça` + (skipped ? ` · ${skipped} yerel dosya atlandı` : ''));
}

function bindConnect() {
  $('#btn-connect').addEventListener('click', () => openConnect());
  $('#btn-dev').addEventListener('click', () => openConnect());   // topbar çalan cihaz rozeti

  /* cihaz adı: yerel kaydet, bağlıysa anında duyur */
  const saveDevName = () => {
    const v = ($('#dev-name-input').value || '').trim().slice(0, 24);
    store.set('devName.' + DEV_TAB, v);
    store.set('devName', v);                       // sayfa yenilenince de aynı ad kalsın
    renderDevices();
    if (conn && conn.open) { try { conn.send({ t: 'hello', dev: devName(), mob: devIsMobile() }); } catch (e) {} }
    toast(v ? `Cihaz adı: ${v}` : 'Cihaz adı varsayılana döndü');
  };
  $('#btn-dev-name-save').addEventListener('click', saveDevName);
  $('#dev-name-input').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); saveDevName(); } });

  /* Transfer Playback: çalmayı diğer cihaza ver / bu cihaza al */
  $('#btn-xfer-to-peer').addEventListener('click', () => {
    if (!sendXfer()) toast('Aktarım başlatılamadı — bağlantı yok', 'err');
  });
  $('#btn-xfer-to-me').addEventListener('click', () => {
    if (iAmMaster()) { toast('Çalma zaten bu cihazda'); return; }
    if (!conn || !conn.open) { toast('Cihaz bağlı değil', 'err'); return; }
    try { conn.send({ t: 'xfer-ask' }); } catch (e) { toast('Aktarım isteği gönderilemedi', 'err'); return; }
    toast('Aktarım istendi — oynatıcı cihaz sırayı yolluyor…');
  });
  $('#btn-connect-side').addEventListener('click', () => { closeSidebar(); openConnect(); });
  $('#btn-new-pin').addEventListener('click', () => { startHost(); toast('Yeni PIN üretildi'); });

  /* mod değiştirici: ana cihaz ⇄ kumanda cihazı */
  $('#btn-mode-switch').addEventListener('click', () => {
    if (connectMode === 'host') {
      endSession();                       // oturum bilinçli kapatıldı (otomatik yeniden bağlanma kapansın)
      showConnectMode('guest');
      pairStatus('PIN gir ve "Bağlan" de', 'wait');
      $('#guest-pin').focus();
    } else {
      endSession();
      showConnectMode('host');
      startHost();
    }
  });

  /* ikinci cihaz: PIN ile gerçek bağlantı */
  $('#btn-guest-connect').addEventListener('click', () => connectAsGuest($('#guest-pin').value));
  $('#guest-pin').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); connectAsGuest($('#guest-pin').value); } });
  $('#guest-pin').addEventListener('input', e => { e.target.value = e.target.value.replace(/\D/g, '').slice(0, 6); });

  /* Uzaktan kumanda modu: iki cihazda da açılıp kapatılabilir, tercih paylaşılır */
  $('#chk-remote-mode').addEventListener('change', e => setRemoteMode(e.target.checked, true));

  $('#btn-unpair').addEventListener('click', () => {
    endSession();
    toast('Cihaz eşleşmesi kaldırıldı');
  });

  /* Bağlı cihazın listeleri: tıkla → içerik sağda açılır (salt okunur) */
  const remList = $('#side-remote-list');
  if (remList) remList.addEventListener('click', e => {
    const li = e.target.closest('[data-remote-pl]');
    if (!li) return;
    closeSidebar();
    openRemotePlaylist(li.dataset.remotePl);
  });
  const remCopy = $('#btn-pl-remote-copy');
  if (remCopy) remCopy.addEventListener('click', copyRemotePlaylist);
  const remBox = $('#side-remote');
  if (remBox) remBox.addEventListener('click', e => {
    if (e.target.closest('[data-remote-sync]')) { refreshRemoteLists(); e.preventDefault(); }
  });
  hookRemoteListSync();

  /* Kumanda düğmeleri ana çubuktadır: play/pause, next/prev, shuffle/repeat,
     seek, ses ve sessiz düğmesi remote() / userSetVolume / userToggleMute
     üzerinden ana cihaza gider. */
}

