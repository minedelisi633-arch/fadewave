/* FadeWave — 21-save-engine.js
   özel indirme klasörü (File System Access API + IndexedDB kalıcılığı),
   tek şarkı indirme ilerlemesi, anahtarsız YouTube arama (Piped/Invidious)
   ve Spotify çalma listesi → YouTube aktarımı
   app.js'ten bölündü; dosya sırası index.html'deki script sırasıdır (paylaşılan global kapsam). */

/* ============ 1. Özel indirme klasörü ============
   window.showDirectoryPicker ile seçilen FileSystemDirectoryHandle IndexedDB'de
   (kv → 'dlFolder') saklanır. Tarayıcı yeniden açıldığında handle geri yüklenir;
   izin queryPermission ile doğrulanır, gerekirse indirme tıklaması (kullanıcı
   jesti) sırasında requestPermission ile yenilenir. Destek yoksa veya izin
   verilmezse indirme klasik <a download> yoluna düşer. */
let dlFolder = null;          // FileSystemDirectoryHandle
let dlFolderName = '';        // arayüzde gösterilen ad
let dlFolderPerm = false;     // readwrite izni doğrulandı mı
const FS_FOLDER_KEY = 'dlFolder';

function fsFolderSupported() {
  return typeof window !== 'undefined' && typeof window.showDirectoryPicker === 'function';
}

function dlFolderLabel() {
  return dlFolderName || (dlFolder && dlFolder.name) || '';
}

/* --------------- Liste adı → alt klasör (Music/FadeWave/{Liste}) ----------
   Bir şarkı cihaza yazılırken hangi çalma listesine ait olduğu sorulur:
   açık liste o parçayı içeriyorsa onun adı, değilse parçayı içeren ilk liste,
   hiçbir listede yoksa "Tekli İndirmeler". Klasör adı dosya sistemi yasaklı
   karakterlerinden (/ \ : * ? " < > |) arındırılır; Android ve Windows ayrıca
   baş/son nokta-boşluk kabul etmez. */
const DL_DEFAULT_LIST = 'Tekli İndirmeler';

function cleanFolderName(name) {
  const s = String(name == null ? '' : name)
    .replace(/[\\/:*?"<>|]+/g, ' ')        // yasaklı karakterler → boşluk
    .replace(/[\x00-\x1f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+|[.\s]+$/g, '')       // baş/sondaki nokta ve boşluk
    .slice(0, 60)
    .trim();
  if (!s || /^\.+$/.test(s)) return DL_DEFAULT_LIST;
  return s;
}

/* Parçanın ait olduğu listenin (klasör adı olarak temizlenmiş) adı */
function playlistNameForTrack(t) {
  if (!t || !t.key) return DL_DEFAULT_LIST;
  const has = p => !!(p && Array.isArray(p.items) && p.items.some(x => x && x.key === t.key));
  const active = (typeof findPlaylist === 'function') ? findPlaylist(state.activePlaylist) : null;
  if (has(active)) return cleanFolderName(active.name);
  const first = (state.playlists || []).find(has);
  return first ? cleanFolderName(first.name) : DL_DEFAULT_LIST;
}

/* --------------- Android köprüsü (window.AndroidBridge) ---------------
   Native uygulama ses dosyasını Music/FadeWave/{playlistName}/ altına yazar.
   Eski 3 parametreli saveAudio(ad, mime, veri) imzası yerine liste adı da
   gönderilir: saveAudio(fileName, playlistName, mimeType, base64Data). */
function androidAudioBridge() {
  return (typeof window !== 'undefined' && window.AndroidBridge
    && typeof window.AndroidBridge.saveAudio === 'function') ? window.AndroidBridge : null;
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onerror = () => reject(fr.error || new Error('BASE64'));
    fr.onload = () => {
      const s = String(fr.result || '');
      const i = s.indexOf(',');
      resolve(i >= 0 ? s.slice(i + 1) : s);
    };
    fr.readAsDataURL(blob);
  });
}

async function saveAudioViaBridge(blob, fname, playlistName) {
  const bridge = androidAudioBridge();
  if (!bridge) return null;
  const list = cleanFolderName(playlistName);
  const b64 = await blobToBase64(blob);
  bridge.saveAudio(fname, list, blob.type || 'audio/mp4', b64);
  return list;
}

/* Arayüz: klasör adı + sıfırla düğmesinin durumu (Ayarlar → Veri) */
function renderDownloadFolderUi() {
  const nameEl = $('#dl-folder-name');
  const resetBtn = $('#btn-dl-folder-reset');
  const pickBtn = $('#btn-dl-folder-pick');
  if (nameEl) {
    nameEl.textContent = dlFolder
      ? `${dlFolderLabel() || 'Seçili klasör'}${dlFolderPerm ? '' : ' · izin gerekli'}`
      : (fsFolderSupported() ? 'Klasör seçilmedi' : 'Tarayıcı klasör seçimini desteklemiyor');
    nameEl.title = dlFolder
      ? 'İndirilen ses dosyaları bu klasöre yazılır'
      : 'Klasör seçilmezse dosyalar tarayıcının normal indirme klasörüne iner';
  }
  const destEl = $('#dl-dest-label');
  if (destEl) {
    destEl.textContent = androidAudioBridge() ? 'Kayıt yeri: Music/FadeWave'
      : dlFolder ? `Kayıt yeri: ${dlFolderLabel() || 'seçili klasör'}`
        : 'Kayıt yeri: tarayıcı indirmeleri';
  }
  if (resetBtn) resetBtn.disabled = !dlFolder;
  if (pickBtn) {
    pickBtn.disabled = false;
    pickBtn.title = fsFolderSupported()
      ? 'Cihazında bir klasör seç (veya yeni klasör oluştur)'
      : 'Bu tarayıcı dosya sistemi klasörü seçmeyi desteklemiyor — indirmeler normal indirme klasörüne gider';
  }
}

/* Kayıtlı handle'ı geri yükle (izin SORULMAZ — yalnız durum okunur) */
async function loadDownloadFolder() {
  try {
    const rec = await DB.kvGet(FS_FOLDER_KEY);
    if (rec && rec.handle && typeof rec.handle.queryPermission === 'function') {
      dlFolder = rec.handle;
      dlFolderName = rec.name || rec.handle.name || '';
      try {
        dlFolderPerm = (await dlFolder.queryPermission({ mode: 'readwrite' })) === 'granted';
      } catch (e) { dlFolderPerm = false; }
      /* Klasör zaten seçilmişse (v73 öncesi kullanıcılar) seçimi işaretle:
         "nereye kaydedilsin?" sorusu bir daha çıkmasın. */
      store.set('dlTargetChoice', 'folder');
    }
  } catch (e) {
    console.warn('[FadeWave] indirme klasörü geri yüklenemedi:', e);
  }
  renderDownloadFolderUi();
}

/* Yazma izni yoklaması — seçimi ASLA iptal etmez.
   showDirectoryPicker({mode:'readwrite'}) seçilen klasör için yazma iznini zaten
   verir; diyalog kapanınca kullanıcı jesti tükenir ve sonraki requestPermission()
   bazı Chrome sürümlerinde SecurityError atar. Bu yüzden hata "izin yok" değil
   "izin yoklanamadı" sayılır: tutamaç elimizde kalır, yazma gerçekten denenince
   sonuç (başarılı / başarısız) kullanıcıya bildirilir. */
async function dlFolderCheckPerm(handle, ask) {
  if (!handle || typeof handle.queryPermission !== 'function') return true;
  let p = '';
  try { p = await handle.queryPermission({ mode: 'readwrite' }); } catch (e) { return true; }
  if (p === 'granted') return true;
  if (!ask) return false;
  try {
    const r = await handle.requestPermission({ mode: 'readwrite' });
    if (r === 'granted') return true;
  } catch (e) {
    return true;                    // jest tükendi / API reddetti → seçim geçerli kalır
  }
  try { return (await handle.queryPermission({ mode: 'readwrite' })) === 'granted'; }
  catch (e) { return true; }
}

/* Klasör seçici hatasını anlaşılır Türkçeye çevir */
function dlPickErrorText(e) {
  const n = (e && e.name) || '';
  if (n === 'SecurityError') return 'Klasör seçimi tarayıcı tarafından engellendi — FadeWave\u2019i çerçeve içinde değil kendi sekmesinde açıp tekrar dene';
  if (n === 'NotAllowedError') return 'Klasör seçimine izin verilmedi — adres çubuğundaki site izinlerini kontrol et';
  if (n === 'TypeError') return 'Klasör seçici bu tarayıcı sürümünde çalışmadı — tarayıcıyı güncelle';
  const m = (e && e.message) ? ' · ' + e.message : '';
  return 'Klasör seçilemedi' + m;
}

/* Klasör seçimi — tek adımda, izin çağrısına bağlı kalmadan.
   showDirectoryPicker({mode:'readwrite'}) seçilen klasör için yazma iznini zaten
   verir. Bu yüzden seçim yapılır yapılmaz tutamaç benimsenip arayüz ANINDA
   güncellenir; ardından yalnız soru sormayan queryPermission okunur.
   requestPermission burada hiç çağrılmaz: pencere kapanınca kullanıcı jesti
   tükendiği için hata atıyor ve eski sürümlerde seçimi çöpe atıyordu.
   Yazma yeteneği ayrıca gerçek bir deneme dosyasıyla sınanır (dosya silinir). */
async function pickDownloadFolder() {
  const label = $('#dl-folder-name');
  const setLabel = t => { if (label) label.textContent = t; };
  if (!fsFolderSupported()) {
    setLabel('Bu tarayıcı klasör seçimini desteklemiyor');
    toast('Tarayıcın klasör seçimini desteklemiyor — indirmeler tarayıcının indirme klasörüne gider', 'err');
    return;
  }
  setLabel('Klasör seçiliyor…');
  let handle = null;
  try {
    handle = await window.showDirectoryPicker({ mode: 'readwrite', id: 'fadewave-downloads' });
  } catch (e) {
    if (e && e.name === 'AbortError') {                 // kullanıcı vazgeçti
      setLabel(dlFolder ? dlFolderLabel() : 'Klasör seçilmedi');
      return;
    }
    console.warn('[FadeWave] klasör seçilemedi:', e);
    setLabel('Klasör seçilemedi · ' + ((e && e.name) || 'hata'));
    toast(dlPickErrorText(e), 'err');
    return;
  }
  if (!handle) { setLabel(dlFolder ? dlFolderLabel() : 'Klasör seçilmedi'); return; }
  dlFolder = handle;                                   // seçim kesin: hemen benimse
  dlFolderName = handle.name || 'Seçili klasör';
  dlFolderPerm = true;
  renderDownloadFolderUi();                            // etiket şimdi güncellenir
  toast('Klasör seçildi: ' + dlFolderName);
  try { await DB.kvPut(FS_FOLDER_KEY, { handle, name: dlFolderName, at: Date.now() }); }
  catch (e) { console.warn('[FadeWave] klasör tutamacı saklanamadı:', e); }
  store.set('dlTargetChoice', 'folder');       // hedef bir kez seçildi: bir daha sorulmaz
  const canWrite = await dlFolderProbeWrite(handle);
  dlFolderPerm = canWrite !== false;
  renderDownloadFolderUi();
  if (dlFolderPerm) toast('Klasör hazır — dosyalar buraya yazılacak: ' + dlFolderName);
  else toast('Klasör seçildi ama yazma izni yok — adres çubuğundan site iznini kontrol et', 'err');
}

/* Gerçekten yazılabiliyor mu? Kısa bir deneme dosyası yazıp hemen siler. */
async function dlFolderProbeWrite(handle) {
  const name = '.fadewave-yazma-testi';
  try {
    const fh = await handle.getFileHandle(name, { create: true });
    const w = await fh.createWritable();
    await w.write('ok');
    await w.close();
    const f = await fh.getFile();
    try { await handle.removeEntry(name); } catch (e) {}
    return !!(f && f.size === 2);
  } catch (e) {
    console.warn('[FadeWave] klasöre yazma sınaması başarısız:', e);
    return false;
  }
}

async function resetDownloadFolder() {
  dlFolder = null;
  dlFolderName = '';
  dlFolderPerm = false;
  try { await DB.kvDel(FS_FOLDER_KEY); } catch (e) {}
  store.del('dlTargetDeclined');          // eski bayrak
  store.del('dlTargetChoice');            // sıfırlandı → "nereye" sorusu bir kez daha çıkar
  renderDownloadFolderUi();
  toast('İndirme klasörü sıfırlandı — dosyalar tarayıcı indirmelerine gider');
}

/* İzin doğrula; gerekirse iste (yalnız kullanıcı jesti içinde anlamlı) */
async function ensureDlFolder() {
  if (!dlFolder) return false;
  dlFolderPerm = await dlFolderCheckPerm(dlFolder, true);
  renderDownloadFolderUi();
  return !!dlFolderPerm;
}

/* --------------- İndirme hedefi: dosya gerçekten nereye yazılacak? ---------
   Klasör seçiliyse oraya, Android köprüsü varsa Music/FadeWave altına yazılır.
   Hiçbiri yoksa (ve kullanıcı daha önce "tarayıcıya indir" demediyse) bir kez
   sorulur. Toplu indirmede klasör seçilmezse dosyalar cihaza hiç yazılmaz:
   40 parça için 40 indirme penceresi açmak yerine yalnız uygulama içi
   çevrimdışı depoda kalır — ve bu, iş çubuğunda açıkça yazar. */
let dlPermWarned = false;      // izin uyarısı bu oturumda bir kez sorulur
async function askDownloadTarget(opts) {
  const o = opts || {};
  if (androidAudioBridge()) return { kind: 'android' };
  const chosen0 = store.get('dlTargetChoice', '');
  if (dlFolder && await ensureDlFolder()) return { kind: 'folder' };
  /* Klasör seçilmiş ama tarayıcı izni düşmüş (genelde tarayıcı yeniden açılınca):
     hedefi baştan sormak yerine izni tazelemeyi dene. Aksi hâlde dosyalar
     sessizce hiç yazılmaz ve her şey "offline" görünür — kullanıcı klasörde
     dosya bulamaz. */
  if (chosen0 === 'folder' && dlFolder && !dlPermWarned) {
    dlPermWarned = true;
    const again = await confirmDialog({
      title: 'Klasör izni gerekiyor',
      text: `“${dlFolderLabel() || 'Seçili klasör'}” için yazma izni düşmüş. Ses dosyaları oraya ancak izin verirsen yazılır; izin vermezsen dosya klasöre hiç inmez (yalnız FadeWave’in çevrimdışı deposunda kalır).`,
      ok: 'İzni ver',
      cancel: 'Yalnız uygulamada sakla',
      danger: false,
      icon: 'folder-open'
    });
    if (again) await ensureDlFolder();
    if (dlFolder && dlFolderPerm) return { kind: 'folder' };
    toast('Klasör izni verilmedi — dosyalar klasöre yazılmayacak', 'err');
    return { kind: o.bulk ? 'app' : 'browser' };
  }
  if (!fsFolderSupported()) return { kind: o.bulk ? 'app' : 'browser' };
  /* Hedef BİR KEZ seçilir: sonraki indirmelerde bu soru bir daha çıkmaz.
     Klasör silinmiş/izni düşmüşse bile soru tekrarlanmaz; dosya tarayıcı
     indirmelerine (toplu işte uygulama deposuna) düşer ve nereye gittiği
     toast ile iş çubuğunda yazmaya devam eder. Değiştirmek için İndirilenler →
     “Kayıt yeri” ya da Ayarlar → Veri → İndirme Klasörü Seç. */
  if (store.get('dlTargetChoice', '')) return { kind: o.bulk ? 'app' : 'browser' };
  const ok = await confirmDialog({
    title: 'Dosyalar nereye kaydedilsin?',
    text: o.bulk
      ? `${o.reason || 'İndirilecek parçalar'} için bir klasör seçebilirsin: her şarkı “<klasör>/<liste>/” altına yazılır. Klasör seçmezsen ses dosyaları cihaza inmez, yalnız FadeWave’in çevrimdışı deposunda kalır.`
      : 'Dosya, seçtiğin klasörün altında liste adıyla açılan alt klasöre yazılır. Klasör seçmezsen tarayıcının indirme klasörüne (genelde İndirilenler) iner; oranın tam yolu tarayıcı tarafından gizlenir.',
    ok: 'Klasör seç',
    cancel: o.bulk ? 'Uygulamada sakla' : 'Tarayıcıya indir',
    danger: false,
    icon: 'folder-open'
  });
  if (ok) {
    await pickDownloadFolder();
    if (dlFolder && dlFolderPerm) return { kind: 'folder' };
    return { kind: o.bulk ? 'app' : 'browser' };
  }
  store.set('dlTargetChoice', o.bulk ? 'app' : 'browser');   // bir daha sorma
  return { kind: o.bulk ? 'app' : 'browser' };
}

/* Kaydedilen dosyanın görünen tam yolu (toast / ilerleme metni) */
function dlSavedLabel(saved) {
  if (!saved) return '';
  if (saved.to === 'android') return `${saved.folder || 'Music/FadeWave'}/${saved.name}`;
  if (saved.to === 'folder') return `${saved.folder || dlFolderLabel()}/${saved.name}`;
  return `${saved.name} · tarayıcının indirme klasörü (genelde İndirilenler)`;
}

/* Toplu indirme için hedef klasörün kısa adı */
function dlDestLabelFor(listName) {
  const sub2 = cleanFolderName(listName || 'İndirilenler');
  if (androidAudioBridge()) return `Music/FadeWave/${sub2}`;
  if (dlFolder) return `${dlFolderLabel() || 'Seçili klasör'}/${sub2}`;
  return 'uygulama içi çevrimdışı depo (dosya klasörü yok)';
}

/* Aynı adlı dosya varsa "ad (2).m4a" gibi benzersiz ad üret */
async function uniqueFileHandle(dir, fname) {
  const dot = fname.lastIndexOf('.');
  const base = dot > 0 ? fname.slice(0, dot) : fname;
  const ext = dot > 0 ? fname.slice(dot) : '';
  for (let i = 1; i <= 60; i++) {
    const name = i === 1 ? fname : `${base} (${i})${ext}`;
    try {
      await dir.getFileHandle(name);            // varsa bir sonraki ada geç
    } catch (e) {
      return dir.getFileHandle(name, { create: true });
    }
  }
  return dir.getFileHandle(fname, { create: true });
}

/* Blob'u seçili klasörün altındaki liste klasörüne yaz.
   File System Access API: önce liste adında alt klasör açılır
   (getDirectoryHandle(cleanName, { create: true })), dosya oraya yazılır. */
async function writeBlobToFolder(blob, fname, playlistName) {
  const listName = cleanFolderName(playlistName);
  const subDirHandle = await dlFolder.getDirectoryHandle(listName, { create: true });
  const fh = await uniqueFileHandle(subDirHandle, fname);
  const w = await fh.createWritable();
  try {
    await w.write(blob);
  } finally {
    await w.close();
  }
  /* Gerçekten yazıldı mı? Disk dolu / izin düşmüş / akış kapanmamış olabilir.
     Boş dosya "yazıldı" sayılmaz: çağıran taraf hatayı görüp kullanıcıya söyler. */
  try {
    const f = await fh.getFile();
    if (!f || !f.size) throw new Error('EMPTYFILE');
  } catch (e) {
    if (e && e.message === 'EMPTYFILE') throw e;
    console.warn('[FadeWave] yazılan dosya doğrulanamadı:', e);   // getFile yoksa devam
  }
  return (fh.name || fname);
}

/* Tek giriş noktası: Android köprüsü → seçili klasör/alt klasör → <a download>.
   Her yolda playlistName (temizlenmiş liste adı) iletilir. */
async function deliverBlob(blob, fname, playlistName) {
  if (!blob || !blob.size) throw new Error('NOFILE');
  const listName = cleanFolderName(playlistName);
  if (androidAudioBridge()) {
    try {
      await saveAudioViaBridge(blob, fname, listName);
      return { to: 'android', name: fname, playlist: listName, folder: `Music/FadeWave/${listName}` };
    } catch (e) {
      /* köprü hatası: klasör/tarayıcı yoluna düş (veri kaybolmasın) */
      console.warn('[FadeWave] Android köprüsüne yazılamadı:', e);
    }
  }
  if (await ensureDlFolder()) {
    try {
      const name = await writeBlobToFolder(blob, fname, listName);
      return { to: 'folder', name, playlist: listName, folder: `${dlFolderLabel()}/${listName}` };
    } catch (e) {
      /* izin düştü / klasör silindi / kota: klasik indirmeye düş (veri kaybolması) */
      console.warn('[FadeWave] klasöre yazılamadı, tarayıcı indirmesine düşülüyor:', e);
      if (e && (e.name === 'NotAllowedError' || e.name === 'SecurityError')) dlFolderPerm = false;
      renderDownloadFolderUi();
    }
  }
  saveBlobToDevice(blob, fname);
  return { to: 'browser', name: fname, playlist: listName };
}

/* Cihazda (IndexedDB’de) duran çevrimdışı kopyaları seçili klasöre DOSYA olarak
   yaz. "Hepsi offline görünüyor ama klasörde dosya yok" durumunun onarımı:
   yeniden indirme yok, internet gerekmez. */
async function writeOfflineFilesToFolder(opts) {
  const o = opts || {};
  const recs = (state.offline || []).filter(r => r && r.blob && r.blob.size);
  if (!recs.length) { toast('Yazılacak çevrimdışı dosya yok', 'err'); return { ok: 0, fail: 0 }; }
  if (!fsFolderSupported()) {
    toast('Tarayıcın klasöre yazmayı desteklemiyor (Chrome/Edge gerekir)', 'err');
    return { ok: 0, fail: 0 };
  }
  if (!dlFolder || !(await ensureDlFolder())) {
    if (!o.silent) {
      const go = await confirmDialog({
        title: 'Dosyalar hangi klasöre yazılsın?',
        text: `${recs.length} çevrimdışı parça, seçtiğin klasörün altında liste adıyla açılan alt klasörlere dosya olarak yazılacak.`,
        ok: 'Klasör seç',
        danger: false,
        icon: 'folder-open'
      });
      if (!go) return { ok: 0, fail: 0, cancelled: true };
    }
    await pickDownloadFolder();
    if (!dlFolder || !dlFolderPerm) { toast('Klasör seçilmedi — dosyalar yazılmadı', 'err'); return { ok: 0, fail: 0, cancelled: true }; }
  }
  let ok = 0, fail = 0;
  dlProgStart(`${recs.length} çevrimdışı dosya yazılıyor`, dlFolderLabel());
  for (let i = 0; i < recs.length; i++) {
    const rec = recs[i];
    const t = (state.downloads || []).find(x => x && x.key === rec.offlineOf)
      || findLibraryTrack(rec.offlineOf)
      || { key: rec.offlineOf, source: 'youtube', title: rec.title, artist: rec.artist };
    const listName = cleanFolderName(playlistNameForTrack(t));
    const fname = dlFileName(t, /\.webm$/i.test(rec.name || '') ? 'weba' : 'm4a');
    try {
      const saved = await deliverBlob(rec.blob, fname, listName);   // klasör hâlâ geçerli
      if (saved && saved.to === 'folder') ok++;
      else fail++;
      /* İndirilenler kaydına gerçek dosya yolunu işle */
      const rec2 = (state.downloads || []).find(x => x && x.key === rec.offlineOf);
      if (rec2 && saved && saved.to === 'folder') {
        rec2.fileTo = 'folder';
        rec2.filePath = `${saved.folder || dlFolderLabel()}/${saved.name}`;
        rec2.fileAt = Date.now();
      }
    } catch (e) {
      fail++;
      console.warn('[FadeWave] dosya klasöre yazılamadı:', fname, e);
    }
    dlProgSet(Math.round(((i + 1) / recs.length) * 100), `${i + 1} / ${recs.length}`);
  }
  try { saveDownloads(); } catch (e) {}
  dlProgDone({ to: 'folder', name: `${ok} dosya yazıldı`, folder: dlFolderLabel() });
  if (ok) toast(`${ok} dosya klasöre yazıldı → ${dlFolderLabel()}/${fail ? ` · ${fail} tanesi yazılamadı` : ''}`.trim(), fail ? 'err' : 'ok');
  else toast('Dosyalar klasöre yazılamadı — izni kontrol edip tekrar dene', 'err');
  renderAllLists();
  return { ok, fail };
}

/* YouTube dosya adı: "Sanatçı - Şarkı adı" biçiminde dosya adı */
function dlFileName(t, ext) {
  const artist = String((t && t.artist) || '').trim();
  const title = String((t && t.title) || 'ses').trim();
  const base = artist && artist.toLowerCase() !== 'bilinmeyen sanatçı'
    ? `${artist} - ${title}`
    : title;
  return safeFileName(base) + '.' + (ext === 'weba' ? 'webm' : 'm4a');
}

/* --------------- Tek şarkı indirme ilerlemesi (yüzde çubuğu) --------------- */
let dlProgHideT = 0;
let dlDestNow = '';            // dosyanın yazılacağı/yazıldığı yer
function dlProgStart(title, dest) {
  const box = $('#dl-prog');
  if (!box) return;
  clearTimeout(dlProgHideT);
  dlDestNow = dest || '';
  box.hidden = false;
  const t = $('#dl-prog-title'); if (t) t.textContent = title ? `“${title}” indiriliyor…` : 'İndiriliyor…';
  const p = $('#dl-prog-pct'); if (p) p.textContent = '0%';
  const f = $('#dl-prog-fill'); if (f) f.style.width = '0%';
  const n = $('#dl-prog-note');
  if (n) n.textContent = 'Ses akışı hazırlanıyor…' + (dlDestNow ? ` → ${dlDestNow}` : '');
  icons();
}

function dlProgSet(pct, note) {
  const box = $('#dl-prog');
  if (!box || box.hidden) return;
  const p = clamp(Math.round(+pct || 0), 0, 100);
  const f = $('#dl-prog-fill'); if (f) f.style.width = p + '%';
  const pc = $('#dl-prog-pct'); if (pc) pc.textContent = p + '%';
  const n = $('#dl-prog-note');
  if (n) n.textContent = (note != null ? note : '') + (dlDestNow ? ` → ${dlDestNow}` : '');
}

function dlProgDone(saved) {
  const box = $('#dl-prog');
  if (!box) return;
  const label = saved ? dlSavedLabel(saved) : '';
  dlDestNow = '';
  dlProgSet(100, label ? `Kaydedildi: ${label}` : 'Kaydedildi');
  clearTimeout(dlProgHideT);
  dlProgHideT = setTimeout(() => { box.hidden = true; }, 2600);
}

function dlProgFail() {
  const box = $('#dl-prog');
  if (!box) return;
  clearTimeout(dlProgHideT);
  dlProgHideT = setTimeout(() => { box.hidden = true; }, 1200);
}

/* ============ 2. Anahtarsız YouTube arama (Piped + Invidious) ============
   Spotify aktarımı YouTube Data API anahtarı istemez: arama, ses akışıyla
   aynı topluluk örnekleri üzerinden yapılır. Çalışan host hatırlanır, sırayla
   ve küçük gecikmelerle istek atılır (rate-limit yememek için). */
function fwNormText(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/\(official[^)]*\)|\[[^\]]*\]/g, ' ')
    .replace(/[^a-z0-9ğüşıöçâîû]+/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

async function pipedSearchHits(host, q, ms) {
  const j = await fetchJson(`https://${host}/search?q=${encodeURIComponent(q)}&filter=music_songs`, ms);
  const list = (j && (Array.isArray(j.items) ? j.items : j.relatedStreams)) || [];
  return list.map(it => {
    if (!it) return null;
    const url = String(it.url || '');
    const m = /[?&]v=([A-Za-z0-9_-]{8,})/.exec(url) || /\/watch\/([A-Za-z0-9_-]{8,})/.exec(url);
    const videoId = it.videoId || (m && m[1]) || (/^[A-Za-z0-9_-]{11}$/.test(String(it.id || '')) ? it.id : '');
    if (!videoId) return null;
    return {
      videoId,
      title: String(it.title || 'Bilinmeyen parça'),
      artist: String(it.uploaderName || it.uploader || ''),
      duration: +it.duration || 0,
      thumb: it.thumbnail || (videoId ? `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg` : '')
    };
  }).filter(Boolean);
}

async function invidiousSearchHits(host, q, ms) {
  const j = await fetchJson(`https://${host}/api/v1/search?q=${encodeURIComponent(q)}&type=video`, ms);
  const list = Array.isArray(j) ? j : [];
  return list.filter(it => it && it.videoId && !it.liveNow).map(it => ({
    videoId: String(it.videoId),
    title: String(it.title || 'Bilinmeyen parça'),
    artist: String(it.author || it.uploader || ''),
    duration: +it.lengthSeconds || 0,
    thumb: (it.videoThumbnails && it.videoThumbnails[0] && it.videoThumbnails[0].url)
      || `https://i.ytimg.com/vi/${it.videoId}/mqdefault.jpg`
  }));
}

/* Eşleşme puanı: şarkı adı + sanatçı sorguda ne kadar geçiyorsa o kadar iyi */
function searchHitScore(artist, title, hit) {
  const hay = fwNormText(`${hit.title} ${hit.artist}`);
  let sc = 0;
  const t = fwNormText(title);
  const a = fwNormText(artist);
  if (t && hay.indexOf(t) >= 0) sc += 8;
  if (a && hay.indexOf(a) >= 0) sc += 5;
  t.split(' ').filter(w => w.length > 1).forEach(w => { if (hay.indexOf(w) >= 0) sc += 1.5; });
  a.split(' ').filter(w => w.length > 1).forEach(w => { if (hay.indexOf(w) >= 0) sc += 1; });
  if (/official|audio|lyrics|topic/i.test(hit.title)) sc += 1.5;
  return sc;
}

let spotifySearchPiped = '';       // son çalışan arama host'ları (sticky)
let spotifySearchInv = '';

/* Ham arama isabetini uygulama parçasına çevir: başlık/sanatçı ayrımı
   YouTube API yolundaki splitTitle ile aynı kuralları kullanır. */
function keylessHitTrack(h) {
  const clean = (typeof splitTitle === 'function')
    ? splitTitle(h.title, h.artist)
    : { title: h.title, artist: h.artist };
  return {
    key: 'yt:' + h.videoId, source: 'youtube', videoId: h.videoId,
    title: clean.title || h.title, artist: clean.artist || 'Bilinmeyen sanatçı',
    duration: +h.duration || 0, thumb: h.thumb
  };
}

/* Anahtarsız arama LİSTESİ: ana arama kutusu, canlı arama ve Keşfet
   zenginleştirmesi buradan beslenir. İlk yanıt veren örnek kullanılır;
   sağlıklı host sıralaması ve iki vuruş kuralı aynen geçerlidir. */
async function ytSearchKeylessList(query, opts) {
  const o = opts || {};
  const q = String(query || '').trim();
  if (!q) return [];
  const ms = o.ms || 6500;
  const limit = clamp(+o.limit || 20, 1, 30);
  /* Toplam bütçe: her ölü örnek 6,5 sn bekletirse arama dakikalarca sürer.
     Bütçe dolunca sıradaki örnekler denenmeden dürüstçe "sonuç yok" dönülür. */
  const deadline = performance.now() + (+o.budget || 8000);
  const piped = ytRankHosts(ytAllPipedHosts()).filter(h => !ytHostDown(h));
  const inv = ytRankHosts(ytAllAudioHosts()).filter(h => !ytHostDown(h));
  const tries = [];
  if (spotifySearchPiped) tries.push({ kind: 'piped', host: spotifySearchPiped });
  piped.forEach(h => { if (h !== spotifySearchPiped) tries.push({ kind: 'piped', host: h }); });
  if (spotifySearchInv) tries.push({ kind: 'inv', host: spotifySearchInv });
  inv.forEach(h => { if (h !== spotifySearchInv) tries.push({ kind: 'inv', host: h }); });

  for (const t of tries) {
    if (o.signal && o.signal.aborted) return [];
    const left = deadline - performance.now();
    if (left < 700) break;
    const t0 = performance.now();
    let hits = [];
    try {
      const perTry = Math.min(ms, left);
      hits = t.kind === 'piped'
        ? await pipedSearchHits(t.host, q, perTry)
        : await invidiousSearchHits(t.host, q, perTry);
    } catch (e) { hits = []; }
    if (!hits.length) { ytHostBad(t.host); continue; }
    ytHostOk(t.host, performance.now() - t0);
    if (t.kind === 'piped') spotifySearchPiped = t.host; else spotifySearchInv = t.host;
    const seen = new Set();
    const list = [];
    hits.forEach(h => {
      if (!h || !h.videoId || seen.has(h.videoId)) return;
      seen.add(h.videoId);
      list.push(keylessHitTrack(h));
    });
    if (o.artist || o.title) {
      const score = x => searchHitScore(o.artist || '', o.title || q, x);
      list.sort((a, b) => score(b) - score(a));
    }
    return list.slice(0, limit);
  }
  return [];
}

/* Tek en iyi eşleşme (Spotify aktarımı, Apple Music içe aktarma) */
async function ytSearchKeyless(query, opts) {
  const list = await ytSearchKeylessList(query, Object.assign({ limit: 6 }, opts || {}));
  return list.length ? list[0] : null;
}

/* ============ 3. Spotify çalma listesi → YouTube aktarımı ============
   Spotify Web API / token yok: embed sayfasının HTML'i CORS proxy'leri
   üzerinden alınır, gömülü JSON'daki şarkı adı + sanatçı çiftleri ayrıştırılır,
   her biri için Piped/Invidious araması yapılır ve yeni bir liste oluşturulur. */
const SPOTIFY_PROXIES = [
  'https://api.cors.lol/?url=',
  'https://api.codetabs.com/v1/proxy?quest=',
  'https://api.allorigins.win/raw?url=',
  'https://corsproxy.io/?url='
];

function spotifyPlaylistId(input) {
  const s = String(input || '').trim();
  const m = /playlist\/([A-Za-z0-9]{16,40})/.exec(s)
    || /spotify:playlist:([A-Za-z0-9]{16,40})/.exec(s)
    || /^([A-Za-z0-9]{16,40})$/.exec(s);
  return m ? m[1] : '';
}

async function fetchTextViaProxy(url, ms) {
  /* Proxy'ler PARALEL yarışır: biri yavaş/ölüyse diğeri bekletmeden sonucu
     getirir (sırayla denemek 12 sn'lik zaman aşımlarını üst üste bindiriyordu).
     firstOk() ilk başarılı yanıtı döndürür; kalan istekler bütçe dolunca düşer. */
  const budget = ms || 12000;
  const ctrl = new AbortController();
  const timer = setTimeout(() => { try { ctrl.abort(); } catch (e) {} }, budget);
  const attempts = SPOTIFY_PROXIES.map(prefix => (async () => {
    const ac = new AbortController();
    const onOuter = () => { try { ac.abort(); } catch (e) {} };
    ctrl.signal.addEventListener('abort', onOuter, { once: true });
    try {
      const r = await fetch(prefix + encodeURIComponent(url), { signal: ac.signal });
      if (!r.ok) return '';
      const txt = await r.text();
      if (!txt || txt.length < 200) return '';
      /* bazı proxy'ler JSON sarmalayıcı döndürür: {contents:"..."} */
      const t = txt.trim();
      if (t.charAt(0) === '{' && t.indexOf('__NEXT_DATA__') < 0) {
        try {
          const j = JSON.parse(t);
          const inner = j && (j.contents || j.data || j.body);
          if (typeof inner === 'string' && inner.length > 200) return inner;
        } catch (e) {}
      }
      return txt;
    } catch (e) {
      return '';                                   // bu proxy başarısız
    } finally {
      ctrl.signal.removeEventListener('abort', onOuter);
    }
  })());
  try {
    return (await firstOk(attempts)) || '';
  } finally {
    clearTimeout(timer);
  }
}

function jsonUnescape(s) {
  try { return JSON.parse('"' + String(s).replace(/"/g, '\\"') + '"'); } catch (e) { return String(s); }
}

function spotifyJsonBlobs(html) {
  const out = [];
  const push = txt => { if (!txt) return; try { out.push(JSON.parse(txt)); } catch (e) {} };
  const next = /<script[^>]*id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/i.exec(html);
  if (next) push(next[1]);
  if (!out.length) {
    const any = /<script[^>]*type="application\/json"[^>]*>([\s\S]*?)<\/script>/gi;
    let m;
    while ((m = any.exec(html))) push(m[1]);
  }
  const ent = /Spotify\.Entity\s*=\s*(\{[\s\S]*?\})\s*;?\s*<\/script>/.exec(html);
  if (ent) push(ent[1]);
  return out;
}

function spotifyArtistOf(node) {
  if (!node || typeof node !== 'object') return '';
  if (typeof node.subtitle === 'string' && node.subtitle.trim()) return node.subtitle.trim();
  if (typeof node.artistName === 'string' && node.artistName.trim()) return node.artistName.trim();
  if (typeof node.artist === 'string' && node.artist.trim()) return node.artist.trim();
  if (Array.isArray(node.artists)) {
    return node.artists.map(a => (a && (a.name || (a.profile && a.profile.name))) || '').filter(Boolean).join(', ');
  }
  return '';
}

/* Gömülü JSON'u derinlemesine tara: trackList / spotify:track kayıtları */
function deepSpotifyTracks(node, out, depth) {
  if (!node || depth > 14 || out.length > 400) return;
  if (Array.isArray(node)) { node.forEach(n => deepSpotifyTracks(n, out, depth + 1)); return; }
  if (typeof node !== 'object') return;
  const title = typeof node.title === 'string' ? node.title
    : (typeof node.trackName === 'string' ? node.trackName : '');
  const uri = typeof node.uri === 'string' ? node.uri : '';
  const artist = spotifyArtistOf(node);
  const isTrack = uri.indexOf('spotify:track:') === 0 || node.type === 'track'
    || (Array.isArray(node.artists) && typeof node.name === 'string');
  if (title.trim() && isTrack) out.push({ title: title.trim(), artist });
  Object.keys(node).forEach(k => {
    if (k === 'title' || k === 'subtitle' || k === 'name') return;   // kendi alanları: tekrar tarama
    deepSpotifyTracks(node[k], out, depth + 1);
  });
}

function deepSpotifyName(node, depth) {
  if (!node || depth > 12) return '';
  if (typeof node !== 'object') return '';
  if (Array.isArray(node)) {
    for (const n of node) { const v = deepSpotifyName(n, depth + 1); if (v) return v; }
    return '';
  }
  if (Array.isArray(node.trackList) && typeof node.name === 'string' && node.name.trim()) return node.name.trim();
  for (const k of Object.keys(node)) {
    const v = deepSpotifyName(node[k], depth + 1);
    if (v) return v;
  }
  return '';
}

function dedupeSpotifyTracks(list) {
  const seen = new Set();
  return (list || []).filter(t => {
    if (!t || !t.title) return false;
    const k = (t.artist || '').toLowerCase() + '::' + t.title.toLowerCase();
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

function spotifyRegexTracks(html) {
  const out = [];
  const re = /"title"\s*:\s*"((?:[^"\\]|\\.)*)"\s*,\s*"subtitle"\s*:\s*"((?:[^"\\]|\\.)*)"/g;
  let m;
  while ((m = re.exec(html))) {
    out.push({ title: jsonUnescape(m[1]).trim(), artist: jsonUnescape(m[2]).trim() });
    if (out.length > 400) break;
  }
  return out;
}

function spotifyParse(html) {
  let name = '';
  const tracks = [];
  spotifyJsonBlobs(html).forEach(j => {
    if (!name) name = deepSpotifyName(j, 0);
    deepSpotifyTracks(j, tracks, 0);
  });
  let list = dedupeSpotifyTracks(tracks);
  if (!list.length) list = dedupeSpotifyTracks(spotifyRegexTracks(html));
  return { name, tracks: list };
}

/* ---------- Sağlayıcı sağlığı + kendi uç nokta arayüzü ---------- */
function renderProviderTools() {
  const box = $('#yt-health');
  if (box && typeof ytHealthSnapshot === 'function') {
    const s = ytHealthSnapshot();
    const rate = s.rate < 0 ? '—' : s.rate + '%';
    const label = r => r.state === 'ok' ? 'sağlıklı'
      : r.state === 'down' ? 'atlandı'
      : r.state === 'fail' ? 'hatalı' : 'bilinmiyor';
    const rows = s.rows.slice(0, 10).map(r => {
      const dot = r.state === 'ok' ? 'ok' : (r.state === 'down' || r.state === 'fail') ? 'bad' : '';
      return `<div class="yh-row"><span class="yh-dot ${dot}"></span>` +
        `<span class="yh-host" title="${esc(r.host)}">${esc(r.host)}${r.custom ? ' · kendi' : ''}</span>` +
        `<span class="yh-meta">${label(r)}${r.ms ? ' · ' + r.ms + ' ms' : ''}</span></div>`;
    }).join('');
    box.innerHTML = `<div class="yh-sum"><b>${rate}</b> son ${s.plays || 0} çözümlemede başarılı` +
      (s.median ? ` · medyan ${s.median} ms` : '') +
      (s.p95 ? ` · p95 ${s.p95} ms` : '') + `</div>` +
      (rows || '<div class="yh-row"><span class="yh-meta">Henüz sağlayıcı kaydı yok — bir şarkı çal veya “Şimdi test et”.</span></div>');
  }
  const list = $('#yt-custom-list');
  if (list) {
    const hosts = (typeof ytCustomHosts === 'function') ? ytCustomHosts() : [];
    list.innerHTML = hosts.map(h =>
      `<span class="yh-chip">${esc(h.host)} <small>${h.kind === 'piped' ? 'Piped' : 'Invidious'}</small></span>`
    ).join('');
  }
}

let spotifyImpBusy = false;

function spotifyState(html, kind, compact) {
  const box = $('#spotify-state');
  if (!box) return;
  if (!html) { box.hidden = true; box.innerHTML = ''; box.className = 'state-box'; return; }
  box.hidden = false;
  box.className = 'state-box' + (kind === 'err' ? ' err' : '') + (compact ? ' is-compact' : '');
  box.innerHTML = html;
  icons();
}

function spotifyProgress(pct, note) {
  const box = $('#spotify-progress');
  if (!box) return;
  box.hidden = false;
  const p = clamp(Math.round(+pct || 0), 0, 100);
  const bar = $('#spotify-bar'); if (bar) bar.style.width = p + '%';
  const pc = $('#spotify-pct'); if (pc) pc.textContent = p + '%';
  const n = $('#spotify-note'); if (n) n.textContent = note || '';
}

/* ---------- Spotify aktarımı: yarıda kalmayan iş ----------
   Liste ve o ana kadar eşleşen şarkılar localStorage'da tutulur; eşleşmeler
   bulundukça hedef listeye yazılır. Sekme kapanırsa/ağ koparsa iş kaybolmaz:
   modal "Kaldığın yerden devam et" sunar. */
const SPOTIFY_JOB_KEY = 'spotifyJob';
let spotifyJob = null, spotifyAbort = false;

function spotifyJobLoad() {
  const j = store.get(SPOTIFY_JOB_KEY, null);
  return j && Array.isArray(j.tracks) && j.tracks.length ? j : null;
}
function spotifyJobSave() {
  if (!spotifyJob) { store.del(SPOTIFY_JOB_KEY); return; }
  store.set(SPOTIFY_JOB_KEY, {
    id: spotifyJob.id, listName: spotifyJob.listName, tracks: spotifyJob.tracks,
    found: spotifyJob.found, failed: spotifyJob.failed, done: spotifyJob.done,
    playlistId: spotifyJob.playlistId, startedAt: spotifyJob.startedAt
  });
}
function spotifyJobUi(note) {
  const box = $('#spotify-actions'), n = $('#spotify-job-note'), res = $('#btn-spotify-resume');
  const on = !!spotifyJob;
  if (box) box.hidden = !on;
  if (res) res.hidden = !on || spotifyImpBusy || spotifyJob.done >= spotifyJob.tracks.length;
  if (n) {
    n.textContent = note || (on
      ? `${spotifyJob.done} / ${spotifyJob.tracks.length} tarandı · ${spotifyJob.found.length} eşleşti`
      : '');
  }
  icons();
}
function spotifyJobPlaylist() {
  if (!spotifyJob) return null;
  let p = findPlaylist(spotifyJob.playlistId);
  if (!p) {
    p = createPlaylist((spotifyJob.listName || 'Spotify listesi').slice(0, 60));
    spotifyJob.playlistId = p.id;
  }
  return p;
}
function spotifyJobFlush() {
  if (!spotifyJob) return;
  const p = spotifyJobPlaylist();
  if (!p) return;
  const keys = new Set(p.items.map(t => t.key));
  (spotifyJob.found || []).forEach(hit => {
    if (!hit || !hit.videoId) return;
    const rec = ensurePlaylistTrack(hit);
    if (rec && !keys.has(rec.key)) { p.items.push(rec); keys.add(rec.key); }
  });
  savePlaylists();
  renderPlaylists();
}

async function runSpotifyJob() {
  const job = spotifyJob;
  if (!job) return;
  const total = job.tracks.length;
  spotifyJobPlaylist();
  spotifyJobSave();
  const go = $('#btn-spotify-go');
  if (go) { go.disabled = true; go.innerHTML = '<span class="spinner"></span> Aktarılıyor'; }
  try {
    spotifyState(`<span class="spinner"></span> ${total} şarkı — YouTube eşleşmeleri aranıyor…`, null, true);
    for (let i = job.done; i < total; i++) {
      if (spotifyAbort) break;
      const s = job.tracks[i];
      spotifyProgress(6 + Math.round((i / total) * 92),
        `${i + 1} / ${total} · ${s.artist || 'Bilinmeyen sanatçı'} — ${s.title}`);
      const q = `${s.artist ? s.artist + ' - ' : ''}${s.title} audio`;
      let hit = null;
      try { hit = await ytSearchKeyless(q, { artist: s.artist, title: s.title }); } catch (e) { hit = null; }
      if (hit && hit.videoId && !(job.found || []).some(x => x.videoId === hit.videoId)) {
        job.found.push(hit);
        if (job.found.length % 3 === 0) spotifyJobFlush();
      } else if (!hit) {
        job.failed.push({ title: s.title, artist: s.artist });
      }
      job.done = i + 1;
      if (job.done % 5 === 0) spotifyJobSave();
      spotifyJobUi();
      if (i < total - 1) await new Promise(r => setTimeout(r, 320));
    }
    spotifyJobFlush();
    spotifyJobSave();

    if (spotifyAbort) {
      spotifyProgress(Math.round((job.done / total) * 100), 'Duraklatıldı');
      spotifyState(`Aktarım durduruldu. ${job.found.length} şarkı “${esc(job.listName)}” listesinde; ` +
        `${job.tracks.length - job.done} şarkı kaldı.`, null, true);
      spotifyJobUi('Durduruldu — devam ettiğinde buradan sürer');
      toast('Aktarım durduruldu — kaldığın yerden devam edebilirsin');
      return;
    }

    const matched = job.found.length, failedN = job.failed.length, plId = job.playlistId;
    const listName = job.listName;
    spotifyProgress(100, `${matched} şarkı aktarıldı`);
    spotifyState(`✅ ${matched} şarkı “${esc(listName)}” listesine aktarıldı` +
      (failedN ? ` · ${failedN} şarkı eşleşmedi (tekrar denemek için listeyi yeniden aktar)` : ''), null, true);
    spotifyJob = null;
    store.del(SPOTIFY_JOB_KEY);
    spotifyJobUi();
    if (!matched) {
      spotifyState('Hiçbir şarkı YouTube’da eşleşmedi — arama örnekleri yanıt vermiyor olabilir. Tekrar dene.', 'err');
      return;
    }
    closeModal('spotify-modal');
    setView('playlists');
    if (plId) openPlaylist(plId);
    toast(`${total} şarkıdan ${matched} tanesi başarıyla aktarıldı`);
  } catch (e) {
    spotifyJobSave();
    spotifyJobUi();
    spotifyState('Aktarım yarıda kaldı: ' + esc((e && e.message) || 'bilinmeyen hata') +
      '. “Kaldığın yerden devam et” ile sürdürebilirsin.', 'err');
  } finally {
    if (go) { go.disabled = false; go.innerHTML = '<i data-lucide="cloud-download"></i> Aktar'; }
    spotifyJobUi();
    icons();
  }
}

async function resumeSpotifyJob() {
  if (spotifyImpBusy) return;
  if (!spotifyJob) spotifyJob = spotifyJobLoad();
  if (!spotifyJob) { spotifyState('Devam eden aktarım yok.', 'err'); return; }
  if (!navigator.onLine) { spotifyState('Çevrimdışısın — aktarım için internet gerekli.', 'err'); return; }
  if (offlineJob.active) { toast('Önce süren indirme bitsin', 'err'); return; }
  spotifyImpBusy = true;
  spotifyAbort = false;
  try { await runSpotifyJob(); }
  finally { spotifyImpBusy = false; spotifyJobUi(); icons(); }
}

function cancelSpotifyJob() {
  if (spotifyImpBusy) { spotifyAbort = true; spotifyJobUi('Durduruluyor…'); return; }
  if (!spotifyJob) { spotifyState(''); return; }
  const job = spotifyJob;
  confirmDialog({
    title: 'Aktarımı bırak',
    text: `“${job.listName}” aktarımı silinsin mi? Şu ana kadar eklenen ${job.found.length} şarkı listende kalır.`,
    ok: 'Bırak'
  }).then(ok => {
    if (!ok) return;
    spotifyJob = null;
    store.del(SPOTIFY_JOB_KEY);
    spotifyJobUi();
    spotifyProgress(0, '');
    spotifyState('Aktarım bırakıldı — eklenen şarkılar listende kaldı.', null, true);
  });
}

async function importSpotifyPlaylist() {
  if (spotifyImpBusy) return;
  const url = ($('#spotify-url') && $('#spotify-url').value) || '';
  const id = spotifyPlaylistId(url);
  if (!id) {
    /* Alan boş + yarım iş varsa: kullanıcı doğal olarak devam etmek istiyor */
    if (spotifyJob) { resumeSpotifyJob(); return; }
    spotifyState('Geçerli bir Spotify çalma listesi bağlantısı değil. Örnek: <code>https://open.spotify.com/playlist/37i9dQ…</code>', 'err');
    return;
  }
  if (!navigator.onLine) {
    spotifyState('Çevrimdışısın — aktarım için internet gerekli.', 'err');
    return;
  }
  if (offlineJob.active) {
    /* Aynı anda liste indirme sürerken arama trafiği eklemeyelim */
    toast('Önce süren indirme bitsin', 'err');
    return;
  }
  if (spotifyJob && spotifyJob.id === id && spotifyJob.done < spotifyJob.tracks.length) {
    spotifyImpBusy = true;
    spotifyAbort = false;
    try { await runSpotifyJob(); }
    finally { spotifyImpBusy = false; spotifyJobUi(); icons(); }
    return;
  }
  spotifyImpBusy = true;
  spotifyAbort = false;
  const go = $('#btn-spotify-go');
  if (go) { go.disabled = true; go.innerHTML = '<span class="spinner"></span> Aktarılıyor'; }
  try {
    spotifyState('<span class="spinner"></span> Spotify sayfası alınıyor…', null, true);
    spotifyProgress(2, 'CORS proxy deneniyor…');
    const html = await fetchTextViaProxy('https://open.spotify.com/embed/playlist/' + encodeURIComponent(id), 12000);
    if (!html) throw new Error('PAGE');

    spotifyProgress(8, 'Şarkılar ayrıştırılıyor…');
    const info = spotifyParse(html);
    if (!info.tracks.length) throw new Error('PARSE');

    spotifyJob = {
      id, listName: info.name || 'Spotify listesi', tracks: info.tracks,
      found: [], failed: [], done: 0, playlistId: null, startedAt: Date.now()
    };
    spotifyJobSave();
    spotifyJobUi('Yeni aktarım');
    await runSpotifyJob();
  } catch (e) {
    const code = e && e.message;
    const msg = code === 'PAGE'
      ? 'Spotify sayfası alınamadı — CORS proxy’leri şu an yanıt vermiyor. Birkaç dakika sonra tekrar dene.'
      : code === 'PARSE'
        ? 'Şarkı listesi ayrıştırılamadı — liste gizli olabilir ya da Spotify sayfa biçimini değiştirdi.'
        : 'Aktarım başlatılamadı: ' + esc((e && e.message) || 'bilinmeyen hata');
    spotifyState(msg, 'err');
    spotifyProgress(0, '');
  } finally {
    spotifyImpBusy = false;
    if (go) { go.disabled = false; go.innerHTML = '<i data-lucide="cloud-download"></i> Aktar'; }
    spotifyJobUi();
    icons();
  }
}

/* ============ Bağlamalar ============ */
function bindSaveEngine() {
  /* İndirme klasörü (Ayarlar → Veri) */
  const pick = $('#btn-dl-folder-pick');
  if (pick) pick.addEventListener('click', pickDownloadFolder);
  const reset = $('#btn-dl-folder-reset');
  if (reset) reset.addEventListener('click', resetDownloadFolder);
  const destBtn = $('#btn-dl-dest');            // İndirilenler görünümündeki “Kayıt yeri”
  if (destBtn) destBtn.addEventListener('click', pickDownloadFolder);
  const dlWriteBtn = $('#btn-dl-write');        // çevrimdışı kopyaları klasöre dök
  if (dlWriteBtn) dlWriteBtn.addEventListener('click', () => writeOfflineFilesToFolder());
  renderDownloadFolderUi();
  loadDownloadFolder();

  /* Kalıcı depolama (Ayarlar → Veri) */
  const persistBtn = $('#btn-storage-persist');
  if (persistBtn) persistBtn.addEventListener('click', () => requestPersistentStorage(true));
  if (typeof renderStoragePersistNote === 'function') renderStoragePersistNote();

  /* Sağlayıcı sağlığı + kendi uç nokta (Ayarlar → API) */
  renderProviderTools();
  const healthBtn = $('#btn-yt-health-refresh');
  if (healthBtn) healthBtn.addEventListener('click', async () => {
    const note = $('#yt-health-note');
    healthBtn.disabled = true;
    if (note) note.textContent = 'Sağlayıcılar sınanıyor…';
    try { await ytHealthCheck(true); } catch (e) {}
    healthBtn.disabled = false;
    if (note) note.textContent = 'Son test: ' + new Date().toLocaleTimeString('tr-TR');
    renderProviderTools();
    toast('Sağlayıcı testi tamamlandı');
  });
  const hostSave = $('#btn-yt-custom-save');
  if (hostSave) hostSave.addEventListener('click', () => {
    const inp = $('#yt-custom-host');
    const r = ytAddCustomHost(inp && inp.value);
    if (!r.ok) { toast(r.msg, 'err'); return; }
    if (inp) inp.value = '';
    renderProviderTools();
    toast(`${r.host} eklendi — ${r.kind === 'piped' ? 'Piped' : 'Invidious'} olarak önce denenecek`);
  });
  const hostReset = $('#btn-yt-custom-reset');
  if (hostReset) hostReset.addEventListener('click', () => {
    ytRemoveCustomHosts();
    renderProviderTools();
    toast('Kendi adreslerin kaldırıldı');
  });

  /* Spotify içe aktarma */
  const openSp = $('#btn-spotify-import');
  if (openSp) openSp.addEventListener('click', () => {
    openModal('spotify-modal');
    spotifyState('');
    spotifyProgress(0, '');
    const box = $('#spotify-progress'); if (box) box.hidden = true;
    spotifyJob = spotifyJobLoad();
    spotifyJobUi();
    if (spotifyJob) {
      spotifyState(`Yarım kalan aktarım: “${esc(spotifyJob.listName)}” · ` +
        `${spotifyJob.done}/${spotifyJob.tracks.length} tarandı, ${spotifyJob.found.length} eşleşti.`, null, true);
    }
    setTimeout(() => { const u = $('#spotify-url'); if (u) u.focus(); }, 60);
  });
  const go = $('#btn-spotify-go');
  if (go) go.addEventListener('click', importSpotifyPlaylist);
  const spResume = $('#btn-spotify-resume');
  if (spResume) spResume.addEventListener('click', resumeSpotifyJob);
  const spCancel = $('#btn-spotify-cancel');
  if (spCancel) spCancel.addEventListener('click', cancelSpotifyJob);
  const spUrl = $('#spotify-url');
  if (spUrl) spUrl.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); importSpotifyPlaylist(); }
  });
}
