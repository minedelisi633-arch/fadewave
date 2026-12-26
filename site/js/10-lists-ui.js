/* FadeWave — 10-lists-ui.js
   liste/kütüphane etkileşimi, JSON dışa-içe, elle söz arama
   app.js'ten bölündü; dosya sırası index.html'deki script sırasıdır (paylaşılan global kapsam). */

/* --------------------- 12b. Listeler & kütüphane etkileşimi ------------------ */
let pickerTracks = [];      // seçilen tek parça veya çoklu seçim
let pickerAutoName = '';    // inputa OTOMATİK yazılan ad (elle düzenlenen metin korunur)
let plFileTarget = '';      // “Dosya ekle” ile hangi listeye yükleneceği

/* Listeye eklemenin tek yolu: seçici, hızlı menü ve liste detayı buradan
   geçer. Parçalar ARGÜMAN olarak gelir — pickerTracks yalnız seçici için
   tutulur. (Eski sürümde hızlı menü bayat pickerTracks'i kullanıyordu: yeni
   eklenen yerel dosyalar için yanlışlıkla “zaten bu listede” diyordu.) */
function addTracksToPlaylist(list, plId) {
  const p = findPlaylist(plId);
  const tracks = (Array.isArray(list) ? list : [list]).filter(Boolean);
  if (!p || !tracks.length) return 0;
  repairPlaylist(p);                             // hayalet kayıtları temizle
  store.set('lastPl', p.id);                     // son kullanılan listeyi hatırla
  /* "zaten ekli" kontrolü yalnız listede GERÇEKTEN görünen parçalar için:
     görünmeyen bozuk öğeler yeni eklemeyi engellemez. */
  const have = new Set(p.items.map(x => x && x.key).filter(Boolean));
  let n = 0;
  tracks.forEach(raw => {
    const t = ensurePlaylistTrack(raw);          // önce kütüphane/ana havuz
    if (t && t.key && !have.has(t.key)) { p.items.push(t); have.add(t.key); n++; }
  });
  if (!n) {
    toast(tracks.length > 1 ? 'Seçilenler zaten bu listede' : 'Bu parça zaten bu listede', 'err');
    return 0;
  }
  savePlaylists(); renderPlaylists();
  toast(`${n} parça “${p.name}” listesine eklendi`);
  return n;
}

function addPickedToPlaylist(plId) {
  return addTracksToPlaylist(pickerTracks, plId);
}

/* Liste detayındaki öneri kartlarından tek dokunuşla ekleme.
   Parça önce ana havuza yazılır, sonra listeye girer; yalnız değişen satır
   eklenir (tüm liste yeniden çizilmez). */
function addTrackToPlaylist(raw, plId) {
  const p = findPlaylist(plId);
  if (!p) { openPlaylistPicker(raw); return; }   // hedef yoksa seçici
  repairPlaylist(p);
  const t = ensurePlaylistTrack(raw);
  if (!t) { toast('Parça bilgisi bulunamadı', 'err'); return; }
  const have = new Set(p.items.map(x => x && x.key).filter(Boolean));
  if (have.has(t.key)) { toast(`“${t.title}” zaten bu listede`, 'err'); return; }
  p.items.push(t);
  store.set('lastPl', p.id);
  savePlaylists();
  const det = document.getElementById('playlist-detail');
  const detailOpen = state.view === 'playlists' && state.activePlaylist === p.id
    && !!det && !det.hidden;
  if (detailOpen) {
    state.plItems = p.items.slice();
    const list = $('#pldetail-list');
    if (list) {
      $('#pldetail-state').hidden = true;
      list.insertAdjacentHTML('beforeend', rowHtml(t, p.items.length - 1, 'pldetail'));
      icons();
      $('#pl-detail-summary').textContent =
        `${p.items.length} parça · ${fmt(p.items.reduce((a, x) => a + (x.duration || 0), 0))}`;
      const cnt = document.querySelector(`[data-side-pl="${p.id}"] .side-pl-count`);
      if (cnt) cnt.textContent = String(p.items.length);
      renderRecSection('pl-recs', p.items, `“${p.name}” için öneriler`,
        'Bu listedeki sanatçılara benzeyen parçalar — dinleme geçmişinle puanlandı.', true, p.id);
    }
  } else renderPlaylists();
  toast(`“${t.title}” “${p.name}” listesine eklendi`);
}

function openPlaylistPicker(track, suggestName = '') {
  pickerTracks = Array.isArray(track) ? track.filter(Boolean) : (track ? [track] : []);
  $('#picker-title').textContent = pickerTracks.length === 1
    ? `“${pickerTracks[0].title}” — ${pickerTracks[0].artist}`
    : `${pickerTracks.length} parça — hangi listeye eklensin?`;
  /* son kullanılan liste en üstte ve işaretli: tek tıkla hedef seçilebilsin */
  const lastPl = store.get('lastPl', '');
  const ordered = state.playlists.slice().sort((a, b) => (a.id === lastPl ? -1 : 0) - (b.id === lastPl ? -1 : 0));
  $('#picker-list').innerHTML = state.playlists.length
    ? ordered.map(p => `<button class="picker-item${p.id === lastPl ? ' is-last' : ''}" data-pick="${esc(p.id)}">
        <span>${esc(p.name)}${p.id === lastPl ? '<span class="last-chip">son kullanılan</span>' : ''}</span><small>${p.items.length} parça</small></button>`).join('')
    : `<p class="hint-text">Henüz liste yok — aşağıdan yeni oluştur.</p>`;
  /* Yeni liste adı alanı:
     • önceki açılışta OTOMATİK yazılmış ad temizlenir (bir sonraki import kendi adını yazar),
     • kullanıcının elle yazdığı metin korunur — üzerine yazılmaz,
     • o anki import bir YouTube playlist'inden geldiyse boş alana ad önerilir. */
  const inp = $('#picker-new');
  if (inp) {
    if (pickerAutoName && inp.value === pickerAutoName) inp.value = '';
    if (!pickerAutoName && !suggestName) inp.value = '';
    pickerAutoName = '';
    if (suggestName && !inp.value.trim()) {
      inp.value = suggestName;
      pickerAutoName = suggestName;
    }
  }
  openModal('picker-modal');
  icons();
}

/* --- Hızlı liste ekleme menüsü -------------------------------------------
   “Çalma listesine ekle” düğmesi artık her seferinde modal açmaz:
   son kullanılan listeye tek tıkla ekler; “Farklı liste seç” isteğe bağlı. */
function plQuickOutside(e) { if (!e.target.closest('#pl-quick-menu')) closeQuickPlMenu(); }
function closeQuickPlMenu() {
  const m = document.getElementById('pl-quick-menu');
  if (m) m.remove();
  document.removeEventListener('pointerdown', plQuickOutside, true);
}
function openQuickPlMenu(track, x, y) {
  closeQuickPlMenu();
  const last = findPlaylist(store.get('lastPl', ''));
  if (!last) { openPlaylistPicker(track); return; }   // hafıza yok → normal seçici
  const menu = document.createElement('div');
  menu.id = 'pl-quick-menu';
  menu.className = 'quick-menu';
  menu.innerHTML =
    `<button class="qm-item primary" data-qm="last"><i data-lucide="list-video"></i> “${esc(last.name)}” listesine ekle</button>` +
    `<button class="qm-item" data-qm="pick"><i data-lucide="folder-search"></i> Farklı liste seç…</button>` +
    `<button class="qm-item" data-qm="new"><i data-lucide="plus"></i> Yeni liste oluştur…</button>`;
  document.body.appendChild(menu);
  const r = menu.getBoundingClientRect();
  menu.style.left = clamp(x, 8, innerWidth - r.width - 8) + 'px';
  menu.style.top = clamp(y, 8, innerHeight - r.height - 8) + 'px';
  icons();
  menu.addEventListener('click', e => {
    const b = e.target.closest('[data-qm]');
    if (!b) return;
    const qm = b.dataset.qm;
    closeQuickPlMenu();
    if (qm === 'last') addTracksToPlaylist(track, last.id);   // tıklanan satır — bayat seçim değil
    else {
      openPlaylistPicker(track);
      if (qm === 'new') { const inp = $('#picker-new'); if (inp) inp.focus(); }
    }
  });
  setTimeout(() => document.addEventListener('pointerdown', plQuickOutside, true), 0);
}

/* -------------------------- Paylaş (şarkı bağlantısı) ------------------- */
function shareUrls(t) {
  if (!t) return { yt: '', internal: '' };
  const base = location.origin + location.pathname;
  const yt = (t.source === 'youtube' && t.videoId) ? `https://www.youtube.com/watch?v=${t.videoId}` : '';
  const internal = t.videoId ? `${base}#yt=${encodeURIComponent(t.videoId)}` : '';
  return { yt, internal };
}

async function copyText(s) {
  try { await navigator.clipboard.writeText(s); return true; } catch (e) {}
  try {
    const ta = document.createElement('textarea');
    ta.value = s; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch (e) { return false; }
}

async function shareCurrent(kind) {
  const t = current();
  if (!t) { toast('Önce bir parça çal', 'err'); return; }
  const { yt, internal } = shareUrls(t);

  if (kind === 'sheet') {
    const url = yt || internal;
    if (!url) { toast('Bu parça yalnız bu cihazda — bağlantısı paylaşılamaz', 'err'); return; }
    const data = { title: t.title, text: `“${t.title} · ${t.artist}” — FadeWave'de dinle`, url };
    if (navigator.share) {
      try { await navigator.share(data); return; }
      catch (e) { if (e && e.name === 'AbortError') return; }
    }
    const ok = await copyText(url);
    toast(ok ? 'Bağlantı kopyalandı (paylaşım sayfası yok)' : 'Kopyalanamadı', ok ? '' : 'err');
    return;
  }

  const url = kind === 'yt' ? yt : internal;
  if (!url) {
    toast(kind === 'yt' ? 'Bu parça YouTube bağlantısına sahip değil' : 'Bu parça yalnız bu cihazda — dahili bağlantısı yok', 'err');
    return;
  }
  const ok = await copyText(url);
  if (ok) toast(kind === 'yt' ? 'YouTube bağlantısı kopyalandı' : 'FadeWave bağlantısı kopyalandı');
  else toast('Kopyalanamadı — bağlantıyı elle seç', 'err');
}

function closeShareMenu() {
  const m = document.getElementById('share-menu');
  if (m) m.remove();
  document.removeEventListener('pointerdown', shareOutside, true);
}
function shareOutside(e) { if (!e.target.closest('#share-menu')) closeShareMenu(); }

function openShareMenu(x, y) {
  closeShareMenu();
  const t = current();
  if (!t) { toast('Önce bir parça çal', 'err'); return; }
  const { yt, internal } = shareUrls(t);
  const menu = document.createElement('div');
  menu.id = 'share-menu';
  menu.className = 'quick-menu';
  menu.innerHTML =
    `<button class="qm-item primary" data-sh="sheet"><i data-lucide="share-2"></i> Paylaş…</button>` +
    (yt ? `<button class="qm-item" data-sh="yt"><i data-lucide="youtube"></i> YouTube bağlantısını kopyala</button>` : '') +
    (internal ? `<button class="qm-item" data-sh="fw"><i data-lucide="link"></i> FadeWave bağlantısını kopyala</button>` : '');
  document.body.appendChild(menu);
  const r = menu.getBoundingClientRect();
  menu.style.left = clamp(x, 8, innerWidth - r.width - 8) + 'px';
  menu.style.top = clamp(y, 8, innerHeight - r.height - 8) + 'px';
  icons();
  menu.addEventListener('click', e => {
    const b = e.target.closest('[data-sh]');
    if (!b) return;
    const kind = b.dataset.sh;
    closeShareMenu();
    shareCurrent(kind);
  });
  setTimeout(() => document.addEventListener('pointerdown', shareOutside, true), 0);
}

/* ---------------------------- JSON dışa/içe aktarma ------------------------ */
function buildExport(scope) {
  const data = { app: 'FadeWave', version: 1, exportedAt: new Date().toISOString() };
  if (scope === 'all' || scope === 'playlists') {
    data.playlists = state.playlists.map(p => ({
      id: p.id, name: p.name, createdAt: p.createdAt || Date.now(),
      items: p.items.map(cleanTrack)
    }));
  }
  if (scope === 'all' || scope === 'library') {
    data.library = {
      youtube: state.saved.map(cleanTrack),
      local: state.library.map(r => ({
        id: r.id, name: r.name || '', title: r.title, artist: r.artist,
        duration: +r.duration || 0, type: r.type || '', size: r.size || 0
      }))
    };
  }
  return data;
}

function downloadJSON(obj, filename) {
  const blob = new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/* Tek bir listeyi, içe aktarma biçimiyle birebir uyumlu JSON olarak indirir */
function exportPlaylistJSON(p) {
  if (!p) return;
  if (!p.items || !p.items.length) { toast('Bu listede dışa aktarılacak parça yok', 'err'); return; }
  const data = {
    app: 'FadeWave', version: 1, exportedAt: new Date().toISOString(),
    playlists: [{ id: p.id, name: p.name, createdAt: p.createdAt || Date.now(), items: p.items.map(cleanTrack) }]
  };
  const slug = (safeFileName(p.name) || 'liste').replace(/\s+/g, '-').toLowerCase();
  downloadJSON(data, `fadewave-${slug}-${new Date().toISOString().slice(0, 10)}.json`);
  toast(`“${p.name}” JSON olarak indirildi`);
}

async function importJSON(file) {
  let data;
  try { data = JSON.parse(await file.text()); }
  catch (e) { toast('Geçersiz JSON dosyası', 'err'); return; }
  if (!data || data.app !== 'FadeWave') { toast('Bu dosya bir FadeWave yedeği değil', 'err'); return; }

  let addedY = 0, addedP = 0, skipped = 0;
  const libKeys = new Set(allLibrary().map(t => t.key));

  ((data.library && data.library.youtube) || []).forEach(t => {
    if (t && t.key && !state.saved.some(s => s.key === t.key)) { state.saved.push(cleanTrack(t)); addedY++; }
  });

  (data.playlists || []).forEach(p => {
    if (!p || !Array.isArray(p.items)) return;
    const items = p.items.filter(t => t && t.key).map(cleanTrack).filter(t => {
      if (t.source === 'local' && !libKeys.has(t.key)) { skipped++; return false; }
      return true;
    });
    let name = String(p.name || 'İçe aktarılan liste').trim() || 'İçe aktarılan liste';
    if (state.playlists.some(x => x.name === name)) name += ' (içe aktarılan)';
    state.playlists.push({ id: uid(), name, createdAt: p.createdAt || Date.now(), items });
    addedP++;
  });

  saveLibrary(); savePlaylists();
  renderLibrary(); renderPlaylists();
  if (state.activePlaylist) renderPlaylistDetail();
  toast(`${addedP} liste · ${addedY} parça aktarıldı${skipped ? ` · ${skipped} yerel dosya bu cihazda yok, atlandı` : ''}`);
}

/* -------------------------- Sözler: elle arama (modal) ------------------ */
let lymResults = [], lymSaveFp = '';

function openLyricsModal() {
  const t = lyricsTrack();
  if (!t) { toast('Önce bir parça çal', 'err'); return; }
  const fp = trackFp(t);
  lymSaveFp = fp || '';
  /* alanlar temiz öneriyle açılır: “comfort song 4 u (official visualizer)”
     yerine “comfort song 4 u” — kullanıcı yine de değiştirebilir */
  const q = lyricsLookup(t);
  $('#lym-artist').value = q.artist || '';
  $('#lym-title').value = q.title || t.title || '';
  $('#lym-target').textContent = `“${t.title}” — ${t.artist}` + (fp ? ' · sonuç bu dosyaya kaydedilir' : '');
  $('#lym-results').innerHTML = '';
  lymResults = [];
  openModal('lyrics-modal');
  setTimeout(() => { ($('#lym-title').value ? $('#lym-artist') : $('#lym-title')).focus(); }, 60);
}

/* Seçili sağlayıcıya göre aday toplar; Otomatik modda üçünü de dener */
async function searchManualLyrics(artist, title) {
  const t = lyricsTrack() || {};
  /* elle yazılan alan da aynı temizlikten geçer (yapıştırılan YouTube başlığı) */
  const q = lyricsLookup({ title, artist, duration: t.duration || 0 });
  artist = q.artist || 'Bilinmeyen sanatçı';
  title = q.title;
  const base = { key: (t.key || 'm') + '#manual', source: t.source, videoId: t.videoId, duration: t.duration || 0, artist, title };
  const mode = lyrics.provider;
  const out = [];
  const run = async (fn, tag) => {
    try {
      const r = await fn(base);
      if (r && (r.synced || r.plain)) out.push(Object.assign({}, r, { provider: r.provider || tag }));
    } catch (e) {}
  };
  if (mode === 'lrclib') await run(fetchLyricsLRCLIB, 'lrclib');
  else if (mode === 'netease') await run(fetchLyricsNetease, 'netease');
  else if (mode === 'megalobiz') await run(fetchLyricsMegalobiz, 'megalobiz');
  else { await run(fetchLyricsLRCLIB, 'lrclib'); await run(fetchLyricsNetease, 'netease'); await run(fetchLyricsMegalobiz, 'megalobiz'); }
  return out;
}

function renderManualResults(list) {
  lymResults = list;
  const box = $('#lym-results');
  if (!list.length) {
    box.innerHTML = `<p class="hint-text">Sonuç bulunamadı. Sanatçı/şarkı adını kontrol edip tekrar dene.</p>`;
    return;
  }
  box.innerHTML = list.map((r, i) => `<button class="ly-pick" data-i="${i}">
      <div class="lp-text">
        <div class="lp-title">${esc(r.by || ($('#lym-title').value || ''))}</div>
        <div class="lp-sub">${r.synced ? 'zaman damgalı (LRC)' : 'düz metin'}</div>
      </div>
      <span class="lp-badge">${esc(srcLabel(r.provider))}</span>
    </button>`).join('');
}

/* Bulunan sözü bu parçaya eşle; yerel dosyaysa IndexedDB'ye kalıcı yaz */
async function applyManualLyric(i) {
  const res = lymResults[i];
  if (!res) return;
  const t = lyricsTrack();
  if (!t) { toast('Önce bir parça çal', 'err'); return; }
  closeModal('lyrics-modal');
  $('#lyrics-meta').innerHTML = `<div class="lyrics-meta-title">${esc(t.title)}</div><div class="lyrics-meta-artist">${esc(t.artist)}</div>`;
  const fp = lymSaveFp || trackFp(t);
  if (fp) {
    try {
      await DB.lyrPut(fp, { synced: res.synced || '', plain: res.plain || '', by: res.by || '', provider: res.provider || '', title: t.title, artist: t.artist });
      const rec = state.library.find(r => (r.fp || fileFp(r)) === fp);
      if (rec) rec.lyrSaved = true;
      toast('Söz bulundu ve bu dosyaya kaydedildi');
    } catch (e) { toast('Söz bulundu (kaydetme başarısız)', 'err'); }
  } else {
    lyrics.cache.set(t.key + '#' + lyrics.provider, res);
    toast('Sözler yüklendi');
  }
  applyLyricsResult(res, 'elle arama');
  if (!lyrics.userToggled && lyricsAutoOpenAllowed()) toggleLyrics(true);
}

function bindLyricsUI() {
  /* kaynak seçici: Otomatik / LRCLIB / Netease */
  $('#lyrics-src').addEventListener('click', e => {
    const b = e.target.closest('[data-src]');
    if (!b) return;
    const next = b.dataset.src;
    if (next === lyrics.provider) return;
    setLyProvider(next);
    const t = lyricsTrack();
    if (t) { clearLyricsCache(t.key); loadLyrics(t, true); }
    toast('Söz kaynağı: ' + b.textContent.trim());
  });

  /* elle arama modalı */
  $('#btn-lyrics-search').addEventListener('click', openLyricsModal);
  /* sözleri panoya kopyala */
  const copyBtn = $('#btn-lyrics-copy');
  if (copyBtn) copyBtn.addEventListener('click', copyLyrics);
  /* offset kontrolü: satırı aç/kapat, canlı uygula, sürükleme bitişinde kaydet */
  $('#btn-lyrics-offset').addEventListener('click', () => {
    const row = $('#lyrics-offset'), on = row.hidden;
    row.hidden = !on;
    $('#btn-lyrics-offset').setAttribute('aria-expanded', String(on));
    $('#btn-lyrics-offset').classList.toggle('is-active', on);
    if (on) syncOffsetUi();
  });
  $('#lyoff-range').addEventListener('input', e => setLyricsOffset(e.target.value, {}));
  $('#lyoff-range').addEventListener('change', e => setLyricsOffset(e.target.value, { save: true }));
  $('#lyoff-dec').addEventListener('click', () => setLyricsOffset(lyrics.offset - 0.5, { save: true }));
  $('#lyoff-inc').addEventListener('click', () => setLyricsOffset(lyrics.offset + 0.5, { save: true }));
  $('#lyoff-reset').addEventListener('click', () => setLyricsOffset(0, { save: true }));
  $('#lym-form').addEventListener('submit', async e => {
    e.preventDefault();
    const artist = $('#lym-artist').value.trim(), title = $('#lym-title').value.trim();
    if (!title) { toast('Şarkı adı gerekli', 'err'); return; }
    $('#lym-results').innerHTML = `<div class="lym-loading" role="status" aria-live="polite"><span class="dots" aria-hidden="true"><i></i><i></i><i></i></span> Aranıyor…</div>`;
    const list = await searchManualLyrics(artist || 'Bilinmeyen sanatçı', title);
    renderManualResults(list);
  });
  $('#lym-results').addEventListener('click', e => {
    const b = e.target.closest('[data-i]');
    if (b) applyManualLyric(+b.dataset.i);
  });

  /* zaman damgalı satıra tıkla → o an'a git (click-to-seek) */
  $('#lyrics-lines').addEventListener('click', e => {
    const line = e.target.closest('.lyric-line[data-t]');
    if (!line) return;
    const sec = lyricSeekTime(line);
    if (!isFinite(sec)) return;
    seekLyricsTo(sec);
  });
  $('#lyrics-lines').addEventListener('keydown', e => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const line = e.target.closest('.lyric-line[data-t]');
    if (!line) return;
    e.preventDefault();
    const sec = lyricSeekTime(line);
    if (isFinite(sec)) seekLyricsTo(sec);
  });
}

function bindPlaylistDnD() {
  const list = $('#pldetail-list');
  let drag = null;

  const endDrag = commit => {
    if (!drag) return;
    if (drag.raf) { cancelAnimationFrame(drag.raf); drag.raf = 0; }
    const { row, moved } = drag;
    row.classList.remove('is-dragging');
    list.classList.remove('drag-active');
    drag = null;
    if (!moved) { renderPlaylistDetail(); return; }
    lastDragEnd = Date.now();
    if (!commit) { renderPlaylistDetail(); return; }

    const order = [...list.querySelectorAll('.row')].map(r => r.dataset.key);
    const p = findPlaylist(state.activePlaylist);
    if (!p) return;
    p.items.sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key));
    savePlaylists();
    renderPlaylists();                     // detay da bu çağrıda yenilenir
    toast('Sıra güncellendi');
  };

  list.addEventListener('pointerdown', e => {
    if (typeof activeRemotePlaylist === 'function' && activeRemotePlaylist()) return;  // uzak liste salt okunur
    const grip = e.target.closest('[data-grip]');
    if (!grip || (e.button !== undefined && e.button > 0)) return;
    const row = grip.closest('.row');
    if (!row) return;
    e.preventDefault();
    drag = { row, moved: false, from: +row.dataset.idx };
    try { grip.setPointerCapture(e.pointerId); } catch (err) {}
    list.classList.add('drag-active');
  });

  /* Sürükleme: pointermove her karede yüzlerce kez gelebilir. Önceden HER
     olayda tüm satırların konumu okunuyordu (layout thrashing → sürüklemede
     donma). Artık rAF kapısı + tek hit-test + tek rect okuması var. */
  list.addEventListener('pointermove', e => {
    if (!drag) return;
    if (!drag.moved) { drag.moved = true; drag.row.classList.add('is-dragging'); }
    drag.px = e.clientX; drag.py = e.clientY;
    if (drag.raf) return;
    drag.raf = requestAnimationFrame(() => {
      drag.raf = 0;
      if (!drag) return;
      const under = document.elementFromPoint(drag.px, drag.py);
      const over = under && under.closest ? under.closest('.row') : null;
      if (!over || over === drag.row || !list.contains(over)) return;
      const rect = over.getBoundingClientRect();            // tek layout okuması
      const before = drag.py < rect.top + rect.height / 2;
      list.insertBefore(drag.row, before ? over : over.nextSibling);
    });
  });

  window.addEventListener('pointerup', () => endDrag(true));
  window.addEventListener('pointercancel', () => endDrag(false));
}

/* Çalma sırası için sürükle-bırak: sıra değişince çalan parça anahtarıyla
   yeniden bulunur (indeks kaymasa da oynatma bozulmaz). */
function bindQueueDnD() {
  const list = $('#playlist-list');
  if (!list) return;
  let drag = null;

  const endDrag = commit => {
    if (!drag) return;
    if (drag.raf) { cancelAnimationFrame(drag.raf); drag.raf = 0; }
    const { row, moved } = drag;
    row.classList.remove('is-dragging');
    list.classList.remove('drag-active');
    drag = null;
    if (!moved) { renderPlaylist(); return; }
    lastDragEnd = Date.now();
    if (!commit) { renderPlaylist(); return; }

    const order = [...list.querySelectorAll('.row')].map(r => r.dataset.key);
    const curKey = current() ? current().key : null;
    state.queue.sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key));
    if (curKey) {
      const ci = state.queue.findIndex(t => t.key === curKey);
      if (ci >= 0) state.index = ci;
    }
    saveQueue();
    renderPlaylist();
    toast('Sıra güncellendi');
  };

  list.addEventListener('pointerdown', e => {
    if (state.paired && !iAmMaster()) return;          // sıra oynatıcı cihazındadır
    const grip = e.target.closest('[data-grip]');
    if (!grip || (e.button !== undefined && e.button > 0)) return;
    const row = grip.closest('.row');
    if (!row) return;
    e.preventDefault();
    drag = { row, moved: false, from: +row.dataset.idx };
    try { grip.setPointerCapture(e.pointerId); } catch (err) {}
    list.classList.add('drag-active');
  });

  /* Sürükleme: pointermove her karede yüzlerce kez gelebilir. Önceden HER
     olayda tüm satırların konumu okunuyordu (layout thrashing → sürüklemede
     donma). Artık rAF kapısı + tek hit-test + tek rect okuması var. */
  list.addEventListener('pointermove', e => {
    if (!drag) return;
    if (!drag.moved) { drag.moved = true; drag.row.classList.add('is-dragging'); }
    drag.px = e.clientX; drag.py = e.clientY;
    if (drag.raf) return;
    drag.raf = requestAnimationFrame(() => {
      drag.raf = 0;
      if (!drag) return;
      const under = document.elementFromPoint(drag.px, drag.py);
      const over = under && under.closest ? under.closest('.row') : null;
      if (!over || over === drag.row || !list.contains(over)) return;
      const rect = over.getBoundingClientRect();            // tek layout okuması
      const before = drag.py < rect.top + rect.height / 2;
      list.insertBefore(drag.row, before ? over : over.nextSibling);
    });
  });

  window.addEventListener('pointerup', () => endDrag(true));
  window.addEventListener('pointercancel', () => endDrag(false));
}

/* --- Uygulama içi ad diyaloğu: native prompt() yerine tasarım uyumlu modal
   (oluştur / yeniden adlandır). Promise döner; Esc veya X ile null. --- */
let nameDlgResolve = null;
function openNameDialog({ title, label = 'Liste adı', value = '', ok = 'Kaydet', placeholder = '' }) {
  return new Promise(resolve => {
    if (nameDlgResolve) nameDlgResolve(null);        // üst üste açılırsa eskisini bırak
    nameDlgResolve = resolve;
    $('#name-title').textContent = title;
    $('#name-label').textContent = label;
    $('#name-ok-label').textContent = ok;
    const inp = $('#name-input');
    inp.value = value || '';
    inp.placeholder = placeholder || 'Örn. Gece Listesi';
    openModal('name-modal');
    icons();
    setTimeout(() => { try { inp.focus(); inp.select(); } catch (e) {} }, 60);
    /* Esc: global dinleyici gizlemeden önce biz sonlandıralım */
    nameDlgEsc = e => { if (e.key === 'Escape') closeNameDialog(null); };
    document.addEventListener('keydown', nameDlgEsc, true);
  });
}
let nameDlgEsc = null;
function closeNameDialog(value) {
  if (nameDlgEsc) { document.removeEventListener('keydown', nameDlgEsc, true); nameDlgEsc = null; }
  closeModal('name-modal');
  const cb = nameDlgResolve; nameDlgResolve = null;
  if (cb) cb(value == null || value === '' ? null : String(value).trim() || null);
}
function submitNameDialog() {
  const v = $('#name-input').value.trim();
  if (!v) { toast('Bu alana bir ad yaz', 'err'); $('#name-input').focus(); return; }
  closeNameDialog(v);
}
function bindNameDialog() {
  $('#name-form').addEventListener('submit', e => { e.preventDefault(); submitNameDialog(); });
  $('#name-cancel').addEventListener('click', () => closeNameDialog(null));
  const x = document.querySelector('#name-modal [data-close]');
  if (x) x.addEventListener('click', () => closeNameDialog(null));
  /* Enter gönderimi kendimiz de alalım (bazı ortamlarda formun örtük
     gönderimi tetiklenmiyor) ve Esc iptali yakalayalım */
  $('#name-input').addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); submitNameDialog(); }
    else if (e.key === 'Escape') { e.stopPropagation(); closeNameDialog(null); }
  });
}

function bindLibraryPlaylists() {
  /* --- çalma listeleri --- */
  $('#btn-new-playlist').addEventListener('click', async () => {
    const name = await openNameDialog({ title: 'Yeni çalma listesi', label: 'Liste adı', ok: 'Oluştur', placeholder: 'Örn. Gece Listesi' });
    if (name === null) return;
    const p = createPlaylist(name);
    openPlaylist(p.id);
  });

  $('#playlists-grid').addEventListener('click', e => {
    const card = e.target.closest('.playlist-card');
    if (!card) return;
    const p = findPlaylist(card.dataset.pl);
    if (!p) return;
    const act = e.target.closest('[data-pl-act]');
    if (act) {
      const a = act.dataset.plAct;
      if (a === 'play') playPlaylist(p);
      else if (a === 'rename') {
        openNameDialog({ title: 'Listeyi yeniden adlandır', label: 'Yeni liste adı', value: p.name, ok: 'Kaydet' })
          .then(v => { if (v !== null) renamePlaylist(p.id, v); });
      }
      else if (a === 'del') {
        confirmDialog({ title: 'Listeyi sil', text: `“${p.name}” listesi silinsin mi? Parçalar kütüphaneden silinmez.` })
          .then(ok => { if (ok) deletePlaylist(p.id); });
      }
      return;
    }
    openPlaylist(p.id);
  });

  $('#btn-pl-back').addEventListener('click', () => closePlaylist());
  $('#btn-pl-play').addEventListener('click', () => {
    const rp = typeof activeRemotePlaylist === 'function' ? activeRemotePlaylist() : null;
    if (rp) {
      if (!rp.items.length) { toast('Liste boş', 'err'); return; }
      playTrack(rp.items[0], rp.items.slice());
      toast(`“${rp.name}” oynatılıyor · ${peerLabel()}`);
      return;
    }
    playPlaylist(findPlaylist(state.activePlaylist));
  });
  $('#btn-pl-share').addEventListener('click', sharePlaylistToPeer);   // Connect: karşı cihaza gönder
  $('#btn-pl-shuffle').addEventListener('click', () => {
    const rp = typeof activeRemotePlaylist === 'function' ? activeRemotePlaylist() : null;
    const p = rp || findPlaylist(state.activePlaylist);
    if (!p || p.items.length < 2) { toast('Listede en az 2 parça olsun', 'err'); return; }
    const items = p.items.slice();
    for (let i = items.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1));[items[i], items[j]] = [items[j], items[i]]; }
    playTrack(items[0], items);
    toast('Liste karıştırıldı');
  });
  const plExport = $('#btn-pl-export');
  if (plExport) plExport.addEventListener('click', () => exportPlaylistJSON(findPlaylist(state.activePlaylist)));

  /* Liste detayından doğrudan yerel dosya: “önce kütüphaneye yükle, satırı bul,
     listeye ekle” turu biter — dosyalar hem kütüphaneye hem BU listeye girer. */
  const plAddLocal = $('#btn-pl-add-local');
  if (plAddLocal) plAddLocal.addEventListener('click', () => {
    plFileTarget = state.activePlaylist || '';
    const inp = $('#pl-file-input');
    if (inp) inp.click();
  });
  const plFileInput = $('#pl-file-input');
  if (plFileInput) plFileInput.addEventListener('change', async e => {
    /* e.target.files CANLI bir FileList: value='' onu boşaltır. Önce kopyala,
       yoksa dosyalar seçilmiş olsa da ekleme sessizce hiçbir şey yapmaz. */
    const files = Array.from(e.target.files || []);
    const target = plFileTarget;
    plFileTarget = '';
    e.target.value = '';
    if (files.length) await addFiles(files, { playlistId: target, stay: true });
  });
  $('#btn-pl-delete').addEventListener('click', () => {
    const p = findPlaylist(state.activePlaylist);
    if (!p) return;
    confirmDialog({ title: 'Listeyi sil', text: `“${p.name}” listesi silinsin mi? Parçalar kütüphaneden silinmez.` })
      .then(ok => { if (ok) deletePlaylist(p.id); });
  });

  /* --- liste seçici --- */
  $('#picker-list').addEventListener('click', e => {
    const b = e.target.closest('[data-pick]');
    if (!b || !pickerTracks.length) return;
    addPickedToPlaylist(b.dataset.pick);
    closeModal('picker-modal');
  });
  $('#btn-picker-create').addEventListener('click', () => {
    const v = $('#picker-new').value.trim();
    if (!v) { toast('Liste adı gir', 'err'); return; }
    const p = createPlaylist(v);
    if (pickerTracks.length) addPickedToPlaylist(p.id);
    closeModal('picker-modal');
  });
  $('#picker-new').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); $('#btn-picker-create').click(); } });

  /* --- kütüphane filtreleri --- */
  $('#lib-filters').addEventListener('click', e => {
    const c = e.target.closest('.chip');
    if (!c) return;
    state.libFilter = c.dataset.filter || 'all';
    renderLibrary();
  });

  /* --- dışa/içe aktarma --- */
  const expBtn = $('#btn-export');       // Çalma listeleri başlığındaki “Dışa aktar”
  if (expBtn) expBtn.addEventListener('click', () => openModal('export-modal'));
  const expGo = $('#btn-export-go');
  if (expGo) expGo.addEventListener('click', () => {
    const sel = document.querySelector('input[name="export-scope"]:checked');
    const scope = sel ? sel.value : 'all';
    const scopeName = scope === 'playlists' ? 'listeler' : scope === 'library' ? 'kutuphane' : 'hepsi';
    downloadJSON(buildExport(scope), `fadewave-yedek-${scopeName}-${new Date().toISOString().slice(0, 10)}.json`);
    closeModal('export-modal');
    toast(scope === 'playlists' ? 'Çalma listeleri JSON olarak indirildi' : 'JSON yedeği indirildi');
  });
  const impBtn = $('#btn-import');
  if (impBtn) impBtn.addEventListener('click', () => $('#import-input').click());
  $('#import-input').addEventListener('change', e => {
    const f = e.target.files && e.target.files[0];
    if (f) importJSON(f);
    e.target.value = '';
  });
  bindYtImport();                                // YouTube playlist bağlantısıyla içe aktarma

  /* --- oynatıcı: YouTube'da aç --- */
  $('#btn-open-yt').addEventListener('click', () => {
    if (connRole === 'guest') {
      if (guestOpen.videoId) window.open('https://www.youtube.com/watch?v=' + guestOpen.videoId, '_blank', 'noopener');
      return;
    }
    openOnYouTube();
  });

  /* --- sözler: elle arama → artık modal (bindLyricsUI bağlar) --- */
}

/* ---------------- Yeni görünümlerin düğmeleri (oynat / temizle) ---------------- */
function bindListViews() {
  const playFrom = (items, label) => {
    if (!items.length) { toast('Bu liste boş', 'err'); return; }
    playTrack(items[0], items.slice());
    toast(`${label} oynatılıyor`);
  };
  $('#btn-liked-play').addEventListener('click', () => playFrom(state.likedItems, 'Beğenilenler'));
  $('#btn-dl-play').addEventListener('click', () => playFrom(state.dlItems, 'İndirilenler'));
  $('#btn-recent-play').addEventListener('click', () => playFrom(state.recentItems, 'Son çalınanlar'));

  $('#btn-liked-clear').addEventListener('click', () => {
    if (!state.likes.length) return;
    confirmDialog({ title: 'Beğenileri temizle', text: 'Beğenilen parçalar listesi temizlensin mi? Kütüphanedeki dosyalar silinmez.', ok: 'Temizle' })
      .then(ok => {
        if (!ok) return;
        state.likes = []; saveLikes(); renderAllLists(); updatePlayerActions();
        toast('Beğeniler temizlendi');
      });
  });
  $('#btn-dl-clear').addEventListener('click', () => {
    if (!state.downloads.length) return;
    const n = state.offline.length;
    confirmDialog({
      title: 'İndirilenlerin hepsi silinsin mi?',
      text: (n
        ? `${n} çevrimdışı kopya (${sizeLabel(offlineBytes())}) cihazdan silinecek ve yer açılacak. Bu işlem geri alınamaz.`
        : 'İndirilenler listesi temizlenecek. Bu işlem geri alınamaz.')
        + ' Daha önce bir klasöre yazılmış ses dosyaları diskte kalır; onları da silmek için klasörü kendin temizle.',
      ok: 'Hepsini sil'
    }).then(ok => {
      if (!ok) return;
      state.downloads = []; saveDownloads();
      const keys = state.offline.map(r => r.offlineOf);
      Promise.all(keys.map(k => dropOffline(k))).then(() => {
        renderAllLists(); renderPlaylist(); updateOfflineSummary();
        toast(n ? `İndirilenler ve ${n} çevrimdışı kopya silindi` : 'İndirilenler listesi temizlendi');
      });
    });
  });
  $('#btn-recent-clear').addEventListener('click', () => {
    if (!state.recent.length) return;
    confirmDialog({ title: 'Geçmişi temizle', text: 'Çalma geçmişi temizlensin mi?', ok: 'Temizle' })
      .then(ok => {
        if (!ok) return;
        state.recent = []; saveRecent(); renderAllLists();
        toast('Geçmiş temizlendi');
      });
  });
}

