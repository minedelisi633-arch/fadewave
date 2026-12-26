# FadeWave — Hibrit Müzik Çalar

**YouTube, yerel dosyalar ve canlı şarkı sözlerini tek havuzda birleştiren, kurulum gerektirmeyen müzik çalar.**

🔗 **Canlı site: [fadewave-tizwow.freebuff.site](https://fadewave-tizwow.freebuff.site)**

FadeWave tek sayfalık, tamamen tarayıcıda çalışan bir müzik uygulamasıdır. Sunucu, veritabanı veya hesap gerektirmez. Kütüphanen, çalma listelerin, beğenilerin ve ayarların yalnızca kendi cihazında (tarayıcı deposu ve IndexedDB) kalır.

---

## Özellikler

### 🎵 Oynatma
- YouTube ses akışı (birden çok sağlayıcı zinciri, prefetch) ve yerel ses dosyaları tek sırada
- Karıştır, tekrar modları, 15 sn ileri/geri, hız/konum kontrolü
- **Akıllı crossfade**, 10 bantlı **ekolayzır** (YouTube sesi için Web Audio)
- Gerçek zamanlı **ses görselleştiricisi** (tepe ve bas/tiz telafili)
- Kuyruk yönetimi, çoklu seçim, sürükle-bırak sıralama
- Klavye kısayolları (boşluk, oklar, M, F, S …)
- **Tam ekran oynatıcı** ve kapaktan türeyen dinamik ambiyans
- Ayrı **pop-out oynatıcı** penceresi ve Document **Picture-in-Picture** desteği

### 📚 Kütüphane
- **Beğenilenler**, çalma listeleri, **Son Çalınanlar**, **İndirilenler**
- **Yerel dosyalar:** sürükle-bırak veya seç, ID3/MP4/Vorbis etiketleri ve gömülü kapak fotoğrafını oku
- **Akıllı listeler:** istatistik, beğeni ve indirmelerden türetilen hazır sıralar
- Çalma listesi içe/dışa aktarma, M3U/CSV dışa aktarma, JSON yedekleme ve geri yükleme
- **Spotify** liste bağlantısından içe aktarma

### 🔎 Keşfet ve Arama
- Canlı arama (YouTube Data API + anahtarsız Piped/Invidious yedeği)
- Kişiselleştirilmiş öneriler ve keşif akışı
- YouTube anahtarını uygulama içinden girme, özel proxy/ana bilgisayar ayarları, **sağlık paneli**

### 🎤 Şarkı Sözleri
- Çok kaynaklı söz arama: **LRCLIB → Netease → Megalobiz → YouTube CC** (otomatik sıra veya tek kaynak)
- Senkron (LRC) sözlerde aktif satır vurgusu ve yumuşak akış
- Başlık temizleme ile yanlış eşleşmeyi önleme
- **Tam ekran sözler**, yazı boyutu ayarı, elle söz arama, çevrimdışı için kayıtlı sözler

### ⬇️ Çevrimdışı
- Tek şarkı veya listeyi **IndexedDB'ye indirme**; ilerleme çubuğu, duraklat/iptal
- **Özel indirme klasörü** seçme (File System Access API), diske yazma
- İndirilen parçalar çevrimdışı oynatılır; çevrimdışı rozeti ve depolama özeti

### 🎨 Görünüm
- 15+ hazır tema (Midnight, OLED Black, Neon Aura, Forest, Mono, Spotify, Vaporwave…)
- **Tema stüdyosu:** kendi rengini seç, kaydet, sil
- Arka plan fotoğrafı, bulanıklık/karartma kaydırıcıları
- Kenar çubuğunu daraltma, oynatıcı yoğunluğu, ilk açılışta **tanıtım turu**

### 📊 İstatistik
- Dinleme istatistikleri ve **Wrapped** özeti (en çok dinlenenler, toplam süre, tür dağılımı)

### 👥 Sosyal (Sunucusuz)
- **FadeWave Connect:** PIN/QR ile iki cihazı eşle; kumanda modu, listeleri paylaş, birlikte dinle (PeerJS)
- **Oda:** 2+ cihaz için ortak oynatma
- **Blend:** arkadaşınla müzik zevki uyumunu hesapla; sunucu yok, sıkıştırılmış davet kodu (`FWB1…`) ile çalışır

### ⏱️ Diğer
- **Uyku zamanlayıcısı** (yumuşak fade-out)
- Tam oynatıcıda ekranı uyanık tutma
- Yıkıcı işlemlerde **geri al** bildirimi
- Tema/yazı tipi: Inter + Space Grotesk

---

## Teknik

- **Saf statik:** HTML + CSS + 23 klasik JS parçası (`js/01-core.js` … `js/99-init.js`). Derleme adımı, npm, çerçeve yok.
- **Sunucu yok:** veriler `localStorage` ve IndexedDB'de. Hesap, PHP, MySQL yok.
- **İkonlar:** Lucide yerel dosyadan yüklenir (`lucide.min.js`); PeerJS ve QR üretici yalnız Connect ekranında istenir.
- **Yayın:** [Freebuff Sites](https://fadewave-tizwow.freebuff.site) üzerinde Cloudflare Worker + statik dosyalarla yayınlanır (`worker.js`, `freebuff-site.json`).

### Yerel çalıştırma

```bash
# Repo kökünde:
python -m http.server 8123 --directory site --bind 127.0.0.1
# → http://127.0.0.1:8123/
```

### YouTube API anahtarı

Arama ve isteğe bağlı bazı işler için YouTube Data API v3 anahtarı gerekir. Anahtarı uygulama içinde **Ayarlar → API** sekmesinden gir; yalnızca tarayıcında saklanır. Anahtar olmadan da anahtarsız sağlayıcılar üzerinden arama sınırlı çalışır.

### Klasör yapısı

```
.
├─ site/                 yayınlanan statik uygulama
│  ├─ index.html         arayüz
│  ├─ style.css          tüm stiller ve temalar
│  ├─ js/                uygulama parçaları (yükleme sırası önemli)
│  ├─ popout.html/js     ayrı oynatıcı penceresi
│  ├─ lucide.min.js      ikon kütüphanesi (yerel)
│  ├─ icon.svg, icons/   simgeler
│  └─ version.json       sürüm bilgisi (v76)
├─ worker.js             Freebuff Sites giriş noktası (statik dosyaları servis eder)
├─ freebuff-site.json    Sites yapılandırması
└─ README.md
```

---

## Bilinen sınırlar

- YouTube akışı dış servislere bağlıdır; sağlayıcı değişimlerinde ara sıra aksayabilir.
- Connect/oda WebRTC kullandığı için bazı ağlarda engellenebilir.
- Yerel dosyalar ve indirilenler cihaza özeldir; başka cihaza aktarılmaz.
- İndirme yalnız sağlayıcının verdiği akışı kaydeder.

## Sürüm

**v76** — PHP/MySQL hesap katmanı kaldırıldı, tamamen statik sürüm.
