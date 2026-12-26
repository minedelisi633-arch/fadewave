/* FadeWave — 18-extras.js
   1) Uyku zamanlayıcısı (yumuşak fade-out ile)
   2) Geri al (undo) toast'ı — yıkıcı işlemler için anlık geri dönüş
   3) M3U / CSV dışa aktarma, Apple Music XML içe aktarma */

/* ======================== 1. Uyku zamanlayıcısı ======================== */
const sleepCfg = { mode: 'off', endsAt: 0, atEnd: false };
let sleepTick = 0;

function sleepActiveEl() {
  const t = current();
  return (t && t.source !== 'local' && (typeof ytSes !== 'undefined' && ytSes && ytSes.active)) ? ytAudio : audio;
}

function sleepRemain() {
  if (!sleepCfg.endsAt) return 0;
  return Math.max(0, Math.round((sleepCfg.endsAt - Date.now()) / 1000));
}

function sleepRender() {
  const out = $('#sleep-state');
  const on = sleepCfg.mode !== 'off';
  $$('#sleep-row .chip').forEach(c => c.classList.toggle('is-active', c.dataset.sleep === sleepCfg.mode));
  if (out) {
    out.classList.toggle('is-on', on);
    if (!on) out.textContent = 'Kapalı — süre seçince çalma kendiliğinden durur.';
    else if (sleepCfg.atEnd) out.textContent = 'Parçanın sonunda durdurulacak.';
    else {
      const s = sleepRemain(), m = Math.floor(s / 60);
      out.textContent = `${m}:${String(s % 60).padStart(2, '0')} sonra duracak`;
    }
  }
}

function sleepStop(reason) {
  sleepCfg.mode = 'off'; sleepCfg.endsAt = 0; sleepCfg.atEnd = false;
  if (sleepTick) { clearInterval(sleepTick); sleepTick = 0; }
  try { sleepActiveEl().volume = (state.muted ? 0 : state.volume / 100); } catch (e) {}
  sleepRender();
  if (reason) toast(reason);
}

function sleepFadeOut(seconds) {
  const el = sleepActiveEl();
  const base = state.muted ? 0 : state.volume / 100;
  const t0 = performance.now();
  const step = () => {
    const k = Math.min(1, (performance.now() - t0) / (seconds * 1000));
    try { el.volume = Math.max(0, base * (1 - k)); } catch (e) {}
    if (k < 1) requestAnimationFrame(step);
    else {
      try { if (typeof pause === 'function') pause(); } catch (e) {}
      try { el.volume = base; } catch (e) {}
      sleepStop('Uyku zamanlayıcısı: çalma durduruldu');
    }
  };
  requestAnimationFrame(step);
}

function sleepStart(mode) {
  if (mode === 'off') { sleepStop('Uyku zamanlayıcısı kapatıldı'); return; }
  sleepCfg.mode = mode;
  sleepCfg.atEnd = mode === 'end';
  sleepCfg.endsAt = sleepCfg.atEnd ? 0 : Date.now() + Number(mode) * 60000;
  if (sleepTick) clearInterval(sleepTick);
  sleepTick = setInterval(() => {
    if (sleepCfg.atEnd) {
      const t = current();
      const dur = getDuration();
      if (t && dur && getPosition() >= dur - 1.2) { sleepStart('off'); pause(); toast('Uyku zamanlayıcısı: parça bitti'); }
      sleepRender();
      return;
    }
    const left = sleepRemain();
    if (left <= 0) { clearInterval(sleepTick); sleepTick = 0; sleepFadeOut(0.1); return; }
    if (left === 10) toast('10 saniye sonra çalma duracak');
    sleepRender();
  }, 1000);
  sleepRender();
  toast(sleepCfg.atEnd
    ? 'Parçanın sonunda durdurulacak'
    : `Uyku zamanlayıcısı: ${Number(mode)} dk`);
}

function bindSleep() {
  const row = $('#sleep-row');
  if (row) row.addEventListener('click', e => {
    const c = e.target.closest('[data-sleep]');
    if (c) sleepStart(c.dataset.sleep);
  });
  sleepRender();
}

/* ======================== 2. Geri al (undo) ============================ */
function undoToast(msg, undoFn) {
  const host = $('#toasts');
  if (!host) { undoFn(); return; }
  const el = document.createElement('div');
  el.className = 'toast is-undo';
  el.innerHTML = `<span>${esc(msg)}</span>
    <button type="button" class="toast-action undo">Geri al</button>`;
  host.appendChild(el);
  let done = false;
  const close = () => { if (el.parentNode) el.remove(); };
  const run = () => { if (done) return; done = true; close(); undoFn(); };
  el.querySelector('button').addEventListener('click', run);
  setTimeout(() => { if (!done) { done = true; close(); } }, 8000);
}

/* Yıkıcı düğmeler: uygulamanın kendi işleyicisi çalışmadan ÖNCE anlık görüntü
   alınır (capture), işlem bittikten sonra sonuç değiştiyse geri alma sunulur.
   Mevcut kodun içine dokunmadan çalışır. */
function bindUndo() {
  const shots = {
    'btn-clear-playlist': () => ({ queue: state.queue.slice(), index: state.index, restore() {
      state.queue = this.queue.slice(); state.index = this.index;
      saveQueue(); renderPlaylist(); loadCurrent(false);
    } }),
    'btn-recent-clear': () => ({ recent: state.recent.slice(), restore() {
      state.recent = this.recent.slice(); saveRecent();
      state.recentItems = state.recent.map(hydrate); renderAllLists();
    } }),
    'btn-liked-clear': () => ({ likes: state.likes.slice(), restore() {
      state.likes = this.likes.slice(); saveLikes();
      state.likedItems = state.likes.map(hydrate); renderAllLists();
    } }),
    'btn-pl-delete': () => ({ pls: state.playlists.map(p => ({ ...p, items: p.items.slice() })), active: state.activePlaylist, restore() {
      state.playlists = this.pls; state.activePlaylist = this.active;
      savePlaylists(); renderPlaylists(); if (state.activePlaylist) renderPlaylistDetail();
    } })
  };
  const labels = {
    'btn-clear-playlist': 'Sıra boşaltıldı',
    'btn-recent-clear': 'Geçmiş temizlendi',
    'btn-liked-clear': 'Beğeniler temizlendi',
    'btn-pl-delete': 'Liste silindi'
  };
  let pending = null;

  document.addEventListener('click', e => {
    const btn = e.target.closest('button[id]');
    if (!btn || !shots[btn.id]) return;
    try { pending = { id: btn.id, snap: shots[btn.id]() }; } catch (err) { pending = null; }
  }, true);

  document.addEventListener('click', e => {
    if (!pending) return;
    const btn = e.target.closest('button[id]');
    if (!btn || btn.id !== pending.id) { pending = null; return; }
    const { id, snap } = pending;
    pending = null;
    setTimeout(() => {
      /* İşlem gerçekten bir şey sildiyse geri alma sun */
      const changed = id === 'btn-pl-delete'
        ? state.playlists.length < snap.pls.length
        : (id === 'btn-clear-playlist' ? state.queue.length === 0 && snap.queue.length > 0
          : id === 'btn-recent-clear' ? state.recent.length === 0 && snap.recent.length > 0
            : id === 'btn-liked-clear' ? state.likes.length === 0 && snap.likes.length > 0
              : state.downloads.length === 0 && snap.dl.length > 0);
      if (changed) undoToast(labels[id], () => { snap.restore(); toast('Geri alındı'); });
    }, 120);
  });
}

/* ======================== 3. Dışa / içe aktarma ======================== */
function trackUrl(t) {
  if (!t) return '';
  if (t.source === 'youtube' && t.videoId) return 'https://www.youtube.com/watch?v=' + t.videoId;
  if (t.source === 'local') return t.name || t.title || '';
  return '';
}

function exportTracks() {
  const map = new Map();
  const add = t => { if (t && t.key && !map.has(t.key)) map.set(t.key, cleanTrack(t)); };
  (state.likes || []).forEach(add);
  (state.library || []).forEach(r => add(Object.assign({ source: 'local' }, r)));
  (state.saved || []).forEach(add);
  (state.playlists || []).forEach(p => (p.items || []).forEach(add));
  return [...map.values()];
}

function m3uText(tracks) {
  const lines = ['#EXTM3U', '#PLAYLIST:FadeWave'];
  let skipped = 0;
  tracks.forEach(t => {
    const url = trackUrl(t);
    if (!url) { skipped++; return; }
    lines.push(`#EXTINF:${Math.round(+t.duration || -1)},${t.artist || 'Bilinmeyen'} - ${t.title || ''}`);
    lines.push(url);
  });
  return { text: lines.join('\n') + '\n', skipped };
}

function csvEsc(v) {
  const s = String(v == null ? '' : v);
  return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

function csvText(tracks) {
  const head = ['title', 'artist', 'album', 'duration', 'source', 'url'];
  const rows = tracks.map(t => [t.title, t.artist, t.album, Math.round(+t.duration || 0), t.source, trackUrl(t)]
    .map(csvEsc).join(','));
  return [head.join(','), ...rows].join('\n') + '\n';
}

function downloadText(name, text, mime) {
  const blob = new Blob([text], { type: mime || 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function exportM3U() {
  const { text, skipped } = m3uText(exportTracks());
  downloadText(`fadewave-${new Date().toISOString().slice(0, 10)}.m3u`, text, 'audio/x-mpegurl');
  toast(`M3U indirildi${skipped ? ` · ${skipped} yerel dosya URL'siz atlandı` : ''}`);
}

function exportCSV() {
  const tracks = exportTracks();
  downloadText(`fadewave-${new Date().toISOString().slice(0, 10)}.csv`, csvText(tracks), 'text/csv;charset=utf-8');
  toast(`CSV indirildi · ${tracks.length} parça`);
}

/* --- Apple Music / iTunes XML (plist) --- */
function plistDict(node) {
  const out = {};
  let key = null;
  Array.from(node.children).forEach(ch => {
    if (ch.tagName === 'key') { key = ch.textContent; return; }
    if (!key) return;
    if (ch.tagName === 'dict') out[key] = plistDict(ch);
    else if (ch.tagName === 'array') out[key] = Array.from(ch.children).map(c => (c.tagName === 'dict' ? plistDict(c) : c.textContent));
    else out[key] = ch.textContent;
    key = null;
  });
  return out;
}

function parseAppleXml(text) {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.querySelector('parsererror')) throw new Error('XML okunamadı');
  const root = doc.querySelector('plist > dict');
  if (!root) throw new Error('Apple Music kitaplığı bulunamadı');
  const top = plistDict(root);
  const t = top.Tracks || {};
  return Object.values(t)
    .filter(x => x && x.Name && (x.Artist || x['Album Artist']))
    .map(x => ({
      title: String(x.Name),
      artist: String(x.Artist || x['Album Artist'] || ''),
      album: x.Album ? String(x.Album) : '',
      duration: Math.round((+x['Total Time'] || 0) / 1000)
    }));
}

async function importAppleXml(file) {
  if (!getKey()) { toast('Apple Music aktarımı için YouTube API anahtarı gerekli', 'err'); return; }
  let list = [];
  try { list = parseAppleXml(await file.text()); }
  catch (e) { toast(e.message || 'Dosya okunamadı', 'err'); return; }
  if (!list.length) { toast('Dosyada parça bulunamadı', 'err'); return; }

  const CAP = 60;
  const slice = list.slice(0, CAP);
  if (!await confirmDialog({
    title: 'Apple Music listesi aktarılsın mı?',
    text: `${list.length} parça bulundu. ${slice.length} tanesi YouTube'da aranıp eşleştirilecek (kota harcar); eşleşenler yeni bir çalma listesine eklenecek.`,
    ok: 'Aramaya başla', danger: false
  })) return;

  const found = [];
  let i = 0;
  for (const t of slice) {
    i++;
    try {
      const res = await ytSearch(`${t.artist} ${t.title}`.trim(), 1);
      const hit = res && res[0];
      if (hit) found.push(Object.assign(cleanTrack(hit), { duration: hit.duration || t.duration || 0 }));
    } catch (e) {}
    if (i % 5 === 0 || i === slice.length) toast(`Eşleştiriliyor… ${i}/${slice.length}`);
  }

  if (!found.length) { toast('Hiçbir parça eşleşmedi', 'err'); return; }

  const name = `Apple Music · ${new Date().toLocaleDateString('tr-TR')}`;
  state.playlists.push({ id: uid(), name, createdAt: Date.now(), items: found });
  savePlaylists();
  renderPlaylists();
  if (state.view !== 'playlists') showView('playlists');
  toast(`${found.length} parça eşleşti · “${name}” oluşturuldu`);
}

function bindTransfer() {
  const m3u = $('#btn-export-m3u'), csv = $('#btn-export-csv');
  const apple = $('#btn-apple-import'), file = $('#apple-file');
  if (m3u) m3u.addEventListener('click', exportM3U);
  if (csv) csv.addEventListener('click', exportCSV);
  if (apple && file) {
    apple.addEventListener('click', () => {
      if (!getKey()) { toast('Apple Music aktarımı için YouTube API anahtarı gerekli', 'err'); return; }
      file.click();
    });
    file.addEventListener('change', async e => {
      const f = e.target.files && e.target.files[0];
      e.target.value = '';
      if (f) await importAppleXml(f);
    });
  }
}
