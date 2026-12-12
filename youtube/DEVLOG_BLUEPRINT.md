# VITREUM — YouTube Devlog Kurgu, Anlatım ve Üretim Rehberi (Blueprint)

> **Proje:** VITREUM (Venedik Vitrayı + Kintsugi Altın Lehim + Kehribar Zaman Hapsi Bulmaca-Aksiyon Oyunu)  
> **Geliştirme Ekibi:** 3 Yapay Zeka — **Gemini 4 Carbon**, **GPT-6.3 Astra**, **Claude Fable 5.2**  
> **Teknoloji Yığını:** Three.js + Özel GLSL Shader'lar + Tone.js Prosedürel Ses + TypeScript / Vite  
> **Hedef Format:** 1920×1080 @ 60fps (`1080p60`), ~2 dakika 50 saniye (170 sn), Türkçe Seslendirme + Altın/Fildişi Tipografi + Gömülü Altyazı

---

## 1. YouTube Devlog Başarı Kuralları (Araştırma Sentezi)

Milyonlarca izlenen oyun geliştirme videolarının (Dani, Sebastian Lague, Acerola, Jonas Tyroller, ThinMatrix, Brackeys ve 2025–2026 dönemi viral AI game devlog analizleri) izleyici tutma (retention) grafiklerinden çıkarılan **6 somut kural**:

### Kural 1 — İlk 5 Saniye Cold-Open ("Önce Sonucu Patlat, Sonra Geri Sar")
- **Araştırma Bulgusu:** İzleyicilerin ilk 30 saniyede %40'ın altına düşmesi algoritmayı durdurur. Kanal logosu, "Merhaba arkadaşlar" veya uzun özetler anında terk edilmeye yol açar. Dani, Jonas Tyroller ve viral AI devlog kanalları videoyu *in media res* (en parlak final karesiyle) açar, başlık ve kapak fotoğrafındaki vaadi ilk 5 saniyede doğrular, ardından ham başlangıca geri sarar.
- **VITREUM Uygulaması:** `0:00–0:05` arasında doğrudan 6. Bölüm Katedral Muhafızı'nın parçalanan vitray sahnesi ve kehribar zaman hapsi patlamasıyla başla; saniye 5'te sert bir cam kırılma kesmesiyle ham gri kutuya dön.

### Kural 2 — Gri Kutudan Şahesere Görsel Kontrast (Aynı Kameradan Before/After)
- **Araştırma Bulgusu:** "How I Fixed My Ugly Game" ve Acerola / Sebastian Lague dönüşüm videolarındaki en yüksek yeniden izleme (retention spike) noktaları, eski ve yeni sürümün *birebir aynı sahne ve kamera açısında* yan yana veya kayan perdeyle (wipe) kıyaslandığı anlardır. Değişim kelimelerle anlatılmaz; gözle anında kanıtlanır.
- **VITREUM Uygulaması:** `M1_greybox.mp4` (veya `M2_mechanics.mp4`) ile `M3_shaders_vfx.mp4` **aynı bölüm, aynı kamera açısı ve aynı oynanış zamanlamasıyla** kaydedilir; ekrandan geçen Venedik altını çizgisiyle gri kutular bir anda ışığı kıran Kintsugi vitraylarına dönüşür.

### Kural 3 — Ses Kapalı vs. Ses Açık Karşılaştırma ("Oyunun %50'si Sestir")
- **Araştırma Bulgusu:** Brackeys, ThinMatrix ve oyun hissi (game feel) incelemelerinde en ikna edici kanıt "Mute Testi"dir. İzleyici aynı hamleyi önce tamamen sessiz (veya ham tıklamayla) izlediğinde mekaniğin ne kadar ruhsuz göründüğünü hisseder; 3 saniye sonra prosedürel ses + hit-stop + ekran sarsıntısı açıldığında dopamin sıçraması yaşanır.
- **VITREUM Uygulaması:** Aşama 4'te aynı cam kesme ve su yönlendirme sekansı önce **3 saniye SES KAPALI** etiketiyle oynatılır; ardından anlatım susar, `SES + OYUN HİSSİ AÇIK` belirir ve Tone.js prosedürel cam tınısı, katedral orgu, su şırıltısı, 45ms hit-stop ve kamera sarsıntısı ham sesiyle 4 saniye konuşur.

### Kural 4 — Teknik Sihir Anını Basitçe Görselleştirme (Kod Duvarı Değil, Katman & Analoji)
- **Araştırma Bulgusu:** Sebastian Lague ve Acerola'nın milyonlarca izlenmesinin sırrı, karmaşık matematiği ham kod ekranıyla değil görsel katmanlarla (normal map → kırılma → ışık hüzmesi) ve gündelik analojilerle ("Voronoi kırılması = gerçek camın çatlak haritası") anlatmalarıdır. Mobil izleyiciler tam ekran IDE kodunu okuyamaz; kod yerine **kodun ekrandaki etkisi** gösterilir.
- **VITREUM Uygulaması:** GLSL shader ve Voronoi parçalanma aşamasında asla kod satırları okutulmaz. Bunun yerine üç kısa katman vurgusu kullanılır: *1) Renkli cam kırılması → 2) Kintsugi altın lehim damarları → 3) Voronoi fiziksel parçalanma*.

### Kural 5 — Kısa Klip Ritmi, 4 Saniye Kuralı ve Bölüm Kancaları
- **Araştırma Bulgusu:** Yüksek izleyici tutma kurgularında tek bir sabit görüntü **4 saniyeden uzun** kalmaz. Her cümle, onu kanıtlayan canlı oynanış klibiyle eşleşir (anlatım = omurga). Her bölümün son cümlesi, bir sonraki bölümü merak ettiren açık bir gerilim bırakır (*"Mekanikler kusursuzdu… ama oyun hâlâ ruhsuz gri kutulardan ibaretti."*). Vurucu anlardan sonra `0.3–0.5 sn` sessiz nefes (beat) bırakılır.
- **VITREUM Uygulaması:** 170 saniyelik videoda ortalama **2.5–3.8 saniyede bir** kadraj, zoom, mekanik anı veya görsel katman değişir. Sıfır boş bekleme, sıfır tekrar eden dolgu cümle.

### Kural 6 — Final Boss Payoff ve Zirvede Temiz Bitiş
- **Araştırma Bulgusu:** Retention grafiğindeki son düşüş (outro cliff), izleyicinin videonun bittiğini erkenden hissetmesiyle oluşur. En başarılı devloglar, tüm video boyunca biriktirilen beklentiyi en görkemli final sahnesiyle (Boss Fight) öder ve zirveden hemen sonra 10–15 saniyelik tek, net bir kapanışla videoyu keser.
- **VITREUM Uygulaması:** 6. Bölüm **Katedral Muhafızı** savaşı tüm mekaniklerin (kesme + su + prizma + zaman hapsi + Kintsugi) birleştiği sinematik doruk noktası olarak kurgulanır; boss'un altın çatlaklarla parçalanmasının hemen ardından 16 saniyelik keskin kapanışla video biter.

---

## 2. Çekilecek Gerçek Geliştirme Aşaması Klipleri (Milestone Video Listesi)

Tüm ham kayıtlar `D:\VITREUM\milestones\` klasörüne **1920×1080, 60fps, sabit kare hızı (CFR), H.264 (CRF 16, yuv420p), 48kHz Stereo WAV/AAC** formatında alınmalıdır.

> **Kritik Hizalama Kuralı (Split-Screen Garantisi):** `M1_greybox.mp4`, `M2_mechanics.mp4` ve `M3_shaders_vfx.mp4` içindeki karşılaştırma sekansı **birebir aynı bölümde, aynı kamera pozisyonunda, aynı girdi zamanlamasıyla** (tercihen Playwright deterministik script veya sabit seed + zamanlı hamle kaydıyla) çekilmelidir. Böylece FFmpeg split-screen çizgisi geçerken geometriler piksel piksel örtüşür.

| Dosya Adı | Hedef Ham Süre | Çekim İçeriği & Görüntülenmesi Gerekenler | Teknik Kayıt Notları |
| :--- | :--- | :--- | :--- |
| **`M1_greybox.mp4`** | 25–30 sn | **Ham Gri Kutu Prototipi:** Dokusuz düz gri/beyaz bloklar, sade tel kafes veya düz çizgi cam kesme hattı, mavi parçacık/düz şerit olarak akan suyun yönlendirilmesi. Görsel tamamen ham; ancak çekirdek fizik, kesme çarpışması ve su akışı 60fps sorunsuz çalışıyor. | Debug/FPS sayacı kapalı (temiz çerçeve). Son 10 saniyesi `M3` ile birebir aynı bölüm ve hamle rotasında çekilmeli. |
| **`M2_mechanics.mp4`** | 35–40 sn | **Tüm 5 Mekaniğin Canlı Kanıtı:**<br>1. Vitray cam kesme & düşen parçalarla su kanalı açma<br>2. **Dönen Şelale** (suyu yönlendirip çarkı/mekanizmayı çevirme)<br>3. **180° Nöbetçi** (görüş konisinden kaçma veya camla ışığı/yolu kesme)<br>4. **Güneş Prizması** (ışık hüzmesini kırıp hedef kristale/kilide yönlendirme)<br>5. **Kehribar Zaman Hapsi Patlaması** (zamanı donduran kehribar küresi/dalgası ve içindeki hareketli parçaların donup zincirleme patlaması) | Her mekanik için 5–7 saniyelik net, okunaklı tek hamlelik mikro-sekanslar. Kamera sabit ve sarsıntısız; aksiyon ekranın orta %60'ında kalsın. |
| **`M3_shaders_vfx.mp4`** | 30–35 sn | **Venedik Vitray + Kintsugi GLSL Dönüşümü:**<br>- `M1`/`M2` ile **birebir aynı sahne** ama tam GLSL shader aktif<br>- Işık kırılması (refraction / caustics) ve renkli cam derinliği<br>- Kırık hatların **Kintsugi Altın Lehim** damarlarıyla parlayarak birleşmesi<br>- **Voronoi cam kırılması:** Camın geometrik parçalara ayrılıp ışığı yansıtarak saçılması | İlk 12 sn: `M1` ile piksel hizalı birebir aynı sekans (split-screen için). Kalan 20 sn: Yakın plan Kintsugi altın damarı + Voronoi kırılma şovu. |
| **`M4_audio_feel.mp4`** | 30–35 sn | **Oyun Hissi (Juice) & Prosedürel Ses Şovu:**<br>- Kesme anında **45ms hit-stop** donması<br>- Kırılma ve zaman patlamasında **kamera sarsıntısı (screen shake)**<br>- **Tone.js prosedürel ses motoru:** Kristal cam kesme/çatlama, akan su şırıltısı, katedral boru orgu akorları, altın lehim rezonansı | Bu klibin oyun içi sesi temiz, klipingsiz (`-6 dBFS` tepe) kaydedilmeli. Kurgu aşamasında ilk 3 sn sesi kapatılıp sonra açılarak "Sessiz vs. Sesli" kontrastı yaratılacak. |
| **`M5_final_boss_showcase.mp4`** | 40–45 sn | **6. Bölüm — Katedral Muhafızı (Boss) Finali & Final Vitrini:**<br>- Dev vitray Katedral Muhafızı'nın uyanışı ve saldırı desenleri<br>- Tüm mekaniklerin (cam kesme + dönen şelale + güneş prizması + kehribar zaman hapsi) aynı boss savaşında birleşimi<br>- Final darbesi: Altın Kintsugi çatlaklarının boss'u sarması ve devasa Voronoi parçalanması<br>- Ek 10 sn: Farklı bölümlerden hızlı 1080p60 güzellik sekansları (Cold Open & Kapanış montajı için) | En yüksek grafik ayarları, tam post-processing (bloom, ışık hüzmeleri, parçacıklar), kesintisiz 60fps. HUD temiz ve okunaklı. |

---

## 3. Görsel Kimlik & Ekran İçi Tipografi Rehberi (Venedik Altın / Fildişi)

Ekranda beliren tüm başlıklar, bölüm etiketleri ve callout kutuları oyunun Venedik katedral estetiğiyle bütünleşmelidir.

### Renk Paleti
- **Venedik Altını (Ana Vurgu & Çizgiler):** `#D4AF37`
- **Kintsugi Parıltısı (İnce Işık / Ayırıcı Çizgi Çekirdeği):** `#FFD97D`
- **Sıcak Fildişi (Ana Başlık & Altyazı Metni):** `#F6EFE2`
- **Katedral Obsidyen (Yarı Saydam Arka Plan Şeridi, %78 opaklık):** `#0B0F17` (`rgba(11, 15, 23, 0.78)`)
- **Kurşun Lehim Çerçeve (İnce 1.5px Kenarlık):** `#2B313E`
- **Kehribar Vurgu (Uyarı / Zaman Hapsi Etiketleri):** `#E59838`

### Tipografi & Animasyon Standartları
- **Bölüm Başlıkları (Serif — Katedral Hissi):** `Cinzel` Bold (yedek: `Georgia` / `Cormorant Garamond`), harf aralığı `+3px`, boyut `54px`, hafif altın alt çizgi (`2px #D4AF37`).
- **Teknik Callout / Etiketler (Modern Okunaklı Sans):** `Inter` SemiBold (yedek: `Segoe UI`), boyut `28px`, üst sol veya alt sol safe-zone içinde (`x=80`, `y=72` veya `y=h-190`).
- **Giriş/Çıkış Hareketi:** `0.25 sn` yumuşak opaklık + 12px yukarı kayma (ease-out), ekranda kalış `2.2–3.5 sn`, çıkış `0.20 sn` fade-out.
- **YouTube Safe-Zone Kuralı:** Alt `160px` yalnızca gömülü `.srt` altyazıya ayrılır. Hiçbir callout etiketi altyazı bandına (`y > 900`) girmez!

---

## 4. Detaylı Zaman Çizelgesi ve Kurgu Akışı (2:50 — 170 Saniye, 1080p60)

> **Anlatım Temposu:** ~135–145 Türkçe kelime/dakika (`edge-tts` `tr-TR-AhmetNeural`, `--rate="+6%"`).  
> Toplam ~310 kelime + kasıtlı nefes boşlukları (split-screen hayranlık anı, ses kapalı/açık testi ve boss final patlaması).

---

### BÖLÜM 1 — COLD OPEN: KANCAYI AT
- **Zaman:** `0:00 – 0:08` (**8 saniye**)
- **Görüntü & Kesme Ritmi:**
  - `0:00–0:03.5`: `M5_final_boss_showcase.mp4` — Katedral Muhafızı'na inen final darbesi, kehribar zaman hapsi parlaması ve ekranı kaplayan Voronoi vitray patlaması (tam görkem).
  - `0:03.5–0:05.0`: `M3_shaders_vfx.mp4` — Yakın plan Kintsugi altın damarının camı birleştirmesi (hızlı 1.5 sn kesme).
  - `0:05.0–0:08.0`: **Sert kesme + cam çatlama SFX** → `M1_greybox.mp4` — Aynı oyunun tamamen renksiz, ham gri kutu hâli!
- **Ekran İçi Animasyonlu Metin (Venedik Altın/Fildişi):**
  - `0:00.8–0:04.2` (Alt orta üstü, altın çizgili): **3 YAPAY ZEKA · 1 SIFIRDAN OYUN**
  - `0:05.2–0:07.8` (Sol üst, sade fildişi rozet): `BAŞLANGIÇ: HAM GRİ KUTU`
- **Seslendirme (Narration — 16 kelime):**
  > *"Üç farklı yapay zeka bir araya gelip sıfırdan bir oyun yaparsa ne çıkar? Her şey… bu gri kutularla başladı."*
- **Ses / Müzik Notu:** `0:00`'da düşük katedral orgu + kristal patlama SFX; `0:05`'te müzik aniden kesilir (hard mute), gri kutu sessizce düşer.

---

### BÖLÜM 2 — KONSEPT & 3 AI EKİBİ
- **Zaman:** `0:08 – 0:24` (**16 saniye**)
- **Görüntü & Kesme Ritmi:**
  - `0:08–0:12`: `M5_final_boss_showcase.mp4` — Vitray pencerelerin içinden süzülen ışıkta kısa bir genel plan (oyunun kimliğini 4 saniyede sat).
  - `0:12–0:21`: Üç hızlı 3 saniyelik kart/overlay geçişi (arka planda oynanış akarken ekranın solunda Venedik altını çerçeveli 3 AI görev rozeti sırayla belirir):
    - `0:12–0:15` (`M2_mechanics.mp4`): **Gemini 4 Carbon** — Mimari, fizik & bölüm tasarımı
    - `0:15–0:18` (`M3_shaders_vfx.mp4`): **GPT-6.3 Astra** — GLSL vitray & Kintsugi shader'ları
    - `0:18–0:21` (`M4_audio_feel.mp4`): **Claude Fable 5.2** — Prosedürel ses, oyun hissi & boss akışı
  - `0:21–0:24`: `M1_greybox.mp4` — İlk boş sahneye zoom-in geçişi.
- **Ekran İçi Animasyonlu Metin:**
  - `0:08.5–0:11.8` (Merkez üst, Cinzel Altın): **VITREUM** / alt satır: *Vitray Kesme · Kintsugi · Zaman Hapsi*
  - `0:12.0–0:21.0` (Sol kenar sırayla yanan altın kartlar):
    - `GEMINI 4 CARBON` — Çekirdek Motor & Fizik
    - `GPT-6.3 ASTRA` — GLSL Shader & Görsel Sihir
    - `CLAUDE FABLE 5.2` — Prosedürel Ses & Oyun Hissi
- **Seslendirme (Narration — 31 kelime):**
  > *"Bu, VITREUM. Vitray cam kesme, Kintsugi altın lehimi ve zaman hapsi mekaniklerini birleştiren bir bulmaca-aksiyon oyunu. Gemini 4 Carbon, GPT-6.3 Astra ve Claude Fable 5.2 görevleri paylaştı. Hadi sıfırdan izleyelim."*
- **Ses / Müzik Notu:** Gizemli, ritmik yaylı/arp destekli katedral alt yapısı devreye girer (anlatım altında `-14 dB` ducked).

---

### BÖLÜM 3 — AŞAMA 1: GRİ KUTU PROTOTİPİ
- **Zaman:** `0:24 – 0:46` (**22 saniye**)
- **Görüntü & Kesme Ritmi:**
  - `0:24–0:30`: `M1_greybox.mp4` — İlk ham ekran: düz gri bloklar, oyuncunun cam hattını çizip kesmesi.
  - `0:30–0:36`: `M1_greybox.mp4` — Kesilen parçanın yerçekimiyle düşüp akan suyun yönünü değiştirmesi (hafif 1.15x yakınlaştırma ile su akışı vurgulanır).
  - `0:36–0:42`: `M1_greybox.mp4` — Kısa bir başarısız/hatalı açı kesimi ve hemen ardından doğru açıyla suyun hedefe ulaşması (küçük problem → çözüm döngüsü!).
  - `0:42–0:46`: `M1_greybox.mp4` — Geniş plan ham gri sahne (bir sonraki aşamaya kanca).
- **Ekran İçi Animasyonlu Metin:**
  - `0:24.2–0:27.5` (Sol üst bölüm başlığı, altın çizgili): **AŞAMA 01 — GRİ KUTU PROTOTİPİ**
  - `0:30.5–0:34.0` (Sağ üst callout): `CAM KESME + SU YÖNLENDİRME`
  - `0:39.0–0:42.0` (Sağ üst callout): `MOTOR ÇALIŞIYOR · GÖRSEL HENÜZ HAM`
- **Seslendirme (Narration — 43 kelime):**
  > *"İlk kural basitti: Görseli unut, önce çekirdek mekaniği kanıtla. Gri kutular üzerinde ilk cam kesme fiziğini ve su yönlendirmeyi kurduk. Doğru açıyla kestiğin parça, suya yeni bir yol açıyor. Motor kusursuz çalışıyordu… ama tek başına bu yetmezdi. Oyuna gerçek derinlik gerekiyordu."*
- **Ses / Müzik Notu:** Minimal, mekanik ritimli arka plan; `0:44` geçişinde kısa yükselen riser SFX.

---

### BÖLÜM 4 — AŞAMA 2: FİZİK & ZAMAN HAPSİ (5 MEKANİK CANLI KANIT)
- **Zaman:** `0:46 – 1:14` (**28 saniye**)
- **Görüntü & Kesme Ritmi (Her 4–5 saniyede bir yeni mekanik!):**
  - `0:46–0:51`: `M2_mechanics.mp4` — **Mekanik 1 & 2:** Cam kesme + **Dönen Şelale** (su çarka çarpar, platform döner).
  - `0:51–0:57`: `M2_mechanics.mp4` — **Mekanik 3:** **180° Nöbetçi** (geniş tarama konisi dönüyor; oyuncu zamanlamayla açıyı kesip geçiyor).
  - `0:57–1:03`: `M2_mechanics.mp4` — **Mekanik 4:** **Güneş Prizması** (ışık hüzmesi kırılıp renk değiştirerek uzak mekanizmayı tetikliyor).
  - `1:03–1:11`: `M2_mechanics.mp4` — **Mekanik 5:** **Kehribar Zaman Hapsi Patlaması** (ekranda kehribar dalgası yayılır, hareketli parçalar havada donar, ardından zincirleme patlar — 0.5 sn vurgu nefesi).
  - `1:11–1:14`: `M2_mechanics.mp4` — Tüm 5 mekaniğin aktif olduğu ama hâlâ ham/düz ışıklandırmalı sahne (Bölüm 5'e dev kanca!).
- **Ekran İçi Animasyonlu Metin:**
  - `0:46.2–0:49.0`: **AŞAMA 02 — 5 ÇEKİRDEK MEKANİK**
  - `0:48.5–0:51.0` (Sol alt üstü rozet): `01 · DÖNEN ŞELALE`
  - `0:51.5–0:56.5`: `02 · 180° NÖBETÇİ`
  - `0:57.5–1:02.5`: `03 · GÜNEŞ PRİZMASI`
  - `1:03.5–1:10.0` (Kehribar `#E59838` çerçeveli): `04 · KEHRİBAR ZAMAN HAPSİ PATLAMASI`
- **Seslendirme (Narration — 54 kelime):**
  > *"İkinci aşamada beş mekaniği tek bir sistemde birleştirdik. Suyun gücüyle hareket eden dönen şelaleler… yüz seksen derece alanı tarayan nöbetçiler… ışığı kıran güneş prizmaları… ve en sevdiğim parça: kehribar zaman hapsi. Zamanı bir anlığına dondurup bütün parçaları aynı anda patlatabiliyorsunuz. Oynanış artık akıyordu… ama hâlâ soğuk bir prototip gibi görünüyordu."*
- **Ses / Müzik Notu:** Her mekanik değişiminde mikro geçiş sesi (whoosh/click); `1:04` zaman hapsinde kısa low-pass filtresi, `1:08` patlamada tekrar açılır.

---

### BÖLÜM 5 — AŞAMA 3: VİTRAY SHADER DÖNÜŞÜMÜ [SPLIT-SCREEN]
- **Zaman:** `1:14 – 1:42` (**28 saniye**)
- **Görüntü & Kesme Ritmi (VİDEONUN EN YÜKSEK RETENTION PİKİ!):**
  - `1:14–1:16.5`: `M1_greybox.mp4` (hizalı sahne tam ekran başlar).
  - `1:16.5–1:24.5`: **ANİMASYONLU SPLIT-SCREEN WIPE** (`M1_greybox.mp4` ← `#D4AF37` altın çizgi → `M3_shaders_vfx.mp4`): Altın çizgi soldan sağa süzülür, ortada 1.5 sn bekler, sonra tamamen açılır! (*İzleyiciye 2.5 sn sadece görseli sindirme boşluğu.*)
  - `1:24.5–1:30.5`: `M3_shaders_vfx.mp4` — Yakın plan: Venedik vitray camından geçen ışık kırılması (caustics/refraction) efekti.
  - `1:30.5–1:36.5`: `M3_shaders_vfx.mp4` — **Kintsugi Altın Lehim:** Çatlak çizgiler boyunca akan erimiş altın damarları parlıyor.
  - `1:36.5–1:42.0`: `M3_shaders_vfx.mp4` — **Voronoi Cam Kırılması:** Tek darbeyle vitrayın gerçekçi geometrik cam parçalarına ayrılıp ışık saçarak dağılması.
- **Ekran İçi Animasyonlu Metin:**
  - `1:14.2–1:16.5`: **AŞAMA 03 — GLSL VİTRAY DÖNÜŞÜMÜ**
  - `1:16.8–1:24.2` (Üst sol ve üst sağ köşede sabit kıyas etiketleri):
    - Sol köşe (soğuk gri şerit): `ÖNCE · HAM MOTOR`
    - Sağ köşe (Venedik altın şerit): `SONRA · GLSL VİTRAY + KİNTSUGİ`
  - `1:25.0–1:30.0`: `IŞIK KIRILMASI (GLSL REFRACTION)`
  - `1:31.0–1:36.0`: `KİNTSUGİ ALTIN LEHİM DAMARLARI`
  - `1:37.0–1:41.5`: `VORONOİ GERÇEK ZAMANLI KIRILMA`
- **Seslendirme (Narration — 50 kelime):**
  > *"Sonra sahneye özel GLSL shader'lar girdi. Aynı sahne, aynı motor… sadece ışık ve camın matematiği değişti. [2.5 sn görsel wipe nefesi] Renkli Venedik camından kırılan ışıklar, çatlakları onaran parlayan Kintsugi altın damarları ve darbe anında gerçekçi Voronoi parçalanması. Oyun bir anda sanat eserine dönüştü. Ama eksik olan son bir ruh vardı: ses."*
- **Ses / Müzik Notu:** Altın çizgi ekrandan geçerken kristal harf/çan tınısı (chime swell) yükselir; müzik burada daha sıcak ve geniş (katedral yankısı) bir katmana geçer.

---

### BÖLÜM 6 — AŞAMA 4: SES & OYUN HİSSİ (SESSİZ vs. SESLİ TEST)
- **Zaman:** `1:42 – 2:08` (**26 saniye**)
- **Görüntü & Kesme Ritmi (EN AKILDA KALICI KANIT ANLARI):**
  - `1:42–1:46`: `M4_audio_feel.mp4` — Kısa giriş planı.
  - `1:46–1:50`: `M4_audio_feel.mp4` — **MUTE TESTİ (SES KAPALI):** Müzik ve tüm oyun sesleri 4 saniyeliğine tamamen kesilir! Sadece soğuk görsel cam kesme oynar (ekranın üstünde hafif kırmızı/kehribar uyarı rozeti).
  - `1:50–1:56`: **Aynı 4 saniyelik sekans tekrar eder — BU KEZ TAM SES + OYUN HİSSİ AÇIK!** Anlatım tamamen susar; sadece Tone.js kristal cam kesmesi, 45ms hit-stop, ekran sarsıntısı, akan su ve derin katedral orgu duyulur!
  - `1:56–2:02`: `M4_audio_feel.mp4` — Hızlı 2 saniyelik 3 vurgu klibi: Hit-stop donma anı (hafif 0.6x slow-mo vurgu) → Kamera sarsıntısı → Su + org rezonansı.
  - `2:02–2:08`: `M4_audio_feel.mp4` — Akıcı kombo sekansı (Final Boss'a tırmanan tempo).
- **Ekran İçi Animasyonlu Metin:**
  - `1:42.2–1:45.5`: **AŞAMA 04 — PROSEDÜREL SES & OYUN HİSSİ**
  - `1:46.0–1:49.8` (Üst orta, koyu rozet + kapalı hoparlör ikonu): `🔇 SES & HİS KAPALI`
  - `1:50.2–1:55.8` (Üst orta, Venedik altını parlak rozet): `🔊 TONE.JS PROSEDÜREL SES + HİT-STOP AÇIK`
  - `1:56.5–2:02.0` (Alt sol sırayla yanan mikro etiketler): `45ms HİT-STOP` · `KAMERA SARSINTISI` · `CAM / SU / ORG SENTEZİ`
- **Seslendirme (Narration — 39 kelime):**
  > *"İyi bir oyunu unutulmaz yapan şeylerin yarısı sestir. Önce aynı sahneyi tamamen sessiz izleyin… [3.5 sn sessiz klip] Şimdi, tek bir hazır ses dosyası kullanmadan, tamamen kodla üretilen cam, su ve katedral orguyla dinleyin. [5.5 sn saf oyun SFX şovu] Hit-stop ve kamera sarsıntısı eklenince her kesik artık fiziksel bir ağırlık taşıyor."*
- **Ses / Müzik Notu:** `1:46–1:50` arası hem BGM hem SFX **%100 sessiz (`volume=0`)**. `1:50–1:56` arası BGM hâlâ kapalı/çok düşük, oyun içi Tone.js SFX tam netlikte öne çıkar (`-6 dBFS`). `1:56`'dan itibaren epik katedral perküsyonu ve orgu geri girer.

---

### BÖLÜM 7 — AŞAMA 5: BOSS FİNALİ (6. BÖLÜM — KATEDRAL MUHAFIZI)
- **Zaman:** `2:08 – 2:34` (**26 saniye**)
- **Görüntü & Kesme Ritmi (SİNEMATİK ZİRVE):**
  - `2:08–2:13`: `M5_final_boss_showcase.mp4` — 6. Bölüm açılışı: Dev **Katedral Muhafızı** uyanır, vitray kanatları/kalkanları ışığı böler.
  - `2:13–2:18`: `M5_final_boss_showcase.mp4` — Oyuncu dönen şelaleyi ve güneş prizmasını hizalayarak Muhafız'ın zırhında zayıf nokta açar.
  - `2:18–2:24`: `M5_final_boss_showcase.mp4` — Kehribar zaman hapsi aktif! Muhafız'ın saldırısı havada donar, oyuncu 3 hızlı vitray kesimi yapar.
  - `2:24–2:31`: `M5_final_boss_showcase.mp4` — **FİNAL PAYOFF:** Kintsugi altın çatlakları Muhafız'ı sarar, ekran sarsılır, dev boss yüzlerce ışıklı Voronoi cam parçasına bölünerek patlar! (*Anlatım 3.5 sn susar — sadece boss kırılma org akoru ve kristal yağmuru!*)
  - `2:31–2:34`: `M5_final_boss_showcase.mp4` — Altın tozların süzüldüğü zafer karesi.
- **Ekran İçi Animasyonlu Metin:**
  - `2:08.5–2:12.5` (Altın serif başlık): **BÖLÜM 06 — KATEDRAL MUHAFIZI**
  - `2:18.5–2:22.5` (Sağ üst callout): `ZAMAN HAPSİ + 3x VİTRAY KESİMİ`
  - `2:25.0–2:29.5` (İnce altın alt başlık): *TÜM MEKANİKLER TEK FİNALDE*
- **Seslendirme (Narration — 43 kelime):**
  > *"Ve bütün bu sistemlerin sınavı: altıncı bölüm, Katedral Muhafızı. Şelaleyi çevir, prizmayla zırhını kır, saldırısını kehribar zaman hapsinde dondur… ve altın Kintsugi çatlaklarından son darbeyi indir. [4 sn saf boss patlama + katedral org finali] Gri kutulardan başlayan yolculuk, işte bu ana ulaştı."*
- **Ses / Müzik Notu:** Müzik `2:08–2:24` arası sürekli gerilimle yükselir; `2:25` final darbesinde 0.3 sn nefes kesilip dev org + cam patlaması düşer.

---

### BÖLÜM 8 — KAPANIŞ & SONUÇ
- **Zaman:** `2:34 – 2:50` (**16 saniye**)
- **Görüntü & Kesme Ritmi:**
  - `2:34–2:42`: `M5_final_boss_showcase.mp4` — 4 hızlı 2 saniyelik 1080p60 final vitrini (en parlak vitray kesimi → Kintsugi parıltısı → zaman hapsi → boss kırılması).
  - `2:42–2:50`: Katedral karanlığı üzerine altın parıltıyla beliren **VITREUM** final logosu, 3 AI ekip imzası ve tek net izleyici çağrısı (End-Screen kartlarına uygun boşlukla).
- **Ekran İçi Animasyonlu Metin:**
  - `2:34.5–2:41.5` (Sol alt üstü özet rozetleri, 1.5 sn arayla):
    - `0 SATIR HAZIR ASSET`
    - `ÖZEL GLSL + TONE.JS`
    - `1080p60 · TAM OYNANABİLİR`
  - `2:42.5–2:49.5` (Final Kartı — Merkez, Cinzel Altın + Fildişi):
    - **VITREUM**
    - *Gemini 4 Carbon · GPT-6.3 Astra · Claude Fable 5.2*
    - Alt satır (sade CTA): `Hangi aşama seni en çok şaşırttı? Yorumlarda yaz.`
- **Seslendirme (Narration — 28 kelime):**
  > *"Hazır görsel yok. Hazır ses dosyası yok. Sadece üç yapay zekanın sıfırdan ördüğü bir vitray dünyası. Sence en etkileyici dönüşüm hangi aşamaydı? Yorumlara yaz, sonraki deneyde görüşürüz."*
- **Ses / Müzik Notu:** Müzik son cümlenin ardından 2.5 saniye sıcak bir org çözülmesiyle `2:50`'de yumuşakça söner (`afade=t=out:st=167.5:d=2.5`).

---

### Özet Zaman & Kelime Tablosu

| # | Bölüm | Zaman | Süre | Kaynak Klip | ~Kelime |
| :-: | :--- | :---: | :---: | :--- | :-: |
| 1 | Cold Open | 0:00 – 0:08 | 8 sn | `M5` → `M3` → `M1` | 16 |
| 2 | Konsept & 3 AI Ekibi | 0:08 – 0:24 | 16 sn | `M5` / `M2` / `M3` / `M4` | 31 |
| 3 | Aşama 1: Gri Kutu | 0:24 – 0:46 | 22 sn | `M1_greybox.mp4` | 43 |
| 4 | Aşama 2: Fizik & Zaman Hapsi | 0:46 – 1:14 | 28 sn | `M2_mechanics.mp4` | 54 |
| 5 | Aşama 3: Vitray Shader [Split-Screen] | 1:14 – 1:42 | 28 sn | `M1` vs `M3_shaders_vfx.mp4` | 50 |
| 6 | Aşama 4: Ses & Oyun Hissi | 1:42 – 2:08 | 26 sn | `M4_audio_feel.mp4` | 39 |
| 7 | Aşama 5: Boss Finali | 2:08 – 2:34 | 26 sn | `M5_final_boss_showcase.mp4` | 43 |
| 8 | Kapanış & Sonuç | 2:34 – 2:50 | 16 sn | `M5_final_boss_showcase.mp4` | 28 |
| **∑** | **TOPLAM** | **0:00 – 2:50** | **170 sn** | **5 Milestone Klibi** | **~304** |

---

## 5. Teknik FFmpeg & `edge-tts` Üretim Özellikleri

Bu bölümdeki tüm komutlar doğrudan Windows PowerShell / Node üretim betiğinde çalışacak şekilde standartlaştırılmıştır.

### 5.1. `edge-tts` ile Türkçe Seslendirme ve Senkron Altyazı Üretimi

- **Önerilen Türkçe Ses:** `tr-TR-AhmetNeural` (derin, belgesel/devlog tonu) veya alternatif olarak `tr-TR-EmelNeural`.
- **Akıcı YouTube Temposu:** `--rate="+6%"`, `--pitch="-2Hz"` (robotik monotonluğu kırar, tok ve enerjik bir YouTube anlatımı verir).
- Her bölüm ayrı dosya (`seg_01.mp3` … `seg_08.mp3`) üretilir ki kurgudaki sessiz nefes aralıkları (split-screen, mute testi, boss finali) tam milisaniyesine otursun:

```powershell
# Örnek: Bölüm bazlı ses + zaman damgalı altyazı üretimi
edge-tts `
  --voice "tr-TR-AhmetNeural" `
  --rate="+6%" `
  --pitch="-2Hz" `
  --file "D:\VITREUM\youtube\scripts\seg_01.txt" `
  --write-media "D:\VITREUM\youtube\audio\seg_01.mp3" `
  --write-subtitles "D:\VITREUM\youtube\subs\seg_01.srt"

# Tüm sesleri birleştirme öncesi 48kHz Stereo WAV'a standartlaştır
ffmpeg -y -i "D:\VITREUM\youtube\audio\seg_01.mp3" `
  -ar 48000 -ac 2 -c:a pcm_s24le "D:\VITREUM\youtube\audio\seg_01.wav"
```

### 5.2. Segment Geçişlerinde 30ms Ses Fade Kuralı (Click / Pop Sıfırlama)

Kesilen ses klipleri sıfır geçişinde (zero-crossing) bitmezse kulakta rahatsız edici "tık" sesi (DC pop) oluşur. **Her ses segmentinin başına ve sonuna zorunlu 30ms (`0.03s`) fade** uygulanır; ardışık kliplerde `acrossfade=d=0.03` kullanılır:

```powershell
# Tek bir segmentte 30ms giriş ve 30ms çıkış fade (DUR = ffprobe ile alınan süre)
$DUR = [double](ffprobe -v error -show_entries format=duration -of default=nw=1:nk=1 seg_01.wav)
$OUT_ST = [math]::Max(0, $DUR - 0.03)

ffmpeg -y -i seg_01.wav `
  -af "aformat=sample_rates=48000:channel_layouts=stereo,afade=t=in:st=0:d=0.03,afade=t=out:st=$OUT_ST`:d=0.03" `
  -c:a pcm_s24le seg_01_clean.wav

# İki ardışık ses parçasını 30ms crossfade ile ekleme
ffmpeg -y -i seg_01_clean.wav -i seg_02_clean.wav `
  -filter_complex "[0:a][1:a]acrossfade=d=0.03:c1=tri:c2=tri[a]" `
  -map "[a]" -c:a pcm_s24le joined.wav
```

### 5.3. Müzik Ducking (-14 dB) ve Oyun İçi Ses Miksajı

- **Kural:** Anlatım (narration) konuştuğunda arka plan müziği otomatik olarak **~-14 dB** bastırılır; anlatım sustuğunda (Split-Screen ve Boss patlaması) `450ms` içinde yumuşakça geri yükselir.
- **Kritik FFmpeg Kuralları:**
  1. `sidechaincompress` yalnızca **1. girişi** (müziği) sıkıştırıp çıktılar; seslendirmeyi kaybetmemek için önce `asplit=2` ile kopyala.
  2. `amix` içinde mutlaka `normalize=0` kullan (aksi halde FFmpeg girişleri `1/N` bölerek sesi çökertir).
  3. Tüm ses kanallarını miksten önce `aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo` ile eşitle.
  4. **Aşama 4 Mute Testi (`106s–110s`):** Müzik ve SFX bu 4 saniyede `volume=0:enable='between(t,106,110)'` ile tamamen kesilir.

```powershell
# Inputs:
# 0: narration_master.wav (tüm anlatım zaman çizelgesine dizilmiş, 48kHz stereo)
# 1: bgm_cathedral.wav    (arka plan müziği, 48kHz stereo)
# 2: game_sfx_master.wav  (oyun içi Tone.js SFX katmanı, 48kHz stereo)

ffmpeg -y -i narration_master.wav -i bgm_cathedral.wav -i game_sfx_master.wav `
  -filter_complex "
    [0:a]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,asplit=2[vo][vo_key];
    [1:a]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,
         volume=-8dB,
         volume=0:enable='between(t,106,116)',
         afade=t=in:st=0:d=0.5,
         afade=t=out:st=167.5:d=2.5[bgm_prep];
    [bgm_prep][vo_key]sidechaincompress=threshold=0.025:ratio=7:attack=15:release=450:makeup=1[bgm_ducked];
    [2:a]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,
         volume=-5dB,
         volume=0:enable='between(t,106,110)',
         volume=+4dB:enable='between(t,110,116)'[sfx_shaped];
    [vo][bgm_ducked][sfx_shaped]amix=inputs=3:duration=first:normalize=0[premix]
  " `
  -map "[premix]" -c:a pcm_s24le premix_48k.wav
```

> **Not:** `threshold=0.025` + `ratio=7` ile `-8 dB` tabanındaki müzik, anlatım geldiğinde ilave ~14 dB daha aşağı çekilir (toplam ~-22 dB konuşma altı konfor bölgesi); konuşma durduğunda ise `450ms` release ile pompalama (pumping) yapmadan geri yükselir.

### 5.4. Ses Yüksekliği Mastering (-14 LUFS — YouTube Standardı, 2-Pass)

YouTube tüm videoları `-14 LUFS` hedefine göre normalize eder. Tek geçiş dinamik pompalama yapabildiği için final master'da **2 geçişli (linear) `loudnorm`** + `aresample=48000` (loudnorm'un 192kHz upsample'ını geri 48kHz'e indirmek için zorunlu!) kullanılır:

```powershell
# PASS 1: Gerçek değerleri ölç (JSON çıktısından input_i, input_tp, input_lra, input_thresh, target_offset alınır)
ffmpeg -hide_banner -i premix_48k.wav `
  -af "loudnorm=I=-14:TP=-1.5:LRA=11:print_format=json" -f null -

# PASS 2: Ölçülen değerlerle lineer -14 LUFS mastering
ffmpeg -y -i premix_48k.wav `
  -af "loudnorm=I=-14:TP=-1.5:LRA=11:measured_I=-18.4:measured_TP=-2.1:measured_LRA=8.6:measured_thresh=-29.1:offset=0.4:linear=true:print_format=summary,aresample=48000" `
  -c:a aac -b:a 192k -ar 48000 audio_master_yt.m4a
```

### 5.5. Split-Screen Wipe Komutu (Aşama 3 — Venedik Altını Çizgili Before/After)

Aynı sahneden çekilmiş `M1_greybox.mp4` (`[0:v]`) ve `M3_shaders_vfx.mp4` (`[1:v]`) arasında **8 saniyelik animasyonlu kayan perde** üretir:
- `0.0–1.2 sn`: Tamamen `M1` (Ham Gri Kutu)
- `1.2–3.2 sn`: `#D4AF37` Venedik Altını çizgisi soldan merkeze (`W/2`) kayar
- `3.2–5.2 sn`: Ekran tam 50/50 bölünmüş halde 2 saniye durur (izleyici detayı kıyaslar!)
- `5.2–7.2 sn`: Altın çizgi sağ kenara (`W`) kadar kayarak `M3` GLSL Vitray'ı tam ekran açar
- `7.2–8.0 sn`: Tam ekran `M3`

```powershell
# Venedik Altını (#D4AF37) 6px ayırıcı çizgili animasyonlu Before/After Split-Screen (1080p60)
# Not: İki giriş de aynı sahne ve kare zamanlamasında olmalıdır.
ffmpeg -y -i "D:\VITREUM\milestones\M1_greybox.mp4" -i "D:\VITREUM\milestones\M3_shaders_vfx.mp4" `
  -t 8 `
  -filter_complex "
    [0:v]scale=1920:1080,fps=60,setsar=1,format=yuv420p,setpts=PTS-STARTPTS[before];
    [1:v]scale=1920:1080,fps=60,setsar=1,format=yuv420p,setpts=PTS-STARTPTS[after];
    color=c=0xD4AF37:s=6x1080:r=60:d=8[goldbar];
    [before][after]blend=all_expr='
      if(lt(T,1.2), A,
      if(lt(T,3.2), if(lte(X, W*0.5*(T-1.2)/2.0), B, A),
      if(lt(T,5.2), if(lte(X, W*0.5), B, A),
      if(lt(T,7.2), if(lte(X, W*(0.5 + 0.5*(T-5.2)/2.0)), B, A),
      B))))'[splitv];
    [splitv][goldbar]overlay=
      x='if(lt(t,1.2),-10,
         if(lt(t,3.2), W*0.5*(t-1.2)/2.0 - 3,
         if(lt(t,5.2), W*0.5 - 3,
         if(lt(t,7.2), W*(0.5 + 0.5*(t-5.2)/2.0) - 3,
         W+10))))':y=0:shortest=1,
    drawtext=fontfile='C\:/Windows/Fonts/segoeui.ttf':text='ÖNCE  |  HAM MOTOR':fontsize=26:fontcolor=0xF6EFE2:box=1:boxcolor=0x0B0F17@0.78:boxborderw=12:x=64:y=56:enable='between(t,0.4,6.8)',
    drawtext=fontfile='C\:/Windows/Fonts/segoeui.ttf':text='SONRA  |  GLSL VİTRAY + KİNTSUGİ':fontsize=26:fontcolor=0xD4AF37:box=1:boxcolor=0x0B0F17@0.78:boxborderw=12:x=w-tw-64:y=56:enable='between(t,1.5,7.8)'[vout]
  " `
  -map "[vout]" -an -c:v libx264 -crf 16 -preset slow -pix_fmt yuv420p -r 60 `
  "D:\VITREUM\youtube\clips\S05_split_screen_wipe.mp4"
```

> **Hızlı Alternatif (`xfade`):** Eğer 50/50 bekleme olmadan tek akıcı geçiş istenirse `[before][after]xfade=transition=wiperight:duration=2.0:offset=1.5[vout]` kullanılabilir; ancak 50/50 bekleme duraklamalı `blend` versiyonu YouTube izleyicisinin öncesi/sonrası farkını fark etmesinde belirgin biçimde daha etkilidir.

### 5.6. Altyazı (`.srt`) En Son Katmanda Yakma Kuralı & Final 1080p60 Master

**Sert Üretim Kuralı:** Gömülü altyazılar (`vitreum_tr.srt`) **asla ara kliplere yakılmaz**. Tüm kesmeler, split-screen birleştirmeleri, Venedik başlık/callout katmanları ve `-14 LUFS` ses miksajı tamamlandıktan sonra **en son render adımında tek seferde** yakılır.

- **Neden En Son Katman?**
  1. `scale`, `crop`, `zoom` veya `xfade` efektleri altyazıyı kaydırır/bulanıklaştırır.
  2. Segment birleştirmelerinde zaman kayması (drift) oluşmasını engeller; tüm video için tek doğru zaman çizelgesi (`vitreum_tr.srt`) kullanılır.
  3. Tüm ekran içi callout'lar `y < 880` alanına yerleştirildiği için `MarginV=68` konumundaki altyazı hiçbir zaman başlık veya HUD ile çakışmaz.

```powershell
# FİNAL MASTER RENDER — Altyazı En Son Katmanda Yakılır (1080p60 YouTube Standardı)
ffmpeg -y -i "D:\VITREUM\youtube\build\video_no_subs_1080p60.mp4" `
  -i "D:\VITREUM\youtube\audio\audio_master_yt.m4a" `
  -vf "subtitles='D\:/VITREUM/youtube/subs/vitreum_tr.srt':charenc=UTF-8:force_style='FontName=Segoe UI,FontSize=22,Bold=1,PrimaryColour=&H00E2EFF6,OutlineColour=&H00170F0B,BackColour=&H99170F0B,BorderStyle=3,Outline=2,Shadow=0,Alignment=2,MarginV=68,MarginL=120,MarginR=120'" `
  -map 0:v:0 -map 1:a:0 `
  -c:v libx264 -profile:v high -level 4.2 -crf 17 -preset slow -pix_fmt yuv420p -r 60 `
  -c:a copy -movflags +faststart `
  "D:\VITREUM\youtube\VITREUM_DEVLOG_FINAL_1080p60.mp4"
```

> **ASS Renk Notu:** FFmpeg `force_style` renkleri `&HAABBGGRR` (ters RGB) sırasındadır:  
> - Sıcak Fildişi `#F6EFE2` → `&H00E2EFF6`  
> - Katedral Obsidyen Arka Plan `#0B0F17` (%60 opak) → `&H99170F0B`

---

## 6. YouTube Yayın Paketi (Bölümler, Başlık, Thumbnail & QC)

### YouTube Bölümleri (Description'a Yapıştır)
```text
0:00 3 Yapay Zeka Sıfırdan Oyun Yaparsa?
0:08 VITREUM Konsepti ve 3 AI Ekibi
0:24 Aşama 1: Ham Gri Kutu Prototipi
0:46 Aşama 2: 5 Mekanik & Kehribar Zaman Hapsi
1:14 Aşama 3: Venedik Vitray & Kintsugi Shader Dönüşümü (Önce / Sonra)
1:42 Aşama 4: Sessiz vs. Sesli — Prosedürel Ses ve Oyun Hissi
2:08 Aşama 5: 6. Bölüm Boss Finali — Katedral Muhafızı
2:34 Sonuç ve Değerlendirme
```

### Yüksek CTR Başlık & Thumbnail Önerisi
- **Başlık (Seçenek A — Merak + Kontrast):** `3 Yapay Zeka Sıfırdan Vitray Oyunu Yaptı (Gri Kutudan Boss Finaline)`
- **Başlık (Seçenek B — Kısa & Vurucu):** `3 Yapay Zekaya Sıfırdan Oyun Yaptırdım — Sonuç İnanılmaz`
- **Thumbnail Kompozisyonu:** Ekran ortasından hafif diyagonal geçen parlayan **Kintsugi altın çizgisi**. Sol yarıda ham gri kutular (`ÖNCE`), sağ yarıda parlayan vitray + Katedral Muhafızı (`SONRA`). Maksimum **3 kelime** büyük fildişi/altın metin: `3 AI · 1 OYUN` (veya `GRİ KUTUDAN ŞAHESERE`).

### Final Kalite Kontrol (QC) Listesi (Yükleme Öncesi)
- [ ] **İlk 5 sn testi:** Video sessiz açıldığında bile ilk 3 saniyede vitray patlaması ve gri kutu kontrastı anlaşılıyor mu?
- [ ] **Split-screen hizası:** `M1` ve `M3` geçişinde cam ve platform geometrileri kaymadan piksel piksel örtüşüyor mu?
- [ ] **Mute testi netliği:** `1:46–1:50` arası tamamen sessiz, `1:50–1:56` arası anlatımsız saf Tone.js SFX duyuluyor mu?
- [ ] **Loudness doğrulaması:** `ffmpeg -i VITREUM_DEVLOG_FINAL_1080p60.mp4 -af ebur128=peak=true -f null -` çıktısı `-14.0 ± 0.5 LUFS` ve True Peak `≤ -1.0 dBTP` mi?
- [ ] **30ms fade kontrolü:** Hiçbir segment birleşiminde ses tıklaması (pop) yok mu?
- [ ] **Altyazı güvenli alan:** Türkçe karakterler (`ğ, ş, ı, İ, ö, ü, ç`) doğru render edilmiş ve hiçbir callout ile çakışmıyor mu?
- [ ] **1.5x hız testi:** Videoyu 1.5x hızda baştan sona izlerken sıkıldığın veya atlamak istediğin tek bir saniye var mı? Varsa kes!
