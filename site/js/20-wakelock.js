/* FadeWave — 20-wakelock.js
   Tam oynatıcı (#fullplayer) açıkken ekranı uyanık tutar + küçük rozet.

   Not: `03-player.js` zaten çalma sırasında ekran kilidi tutuyor
   (`requestWakeLock` / `releaseWakeLock` / `wakeLock`). Burada İKİNCİ bir
   kilit açmıyoruz — aynı API kullanılıyor, böylece:
     • tek bir Screen Wake Lock sahibi olur (isim çakışması/CDP yok),
     • tam ekran kapanınca çalma devam ediyorsa kilit korunur,
     • çalma duraklatılmış olsa da tam ekran açıkken ekran açık kalır.

   Rozet (`#fp-wake`, tam oynatıcı başlığında):
     • kilit gerçekten alındıysa "Ekran açık" görünür,
     • API yoksa / izin reddedildiyse hiçbir şey gösterilmez (sessiz geç).

   Davranış:
   • `#fullplayer` görünürlüğü MutationObserver ile izlenir (aç/kapa
     animasyonuna ve mevcut fonksiyonlara dokunulmaz).
   • Sekme arka plana geçince tarayıcı kilidi düşürür; sayfa yeniden görünür
     olduğunda tam ekran hâlâ açıksa sessizce yeniden istenir. */

let fpWakeWanted = false;      // tam oynatıcı açık mı?
let fpWakeNote = null;         // izlediğimiz son lock nesnesi (çift dinleyici olmasın)

function fpWakeOpen() {
  const fp = document.getElementById('fullplayer');
  return !!fp && !fp.hidden;
}

function fpWakeCanUse() {
  return !!navigator.wakeLock && typeof requestWakeLock === 'function';
}

/* Rozet: yalnız gerçekten kilit tutulurken görünür. */
function fpWakeBadge(on) {
  const el = document.getElementById('fp-wake');
  if (!el) return;
  if (on) el.hidden = false;
  else el.hidden = true;
}

/* Kilit nesnesi elimizde mi? (03-player.js'teki `wakeLock`) */
function fpWakeHeld() {
  return !!wakeLock && wakeLock.released !== true;
}

/* Kilit durumu DEĞİŞTİĞİNDE (03-player: requestWakeLock/releaseWakeLock)
   rozeti yeniden değerlendir. Bu olmadan şu hata oluyordu: parça hazırlanırken
   ytAudio duraklıyor → setPlaying(false) → releaseWakeLock → kilit düşüyor →
   rozet gizleniyor; ses başlayınca yeni kilit alınsa da rozet bir daha
   gösterilmiyordu ("oynat'a basınca rozet kayboluyor"). */
function fpWakeSync() {
  fpWakeWatch();
  fpWakeBadge(fpWakeOpen() && fpWakeHeld());
}

/* Kilit düşerse (sistem geri aldı / arka plan) rozeti kapat. */
function fpWakeWatch() {
  if (!wakeLock || wakeLock === fpWakeNote) return;
  fpWakeNote = wakeLock;
  const hide = () => { if (!fpWakeHeld()) fpWakeBadge(false); };
  try { wakeLock.addEventListener('release', hide); } catch (e) {}
  try { wakeLock.onrelease = hide; } catch (e) {}
}

/* Tam ekran için kilit iste (mevcut yardımcıyı kullanır). */
function fpWakeAcquire() {
  if (!fpWakeCanUse()) { fpWakeBadge(false); return; }
  if (document.visibilityState !== 'visible') return;   // arka planda anında reddedilir
  if (!fpWakeOpen()) return;
  try {
    const p = requestWakeLock();
    if (p && typeof p.then === 'function') {
      p.then(() => {
        fpWakeWatch();
        fpWakeBadge(fpWakeOpen() && fpWakeHeld());
      }).catch(() => fpWakeBadge(false));
    }
  } catch (e) {
    fpWakeBadge(false);                                 // izin yok: sessizce geç
  }
}

/* Tam ekran kapandı: çalma sürüyorsa kilidi bırakma. */
function fpWakeDrop() {
  fpWakeBadge(false);
  if (!fpWakeCanUse()) return;
  if (state.playing) return;                            // çalarken kilit zaten gerekli
  try { releaseWakeLock(); } catch (e) {}
  fpWakeNote = null;
}

function bindWakeLock() {
  const fp = document.getElementById('fullplayer');

  const sync = () => {
    const open = fpWakeOpen();
    if (open === fpWakeWanted) return;
    fpWakeWanted = open;
    if (open) fpWakeAcquire();
    else fpWakeDrop();
  };

  if (fp && 'MutationObserver' in window) {
    new MutationObserver(sync).observe(fp, { attributes: true, attributeFilter: ['hidden'] });
  }
  fpWakeWanted = fpWakeOpen();
  if (fpWakeWanted) fpWakeAcquire();

  /* Görünür hâle dönüşte kilit düştüyse geri al (duraklatılmış olsa bile). */
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    if (fpWakeWanted || fpWakeOpen()) fpWakeAcquire();
  });

  window.addEventListener('pageshow', () => {
    if (fpWakeWanted || fpWakeOpen()) fpWakeAcquire();
  });

  /* Sayfa kapanırken tam ekran için alınmış kilit varsa bırak. */
  window.addEventListener('pagehide', () => {
    if (!state.playing) fpWakeDrop();
  });
}
