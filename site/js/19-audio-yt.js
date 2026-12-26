/* FadeWave — 19-audio-yt.js
   YouTube sesi için Web Audio ekolayzır (captureStream + AudioWorklet).

   Neden bu yol:
   • createMediaElementSource(), çapraz kaynak (CORS'suz) medyayı SESSİZE
     çevirir ve geri alınamaz — bu yüzden kullanılmıyor.
   • captureStream() elemanın kendi sesini bozmaz: kopya alır, grafiğe verir.
     Grafik sessizse elementin sesini geri açarız (tamamen geri dönülebilir).

   Akış: ytAudio.captureStream() → AudioWorklet (5 bant peaking EQ)
         → gain (ses/sessiz) → destination. Bu sırada element sessize alınır
         (çift ses olmasın). 1.2 sn içinde örnek gelmezse kısıt kabul edilir:
         worklet durdurulur, element sesi geri açılır ve ayar kalıcı kapatılır. */

const YT_EQ_MAX = 12;
const YT_EQ_BANDS = [60, 230, 910, 3600, 14000];
const YT_EQ_PROC = `
class FwEqProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.freqs = [60, 230, 910, 3600, 14000];
    this.gains = [0, 0, 0, 0, 0];
    this.co = this.freqs.map(() => null);
    this.st = this.freqs.map(() => ({ x1: 0, x2: 0, y1: 0, y2: 0 }));
    this.port.onmessage = e => {
      if (e.data && Array.isArray(e.data.gains)) {
        this.gains = e.data.gains.slice(0, this.freqs.length);
        this.recalc();
      }
    };
    this.recalc();
  }
  recalc() {
    const fs = sampleRate, Q = 1.1;
    this.gains.forEach((db, i) => {
      const A = Math.pow(10, (db || 0) / 40);
      const w0 = 2 * Math.PI * this.freqs[i] / fs;
      const alpha = Math.sin(w0) / (2 * Q);
      const cw = Math.cos(w0);
      const a0 = 1 + alpha / A;
      this.co[i] = [
        (1 + alpha * A) / a0, (-2 * cw) / a0, (1 - alpha * A) / a0,
        (-2 * cw) / a0, (1 - alpha / A) / a0
      ];
    });
  }
  process(inputs, outputs) {
    const inp = inputs[0], out = outputs[0];
    if (!inp || !inp.length) return true;
    for (let ch = 0; ch < out.length; ch++) {
      const src = inp[ch] || inp[0];
      const dst = out[ch];
      for (let n = 0; n < dst.length; n++) {
        let x = src[n];
        for (let b = 0; b < this.co.length; b++) {
          const c = this.co[b], s = this.st[b];
          const y = c[0] * x + c[1] * s.x1 + c[2] * s.x2 - c[3] * s.y1 - c[4] * s.y2;
          s.x2 = s.x1; s.x1 = x; s.y2 = s.y1; s.y1 = y;
          x = y;
        }
        dst[n] = x;
      }
    }
    return true;
  }
}
registerProcessor('fw-eq', FwEqProcessor);
`;

let ytEqState = 'off';          // 'off' | 'on' | 'unsupported'
let ytEqNode = null, ytEqSrc = null, ytEqGain = null, ytEqStream = null;
let ytEqProbe = null, ytEqBuf = null, ytEqBusy = false;
let ytEqTuned = false;          // kullanıcı ayarlardan açtı mı?

function ytEqSupported() { return !store.get('ytEqDead', false); }

async function ytEqBuild() {
  if (ytEqNode || !acx) return !!ytEqNode;
  const url = URL.createObjectURL(new Blob([YT_EQ_PROC], { type: 'application/javascript' }));
  try {
    await acx.audioWorklet.addModule(url);
    ytEqNode = new AudioWorkletNode(acx, 'fw-eq', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2] });
    ytEqGain = acx.createGain();
    ytEqProbe = acx.createAnalyser();
    ytEqProbe.fftSize = 1024;
    ytEqBuf = new Float32Array(ytEqProbe.fftSize);
    ytEqNode.connect(ytEqGain);
    ytEqGain.connect(acx.destination);
    ytEqGain.connect(ytEqProbe);
    return true;
  } catch (e) {
    return false;
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }
}

function ytEqPushGains() {
  if (!ytEqNode) return;
  const gains = ytEqNode.port && typeof eqCfg !== 'undefined'
    ? (eqCfg.on ? eqCfg.gains.map(g => clamp(+g || 0, -YT_EQ_MAX, YT_EQ_MAX)) : [0, 0, 0, 0, 0])
    : [0, 0, 0, 0, 0];
  try { ytEqNode.port.postMessage({ gains }); } catch (e) {}
}

function ytEqSyncGain() {
  if (ytEqGain && acx) {
    const v = state.muted ? 0 : clamp(state.volume / 100, 0, 1);
    try { ytEqGain.gain.value = v; } catch (e) {}
  }
  if (ytEqState === 'on') { try { ytAudio.volume = 0; } catch (e) {} }
}

function ytEqRms() {
  if (!ytEqProbe || !ytEqBuf) return 0;
  ytEqProbe.getFloatTimeDomainData(ytEqBuf);
  let sum = 0;
  for (let i = 0; i < ytEqBuf.length; i++) sum += ytEqBuf[i] * ytEqBuf[i];
  return Math.sqrt(sum / ytEqBuf.length);
}

async function ytEqStart() {
  if (ytEqState === 'on' || ytEqBusy || !ytEqSupported()) return;
  if (!ytAudio || !ytAudio.captureStream) { ytEqFail('Bu tarayıcı ses yakalamayı desteklemiyor'); return; }
  if (!ensureAxc() || !acx) return;
  ytEqBusy = true;
  try {
    if (!await ytEqBuild()) { ytEqBusy = false; ytEqFail('Ses işleyicisi yüklenemedi'); return; }
    try { ytEqStream = ytAudio.captureStream(); } catch (e) { ytEqStream = null; }
    if (!ytEqStream || !ytEqStream.getAudioTracks().length) { ytEqBusy = false; ytEqFail('Ses akışı yakalanamadı'); return; }
    ytEqSrc = acx.createMediaStreamSource(ytEqStream);
    ytEqSrc.connect(ytEqNode);
    ytEqPushGains();
    if (acx.state === 'suspended') { try { await acx.resume(); } catch (e) {} }
    try { ytAudio.volume = 0; } catch (e) {}
    ytEqSyncGain();
    ytEqState = 'on';
    ytEqTuned = true;
    ytEqBusy = false;
    ytEqMark();

    /* Sağlık kontrolü: gerçek örnek geliyor mu? Gelmiyorsa çift ses/sessizlik
       riski yok — hemen geri dönülür. */
    let checks = 0;
    const probe = setInterval(() => {
      checks++;
      if (ytEqState !== 'on') { clearInterval(probe); return; }
      if (ytEqRms() > 0.0008) { clearInterval(probe); return; }
      if (checks >= 6) { clearInterval(probe); ytEqFail('Akış tarayıcı tarafından kısıtlanıyor (CORS)'); }
    }, 200);
  } catch (e) {
    ytEqBusy = false;
    ytEqFail('Ekolayzır kurulamadı');
  }
}

function ytEqStop(reason) {
  try { if (ytEqSrc) ytEqSrc.disconnect(); } catch (e) {}
  try { if (ytEqStream) ytEqStream.getTracks().forEach(t => t.stop()); } catch (e) {}
  ytEqSrc = null; ytEqStream = null;
  ytEqState = 'off';
  try { ytAudio.volume = state.muted ? 0 : state.volume / 100; } catch (e) {}
  ytEqMark();
  if (reason) toast(reason);
}

function ytEqFail(msg) {
  ytEqStop();
  ytEqState = 'unsupported';
  store.set('ytEqDead', true);
  ytEqMark();
  console.info('[FadeWave] YouTube EQ devre dışı:', msg);
  toast('YouTube ekolayzırı bu tarayıcıda kullanılamıyor — yerel dosyalarda çalışmaya devam eder', 'err');
}

function ytEqMark() {
  /* Durum metnini EQ panelinde göster (eqStatusText sarmalanır). */
  if (typeof renderEqUi === 'function' && $('#eq-status')) {
    try { renderEqUi(); } catch (e) {}
  }
}

/* --- Mevcut EQ API'sine bağlanma (kod değiştirmeden) --- */
function bindYtEq() {
  if (!ytAudio) return;

  /* CORS'lu akışlarda captureStream'in örnek üretme şansı yüksektir. */
  try { ytAudio.crossOrigin = 'anonymous'; } catch (e) {}

  const baseEqStatus = eqStatusText;
  eqStatusText = function () {
    let s = baseEqStatus();
    if (ytEqState === 'on') s += ' · YouTube dahil';
    else if (ytEqState === 'unsupported') s += ' · YouTube kısıtlı';
    return s;
  };

  const baseApplyEq = applyEq;
  applyEq = function () {
    baseApplyEq.apply(this, arguments);
    ytEqPushGains();
    ytEqSyncGain();
  };

  const baseSetVolume = setVolume;
  setVolume = function (v, save) {
    baseSetVolume(v, save);
    ytEqSyncGain();
  };

  const baseSetMuted = setMuted;
  setMuted = function (on) {
    baseSetMuted(on);
    ytEqSyncGain();
  };

  /* Yalnız YouTube akışı çalarken devreye gir. */
  ytAudio.addEventListener('play', () => {
    if (!ytEqSupported()) return;
    if (!eqCfg.on) return;
    ytEqStart();
  });
  ytAudio.addEventListener('emptied', () => { if (ytEqState === 'on') ytEqSyncGain(); });

  /* Ayarlar → Oynatma: YouTube EQ anahtarı */
  const box = $('#eq-yt');
  if (box) {
    box.addEventListener('click', e => {
      const b = e.target.closest('[data-ytq]');
      if (!b) return;
      if (b.dataset.ytq === 'off') {
        store.set('ytEqDead', true);
        ytEqStop('YouTube ekolayzırı kapatıldı');
      } else {
        store.del('ytEqDead');
        ytEqState = 'off';
        toast('YouTube ekolayzırı açıldı — akış başlayınca devreye girer');
        if (!ytAudio.paused) ytEqStart();
      }
      ytEqRenderYtUi();
    });
  }
  ytEqRenderYtUi();
}

function ytEqRenderYtUi() {
  const box = $('#eq-yt');
  if (!box) return;
  const on = ytEqSupported();
  $$('#eq-yt .chip').forEach(c => c.classList.toggle('is-active',
    (c.dataset.ytq === 'on') === on));
}

bindYtEq();
