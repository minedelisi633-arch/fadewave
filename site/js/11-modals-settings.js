/* FadeWave — 11-modals-settings.js
   modallar, onay penceresi, ayarlar, EQ, crossfade, görselleştirici
   app.js'ten bölündü; dosya sırası index.html'deki script sırasıdır (paylaşılan global kapsam). */

/* ------------------------------ 13. Modallar ---------------------------- */
/* Modal kapanışı: kısa çıkış animasyonu bitince gizle. Hareket azaltma
   tercihinde beklemeden kapanır. Açılış anında bekleyen kapanış iptal edilir
   (hızlı aç/kapa modalın kaybolmasına yol açmasın). */
const REDUCE_MOTION = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
/* --- Erişilebilirlik: odak tuzağı (focus trap) + odak iadesi ---------------
   Modal açıkken Tab / Shift+Tab yalnız modal içinde dolaşır; modal kapanınca
   odak onu açan öğeye döner. role=dialog + aria-modal, ekran okuyucuya arka
   planın etkin olmadığını bildirir. Tüm modallar openModal/hideModal'dan
   geçtiği için tek yerden uygulanır. */
const FOCUS_SEL = 'a[href],area[href],button:not([disabled]),input:not([disabled]),' +
  'select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

function modalFocusables(m) {
  return Array.from(m.querySelectorAll(FOCUS_SEL))
    .filter(el => el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden');
}
function topModal() {
  const open = Array.from(document.querySelectorAll('.modal:not([hidden])'));
  return open.length ? open[open.length - 1] : null;
}
function trapModalFocus(e) {
  if (e.key !== 'Tab') return;
  const m = topModal();
  if (!m) return;
  const f = modalFocusables(m);
  if (!f.length) { e.preventDefault(); return; }
  const first = f[0], last = f[f.length - 1], active = document.activeElement;
  if (!m.contains(active)) { e.preventDefault(); first.focus(); return; }
  if (e.shiftKey && active === first) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && active === last) { e.preventDefault(); first.focus(); }
}
document.addEventListener('keydown', trapModalFocus, true);

function restoreModalFocus(m) {
  const el = m && m._returnFocus;
  if (m) m._returnFocus = null;
  if (!el || !el.isConnected) return;
  try { el.focus({ preventScroll: true }); } catch (e) {}
}

function hideModal(el) {
  if (!el || el.hidden) return;
  clearTimeout(el._closeTimer);
  if (REDUCE_MOTION()) {
    el.classList.remove('is-closing'); el.hidden = true; restoreModalFocus(el);
    if (typeof fwGuardSync === 'function') fwGuardSync();
    return;
  }
  el.classList.add('is-closing');
  if (typeof fwGuardSync === 'function') fwGuardSync();   // kapanış animasyonu sürerken "kapalı" sayılır
  el._closeTimer = setTimeout(() => {
    el.classList.remove('is-closing');
    el.hidden = true;
    restoreModalFocus(el);
  }, 150);
}
function openModal(id) {
  const m = $('#' + id);
  if (!m) return;
  clearTimeout(m._closeTimer);
  m.classList.remove('is-closing');
  if (!m.hasAttribute('role')) m.setAttribute('role', 'dialog');
  m.setAttribute('aria-modal', 'true');
  if (!m._returnFocus || !m._returnFocus.isConnected) m._returnFocus = document.activeElement;
  m.hidden = false;
  document.body.style.overflow = 'hidden';
  if (typeof fwGuardSync === 'function') fwGuardSync();   // Android geri tuşu bekçisi
  /* İlk odağı modalın içine taşı (görünür odaklanabilir yoksa modala). */
  setTimeout(() => {
    if (m.hidden || m.contains(document.activeElement)) return;
    const f = modalFocusables(m);
    try { (f[0] || m).focus({ preventScroll: true }); } catch (e) {}
  }, 40);
}
/* Sayfa kaydırmasını yalnız hiçbir kaplama kalmadıysa geri aç:
   tam oynatıcı açıkken modal kapatmak arka sayfayı kaydırılır bırakıyordu. */
function releaseScrollLock() {
  if (document.querySelector('.modal:not([hidden])')) return;
  if (typeof fpOpen !== 'undefined' && fpOpen) return;
  document.body.style.overflow = '';
}
function closeModal(id) { hideModal($('#' + id)); releaseScrollLock(); }

/* --- Uygulama içi onay penceresi (native confirm KALDIRILDI) -------------
   Tema değişkenlerini kullanır → OLED/Neon/Sakura hepsinde aynı dil.
   Kullanım: confirmDialog({ title, text, ok }).then(ok => { if (ok) ... }) */
let confirmResolve = null;
function confirmClose(ok) {
  const r = confirmResolve;
  confirmResolve = null;
  const m = $('#confirm-modal');
  if (m && !m.hidden) { hideModal(m); document.body.style.overflow = ''; }
  if (r) r(!!ok);
}
function confirmDialog(opts) {
  const o = typeof opts === 'string' ? { text: opts } : (opts || {});
  return new Promise(resolve => {
    if (confirmResolve) confirmClose(false);            // önceki istek iptal
    if (!$('#confirm-modal')) { resolve(false); return; }
    confirmResolve = resolve;
    $('#confirm-title').textContent = o.title || 'Emin misin?';
    $('#confirm-text').textContent = o.text || '';
    const ok = $('#confirm-ok');
    ok.textContent = o.ok || 'Sil';
    ok.classList.toggle('danger', o.danger !== false);
    const no = $('#confirm-cancel');
    if (no) no.textContent = o.cancel || 'Vazgeç';
    $('#confirm-icon').innerHTML = `<i data-lucide="${o.icon || 'alert-triangle'}"></i>`;
    icons();
    openModal('confirm-modal');
    setTimeout(() => { try { ok.focus({ preventScroll: true }); } catch (e) {} }, 40);
  });
}
function bindConfirm() {
  if (!$('#confirm-modal')) return;
  $('#confirm-ok').addEventListener('click', () => confirmClose(true));
  $('#confirm-cancel').addEventListener('click', () => confirmClose(false));
  $('#confirm-modal').addEventListener('click', e => {
    if (e.target.id === 'confirm-modal') confirmClose(false);
  });
  /* yakalama fazı: genel Esc/Enter işleyicilerinden önce burada karara bağlanır */
  document.addEventListener('keydown', e => {
    const m = $('#confirm-modal');
    if (!m || m.hidden) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); confirmClose(false); }
    else if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); confirmClose(true); }
  }, true);
}
function openConnect() {
  openModal('connect-modal');
  renderDevices();
  if (connRole === 'host' && peer && !peer.destroyed) {   // ana cihaz zaten dinliyordur
    return;
  }
  if (connRole === 'guest' && conn && conn.open) return;  // kumanda zaten bağlı
  if (connectMode === 'guest') {
    if (!conn || !conn.open) connectAsGuest($('#guest-pin').value);
  } else {
    showConnectMode('host');
    if (!peer || peer.destroyed) startHost();             // yeni PIN + QR + dinleme
  }
}
document.addEventListener('click', e => {
  const c = e.target.closest('[data-close]');
  if (c) closeModal(c.dataset.close);
  if (e.target.classList && e.target.classList.contains('modal')) hideModal(e.target);
});
document.addEventListener('keydown', e => { if (e.key === 'Escape') $$('.modal').forEach(m => { if (!m.hidden) hideModal(m); }); });

/* ------------------------------ 14. Ayarlar ----------------------------- */
function bindSettings() {
  bindSettingsTabs();
  bindThemeBuilder();
  bindBg();
  showSettingsTab(store.get('setTab', 'look'));
  $('#btn-settings').addEventListener('click', () => openSettings());
  $('#btn-settings-side').addEventListener('click', () => { closeSidebar(); openSettings(); });
  $('#btn-toggle-key').addEventListener('click', () => {
    const inp = $('#api-key');
    const show = inp.type === 'password';
    inp.type = show ? 'text' : 'password';
    $('#btn-toggle-key').innerHTML = `<i data-lucide="${show ? 'eye-off' : 'eye'}"></i>`;
    icons();
  });
  $('#btn-save-key').addEventListener('click', () => {
    if (!saveKey($('#api-key').value)) return;
    closeModal('settings-modal');
  });
  $('#btn-clear-key').addEventListener('click', () => {
    store.del('ytKey');
    $('#api-key').value = '';
    onbDismissed = false;              // anahtar kalktıysa rehber geri gelsin
    updateKeyOnboarding();
    toast('Anahtar kaldırıldı');
  });

  /* --- Onboarding rehberi (anahtar yokken görünür) --- */
  $('#btn-onb-save').addEventListener('click', () => saveKey($('#onb-key').value, true));
  $('#onb-key').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); saveKey($('#onb-key').value, true); } });
  $('#btn-onb-settings').addEventListener('click', () => openSettings());
  $('#onb-close').addEventListener('click', () => { onbDismissed = true; updateKeyOnboarding(); });
}

/* API anahtarı: tek giriş noktası — localStorage'a yazar, rehberi gizler, aramayı tazeler */
function saveKey(raw, fromOnboarding) {
  const v = String(raw || '').trim();
  if (!v) { toast('Anahtar boş', 'err'); return false; }
  store.set('ytKey', v);                       // fw.ytKey — her açılışta okunur
  $('#api-key').value = v;
  $('#onb-key').value = '';
  updateKeyOnboarding();
  toast('API anahtarı kaydedildi — arama hazır');
  if (fromOnboarding && state.query) runSearch(state.query);
  return true;
}

let onbDismissed = false;   // kullanıcının rehberi "gizle" ile kapatması (yalnızca oturum)
function updateKeyOnboarding() {
  const box = $('#key-onboarding');
  if (box) box.hidden = !!getKey() || onbDismissed;
}

/* ---------------------------- Ekolayzır ----------------------------- */
/* 5 bantlı (lowshelf / peaking×3 / highshelf) Web Audio ekolayzır.
   Yalnız yerel dosyalar (#audio-player) üzerinden geçer — YouTube iframe
   sesi tarayıcı kısıtı nedeniyle parent sayfadan şekillendirilemez. */
const EQ_FREQS = [60, 230, 910, 3600, 14000];
const EQ_LABELS = ['60 Hz', '230 Hz', '910 Hz', '3.6 kHz', '14 kHz'];
const EQ_PRESETS = {
  flat: [0, 0, 0, 0, 0],
  pop: [-1, 3, 4, 3, -1],
  rock: [5, 3, 0, 3, 5],
  jazz: [4, 2, 0, 2, 4],
  electronic: [6, 4, 0, 2, 5],
  bass: [8, 5, 1, 0, 0],
  vocal: [-2, -1, 4, 5, 2]
};
const EQ_NAMES = { flat: 'Düz', pop: 'Pop', rock: 'Rock', jazz: 'Caz', electronic: 'Elektronik', bass: 'Bass Güçlendir', vocal: 'Vokal', custom: 'Özel' };
const eqCfg = { on: true, preset: 'flat', gains: [0, 0, 0, 0, 0] };
let acx = null, eqChain = null, xfGain = null;   // xfGain: crossfade ses düğümü
let eqGainMissing = false;                        // kurulum bir kez başarısız olduysa tekrar denenmez

function loadEqCfg() {
  const s = store.get('eq', null);
  if (s && Array.isArray(s.gains) && s.gains.length === EQ_FREQS.length) {
    eqCfg.on = s.on !== false;
    eqCfg.preset = typeof s.preset === 'string' ? s.preset : 'flat';
    eqCfg.gains = s.gains.map(g => clamp(+g || 0, -12, 12));
  }
}
function saveEqCfg() { store.set('eq', { on: eqCfg.on, preset: eqCfg.preset, gains: eqCfg.gains }); }

function ensureEq() {
  if (!audio || eqChain || eqGainMissing) return;
  /* Bağlam YouTube analizörü tarafından önceden kurulmuş olabilir: o zaman
     yalnız EQ zinciri eklenir (ikinci createMediaElementSource hata verir). */
  if (!ensureAxc() || !acx) return;
  try {
    const src = acx.createMediaElementSource(audio);
    eqChain = EQ_FREQS.map((f, i) => {
      const b = acx.createBiquadFilter();
      b.type = i === 0 ? 'lowshelf' : (i === EQ_FREQS.length - 1 ? 'highshelf' : 'peaking');
      b.frequency.value = f;
      b.Q.value = 1.1;
      b.gain.value = eqCfg.on ? eqCfg.gains[i] : 0;
      return b;
    });
    /* Zincir: src → xfGain (crossfade) → bantlar → çıkış.
       xfGain sayesinde EQ açıkken de crossfade kayıpsız çalışır. */
    xfGain = acx.createGain();
    xfGain.gain.value = 1;
    src.connect(xfGain);
    eqChain.reduce((prev, cur) => { prev.connect(cur); return cur; }, xfGain);
    eqChain[eqChain.length - 1].connect(acx.destination);
  } catch (e) { eqChain = null; eqGainMissing = true; }
}

function applyEq() {
  ensureEq();                               // grafik henüz yoksa (ayarlar etkileşimi bir jesttir) hemen kur
  if (!eqChain) return;
  if (acx && acx.state === 'suspended') acx.resume().catch(() => {});
  eqChain.forEach((b, i) => { b.gain.value = eqCfg.on ? eqCfg.gains[i] : 0; });
}

async function resumeEq() {
  ensureEq();
  if (acx && acx.state === 'suspended') { try { await acx.resume(); } catch (e) {} }
}

function eqStatusText() {
  if (!eqCfg.on) return 'Kapalı';
  return `Açık · ${EQ_NAMES[eqCfg.preset] || 'Özel'} · yerel dosyalarda geçerli`;
}

function renderEqUi() {
  const on = $('#eq-on');
  if (!on) return;
  on.classList.toggle('is-active', eqCfg.on);
  on.setAttribute('aria-pressed', String(eqCfg.on));
  on.querySelector('span').textContent = eqCfg.on ? 'Açık' : 'Kapalı';
  $('#eq-status').textContent = eqStatusText();
  $$('#eq-presets .chip').forEach(c => c.classList.toggle('is-active', c.dataset.eqp === eqCfg.preset));
  $$('#eq-bands input').forEach((inp, i) => { inp.value = eqCfg.gains[i]; });
  $$('#eq-bands .eq-val').forEach((b, i) => { b.textContent = (eqCfg.gains[i] > 0 ? '+' : '') + eqCfg.gains[i]; });
}

function bindEq() {
  loadEqCfg();
  const box = $('#eq-bands');
  if (box) {
    box.innerHTML = EQ_FREQS.map((f, i) => `<div class="eq-band">
        <span class="eq-freq">${EQ_LABELS[i]}</span>
        <input type="range" min="-12" max="12" step="1" value="0" data-eqi="${i}" aria-label="${EQ_LABELS[i]} kazancı" />
        <b class="eq-val">0</b>
      </div>`).join('');
  }
  renderEqUi();
  $('#eq-on').addEventListener('click', () => {
    eqCfg.on = !eqCfg.on; saveEqCfg(); renderEqUi(); applyEq(); resumeEq();
  });
  $('#eq-presets').addEventListener('click', e => {
    const c = e.target.closest('[data-eqp]');
    if (!c) return;
    eqCfg.preset = c.dataset.eqp;
    eqCfg.gains = (EQ_PRESETS[eqCfg.preset] || EQ_PRESETS.flat).slice();
    eqCfg.on = true;
    saveEqCfg(); renderEqUi(); applyEq(); resumeEq();
  });
  $('#eq-bands').addEventListener('input', e => {
    const inp = e.target.closest('input[data-eqi]');
    if (!inp) return;
    const i = +inp.dataset.eqi;
    eqCfg.gains[i] = clamp(+inp.value, -12, 12);
    eqCfg.preset = 'custom';
    const val = inp.parentElement.querySelector('.eq-val');
    if (val) val.textContent = (eqCfg.gains[i] > 0 ? '+' : '') + eqCfg.gains[i];
    $$('#eq-presets .chip').forEach(c => c.classList.remove('is-active'));
    $('#eq-status').textContent = eqStatusText();
    saveEqCfg(); applyEq(); resumeEq();
  });
}

/* ---------------- Akıllı crossfade (2–5 sn) + görselleştirici -------------
   Crossfade iki aşamalıdır: parçanın son N saniyesinde ses eşit güçle
   sıfıra iner (fade-out), yeni parça yumuşak bir girişle (fade-in) başlar.
   Hacim yazımı yalnız AKTİF <audio> elemanına yapılır → layout okuma yok,
   dolayısıyla kare bütçesine ek yük bindirmez. */
const xfCfg = { on: true, sec: 3 };
function loadXfCfg() {
  const s = store.get('xf', null);
  if (s && typeof s === 'object') {
    xfCfg.on = s.on !== false;
    xfCfg.sec = clamp(+s.sec || 3, 2, 5);
  }
}
function saveXfCfg() { store.set('xf', { on: xfCfg.on, sec: xfCfg.sec }); }

let xfTimer = 0, xfLvl = 1, xfArmed = '';
function xfActiveEl() {
  const t = current();
  return (t && t.source !== 'local' && ytSes.active) ? ytAudio : audio;
}
function xfApply() {
  const base = state.muted ? 0 : state.volume / 100;
  const el = xfActiveEl();
  try { el.volume = Math.max(0, Math.min(1, base * xfLvl)); } catch (e) {}
  /* EQ grafiği açıksa eleman sesi devre dışı kalabilir → kazanç düğümü de
     aynı eğriyle ayarlanır (p² eğrisi de yumuşak bir fade'dir). */
  if (el === audio && xfGain) { try { xfGain.gain.value = Math.max(0.0001, xfLvl); } catch (e) {} }
}
function xfStop() { if (xfTimer) { clearInterval(xfTimer); xfTimer = 0; } }
function xfRamp(to, ms, done) {
  if (!xfCfg.on && to < 1) { xfLvl = to; xfApply(); if (done) done(); return; }
  xfStop();
  const from = xfLvl, t0 = performance.now(), dur = Math.max(1, ms);
  const step = () => {
    const k = Math.min(1, (performance.now() - t0) / dur);
    xfLvl = from + (to - from) * k;
    xfApply();
    if (k >= 1) { xfStop(); if (done) done(); }
  };
  xfTimer = setInterval(step, 66);   // ~15 Hz: ses için fazlasıyla yeterli
  step();
}
function xfReset() { xfStop(); xfLvl = 1; xfArmed = ''; }
/* Kare döngüsünden seyrek çağrılır (≈8/sn) — ucuz iki sayı karşılaştırması */
function xfCheck() {
  if (!xfCfg.on || !state.playing) return;
  const t = current();
  if (!t) return;
  const dur = ui.dur || getDuration();
  if (!dur || dur < xfCfg.sec + 3) return;
  const left = dur - uiNow();
  if (left > xfCfg.sec + 0.6) {
    if (xfArmed && xfLvl < 1) { xfArmed = ''; xfRamp(1, 260); }  // geri sarıldı/atlandı
    return;
  }
  if (xfArmed === t.key) return;
  xfArmed = t.key;
  xfRamp(0, xfCfg.sec * 1000);
}

/* --- Canvas görselleştirici (GERÇEK spektrum) ---------------------------
   Veri kaynağı iki tanedir ve ikisi de gerçek ses örneğidir:
     • #audio-player (yerel/indirilen dosyalar) → EQ zincirinin sonundaki
       AnalyserNode (grafik zaten kurulu; ayrıca çıkış yolu değişmez),
     • #yt-audio (YouTube akışı) → yalnızca CORS'lu (crossOrigin='anonymous')
       akışlarda kurulan ayrı kaynak+analyser düğümü.
   Çapraz kaynak ve CORS'suz medya tarayıcı tarafından okunamaz; o durumda
   SAHTE animasyon çizilmez, yalnızca sakin bir taban çizgisi kalır.
   Çizim yalnız panel görünürken döner; gizliyken rAF tamamen durur. */
let vizAnalyser = null, vizRaf = 0, vizCanvas = null, vizCtx2d = null;
let vizData = null, vizWave = null, vizLastPaint = 0;
let vizYtAnalyser = null, vizYtDead = false;
let vizCfg = store.get('viz', true) !== false;
const VIZ_BARS = 48;
const vizBands = new Float32Array(VIZ_BARS);      // yumuşatılmış genlik
const vizPeaks = new Float32Array(VIZ_BARS);      // tepe tutucu (peak-hold)
const vizRaw = new Float32Array(VIZ_BARS);        // bu karenin ham (eğimli) gücü
let vizEnergy = 0;                                 // 0..1 ortalama enerji
/* Ortak tepe referansı: barlar bu değere göre ölçeklenir. Ses yükselince
   hemen yukarı çıkar, düşünce yavaş iner (~5 sn). Sabit bir çarpan yerine
   referans kullanmak, yüksek sesli masterlarda tüm barların tepeye yapışıp
   dolmasını engeller; bantların birbirine oranı (bas/tiz farkı) korunur. */
let vizRef = 0.08;
let vizCss1 = '#22d3ee', vizCss2 = '#8b5cf6', vizCssAt = 0;
let vizGrad = null, vizGradKey = '';

/* Web Audio bağlamı: tek bağlam, iki tüketici (EQ zinciri + yt analyser) */
function ensureAxc() {
  if (acx) return true;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return false;
  try { acx = new AC(); } catch (e) { return false; }
  return true;
}

/* #audio-player'ın analiz düğümü (EQ zincirinin sonuna eklenir) */
function vizEnsureAnalyser() {
  if (vizAnalyser) return true;
  ensureEq();
  if (!acx || !eqChain) return false;
  if (acx.state !== 'running') { try { acx.resume(); } catch (e) {} }
  try {
    const a = acx.createAnalyser();
    a.fftSize = 512;
    a.smoothingTimeConstant = 0.72;
    eqChain[eqChain.length - 1].connect(a);   // dinleyici dal: çıkış yolu değişmez
    vizAnalyser = a;
    if (!vizData) vizData = new Uint8Array(a.frequencyBinCount);
    return true;
  } catch (e) { return false; }
}

/* YouTube sesini analiz et: YALNIZ crossOrigin='anonymous' iken.
   CORS'suz bir elemanı MediaElementSource'a bağlamak Chromium'da çıkışı
   sessize alır; bu yüzden burada kapı sıkıdır. */
function vizAttachYt() {
  if (vizYtAnalyser) return true;
  if (vizYtDead || !ytAudio) return false;
  if (ytAudio.getAttribute('crossorigin') !== 'anonymous') return false;
  if (!ensureAxc()) return false;
  if (acx.state !== 'running') { try { acx.resume(); } catch (e) {} }
  try {
    const src = acx.createMediaElementSource(ytAudio);
    const a = acx.createAnalyser();
    a.fftSize = 512;
    a.smoothingTimeConstant = 0.72;
    src.connect(a);
    a.connect(acx.destination);              // ses yolu: eleman → analyser → çıkış
    vizYtAnalyser = a;
    if (!vizData) vizData = new Uint8Array(a.frequencyBinCount);
    return true;
  } catch (e) { vizYtDead = true; return false; }
}

/* Etkin oynatıcının gerçek analiz düğümü (yoksa null → taban çizgisi) */
function vizLiveAnalyser() {
  const t = current();
  const useYt = !!(ytSes.active && (!t || t.source !== 'local'));
  if (useYt) {
    if (!ytAudio || ytAudio.paused || ytAudio.readyState < 2) return null;
    return vizAttachYt() ? vizYtAnalyser : null;
  }
  if (audio.paused || audio.readyState < 2) return null;
  return vizEnsureAnalyser() && vizAnalyser ? vizAnalyser : null;
}

function vizResize() {
  if (!vizCanvas) return false;
  const w = vizCanvas.clientWidth | 0, h = vizCanvas.clientHeight | 0;
  if (!w || !h) return false;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  if (vizCanvas.width !== (w * dpr | 0) || vizCanvas.height !== (h * dpr | 0)) {
    vizCanvas.width = w * dpr | 0;
    vizCanvas.height = h * dpr | 0;
  }
  return true;
}

/* Tema renkleri: her 2 sn'de bir tazelenir (kare başına getComputedStyle yok) */
function vizColors(ts) {
  if (ts - vizCssAt < 2000) return;
  vizCssAt = ts;
  const cs = getComputedStyle(document.documentElement);
  vizCss1 = cs.getPropertyValue('--accent-2').trim() || '#22d3ee';
  vizCss2 = cs.getPropertyValue('--accent').trim() || '#8b5cf6';
}

/* Spektrum çubukları: logaritmik bantlar.
   Üç katman birlikte çalışır:
     1) bant gücü RMS ile okunur (tepe değil) → barlar zıplamaz, oturaklı olur,
     2) frekans eğimi telafi edilir → bas ve tiz aynı görsel ağırlıkta değil,
        bas güçlü/tiz ince kalır (fark net görünür),
     3) ortak tepe referansı + yumuşak sıkıştırma → yüksek sesli parçada bile
        barlar 1.0'a yapışmaz, tepe çizgisi için yer kalır. */
function vizBandsFrom(analyser) {
  const n = analyser.frequencyBinCount;
  if (!vizData || vizData.length !== n) vizData = new Uint8Array(n);
  analyser.getByteFrequencyData(vizData);
  const top = Math.max(8, Math.floor(n * 0.78));   // tiz uçta boş bantlar var
  const sr = (analyser.context && analyser.context.sampleRate) || 44100;
  const binHz = sr / (analyser.fftSize || 512);
  let peak = 0;
  for (let i = 0; i < VIZ_BARS; i++) {
    const a = Math.floor(Math.pow(i / VIZ_BARS, 1.55) * top);
    const b = Math.max(a + 1, Math.floor(Math.pow((i + 1) / VIZ_BARS, 1.55) * top));
    /* RMS: banttaki ortalama güç (byte/255)² */
    let acc = 0;
    for (let j = a; j < b; j++) { const v = vizData[j] * (1 / 255); acc += v * v; }
    let v = Math.sqrt(acc / (b - a));
    /* Frekans eğimi: spektrum doğal olarak oktav başına düşer. Telafi
       edilmezse tiz barlar dipte kalır ve bas/tiz ayrımı görünmez. */
    const fHz = Math.max(40, ((a + b) / 2) * binHz);
    v *= clamp(Math.pow(fHz / 260, 0.33), 0.92, 3.0);
    /* Gürültü tabanı: sessizlikte barlar tamamen sıfırlansın */
    v = Math.max(0, v - 0.012);
    vizRaw[i] = v;
    if (v > peak) peak = v;
  }
  /* Referans: ani yükselişte hemen takip eder (taşma yok), düşüşte yavaş
     iner (kısık bölümler gerçekten daha alçak görünür → dinamik aralık). */
  vizRef = peak > vizRef ? peak : vizRef * 0.9945 + peak * 0.0055;
  if (vizRef < 0.05) vizRef = 0.05;
  const inv = 1 / vizRef;
  /* Mutlak seviye payı: kısık bir bölüm, referans ona uysa bile tam boya
     çıkmaz — "sessiz intro / yüksek chorus" farkı kalıcı olarak görünür. */
  const abs = clamp(0.55 + 0.45 * Math.min(1, peak * 1.15), 0.55, 1);
  let sum = 0;
  for (let i = 0; i < VIZ_BARS; i++) {
    /* Yumuşak sıkıştırma: oran 1.0 → 0.85; yalnız gerçek ataklar 1'e yaklaşır */
    const target = (1 - Math.exp(-1.9 * Math.min(2.2, vizRaw[i] * inv))) * abs;
    const cur = vizBands[i];
    /* hızlı atak, çabuk bırakma: seviye düşünce bar hemen kısalır */
    vizBands[i] = target > cur ? cur + (target - cur) * 0.62 : cur * 0.80 + target * 0.20;
    if (vizBands[i] > vizPeaks[i]) vizPeaks[i] = vizBands[i];
    else vizPeaks[i] = Math.max(0, vizPeaks[i] - 0.01);
    sum += vizBands[i];
  }
  vizEnergy = sum / VIZ_BARS;
}

function vizDraw(ts) {
  const c = vizCtx2d, W = vizCanvas.width, H = vizCanvas.height;
  if (!c || !W || !H) return;
  vizColors(ts);
  c.clearRect(0, 0, W, H);
  const live = vizLiveAnalyser();
  if (live) vizBandsFrom(live);
  else {
    /* Gerçek veri yok (duraklatıldı / CORS'suz akış): sönümle, sahte üretme */
    for (let i = 0; i < VIZ_BARS; i++) {
      vizBands[i] *= 0.9;
      vizRaw[i] *= 0.9;
      vizPeaks[i] = Math.max(0, vizPeaks[i] - 0.012);
      if (vizBands[i] < 0.002) vizBands[i] = 0;
    }
    vizRef = Math.max(0.05, vizRef * 0.94);
    vizEnergy *= 0.9;
  }
  const n = VIZ_BARS, mid = (n - 1) / 2;
  const slot = W / n, gap = Math.max(1, slot * 0.26), bw = slot - gap;
  const baseH = Math.max(2, H * 0.045);
  /* Renk/ölçü sabitse eğim her karede yeniden kurulmasın */
  const gkey = vizCss1 + vizCss2 + ':' + W + 'x' + H;
  if (!vizGrad || vizGradKey !== gkey) {
    vizGrad = c.createLinearGradient(0, H, 0, 0);
    vizGrad.addColorStop(0, vizCss2);
    vizGrad.addColorStop(1, vizCss1);
    vizGradKey = gkey;
  }
  c.fillStyle = vizGrad;
  for (let i = 0; i < n; i++) {
    /* bas merkezde: aynalı dizilim (0 → orta) */
    const k = Math.round(Math.abs(i - mid));
    const v = vizBands[k];
    const bh = Math.max(baseH, v * H * 0.92);
    const x = i * slot + gap / 2;
    const r = Math.min(bw / 2, 4 * (W / 900) + 1.5);
    c.globalAlpha = 0.35 + 0.65 * Math.min(1, v * 2.2);
    c.beginPath();
    if (c.roundRect) c.roundRect(x, H - bh, bw, bh, r);
    else c.rect(x, H - bh, bw, bh);
    c.fill();
    /* tepe tutucu: ince parlak çizgi */
    if (vizPeaks[k] > 0.02) {
      const py = Math.max(0, H - Math.max(baseH, vizPeaks[k] * H * 0.92) - 3 * (H / 60));
      c.globalAlpha = 0.9;
      c.fillRect(x, py, bw, Math.max(1.5, H * 0.03));
    }
  }
  c.globalAlpha = 1;
}

function vizStart() {
  if (!vizCfg) return;
  /* Söz paneli sahneyi devraldıysa canvas görünmüyor → çizim döngüsü kurulmaz */
  if (fpLyr.open) return;
  vizCanvas = $('#viz');
  if (!vizCanvas || vizRaf) return;
  vizCtx2d = vizCanvas.getContext('2d');
  if (!vizCtx2d) return;
  vizCssAt = 0;
  const loop = ts => {
    vizRaf = requestAnimationFrame(loop);
    /* Tam oynatıcı kapalıyken veya sekme/ekran arka plandayken döngü
       TAMAMEN durur (kare üretilmez, tek okuma bile yapılmaz). */
    const fpEl = $('#fullplayer');
    if (!fpEl || fpEl.hidden || document.hidden) { vizStop(); return; }
    /* ~31 fps: spektrum çubukları için akıcı, tablette belirgin daha az
       raster/CPU (42 fps'te kazanç yok, maliyet var). */
    /* Duraklatılmış + sönmüş spektrumda 31 fps anlamsız: panel açık kalsa
       da kare üretimi 4 fps'e iner (pil/CPU). */
    const idle = vizEnergy < 0.004 && !vizLiveAnalyser();
    if (ts - vizLastPaint < (idle ? 240 : 32)) return;
    vizLastPaint = ts;
    if (!vizResize()) return;
    vizDraw(ts);
  };
  vizRaf = requestAnimationFrame(loop);
}
function vizStop() {
  if (vizRaf) { cancelAnimationFrame(vizRaf); vizRaf = 0; }
  /* Analiz düğümleri KORUNUR (grafiğe yeniden bağlanmaz → sızıntı yok,
     MediaElementSource ikinci kez kurulamaz); yalnız çizim döngüsü durur. */
}

function syncAudioFxUi() {
  $$('#ap-xf .chip').forEach(c => c.classList.toggle('is-active',
    (c.dataset.xf === 'off' && !xfCfg.on) ||
    (c.dataset.xf !== 'off' && xfCfg.on && +c.dataset.xf === xfCfg.sec)));
  $$('#ap-viz .chip').forEach(c => c.classList.toggle('is-active',
    (c.dataset.viz === 'on') === !!vizCfg));
}
function bindAudioFx() {
  loadXfCfg();
  syncAudioFxUi();
  const xf = $('#ap-xf');
  if (xf) xf.addEventListener('click', e => {
    const b = e.target.closest('[data-xf]');
    if (!b) return;
    if (b.dataset.xf === 'off') xfCfg.on = false;
    else { xfCfg.on = true; xfCfg.sec = clamp(+b.dataset.xf || 3, 2, 5); }
    saveXfCfg(); xfReset(); xfApply(); syncAudioFxUi();
    toast(xfCfg.on ? `Crossfade açık · ${xfCfg.sec} sn` : 'Crossfade kapalı');
  });
  /* Sekme arka plana geçince görselleştirici rAF zinciri kesilir; geri
     dönüşte yalnız sahne görünürse yeniden başlar. */
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { vizStop(); return; }
    const fpEl = $('#fullplayer');
    if (vizCfg && fpEl && !fpEl.hidden && !fpLyr.open) vizStart();
  });
  const viz = $('#ap-viz');
  if (viz) viz.addEventListener('click', e => {
    const b = e.target.closest('[data-viz]');
    if (!b) return;
    vizCfg = b.dataset.viz === 'on';
    store.set('viz', vizCfg);
    syncAudioFxUi();
    if (vizCfg && !$('#fullplayer').hidden) vizStart(); else vizStop();
  });
}

function openSettings(tab) {
  $('#api-key').value = getKey();
  showSettingsTab(tab || store.get('setTab', 'look'));
  openModal('settings-modal');
  icons();
}

