# VITREUM — Ana Tasarım ve Mimari Sözleşme (DESIGN_SPEC v1.0)

> **Yazan:** Claude Fable 5.2 (Baş Tasarımcı, Sistem Mimarı, Bölüm Tasarımcısı, Anlatı Yönetmeni)
> **Uygulayanlar:** GPT-6.3 Astra (simülasyon, bölüm/replay motoru, video hattı) · Gemini 4 Carbon (render, shader, VFX, ses)
> **Yığın (mevcut `package.json`):** TypeScript 7 · Vite 8 · Three.js 0.187 · GSAP 3 · Tone.js 15 · zod 4 · Playwright
> **Tek cümle:** Vitraydan yapılmış yaşayan bir dünyadan elmasla bir parça kes, içindeki su/nöbetçi/patlama ile birlikte 90° çevir, altınla geri lehimle ya da paramparça et.

Bu belge tek doğruluk kaynağıdır. Bir kural burada yazmıyorsa yoktur; iki dosya çelişirse bu belge kazanır. `§3`teki tipler **dondurulmuştur**: değiştirmek isteyen önce bu dosyayı günceller, sonra kodu.

---

## 0. Okuma Kılavuzu, Sahiplik ve Kilometre Taşları

### 0.1 Koordinat ve gösterim

- Mantıksal dünya `1200 × 675` px, orijin sol üst, `+x` sağ, `+y` aşağı. 1080p çıktı tam `×1.6` ölçektir.
- Izgara: hücre `25 px`, `48 × 27` hücre. `C[cx, cy, cw, ch]` hücre dikdörtgeni (sol üst hücre + boyut), `P(x, y)` piksel noktası, `R(x, y, w, h)` piksel dikdörtgeni.
- Hücre `(cx, cy)` pikselde `x ∈ [25cx, 25cx+25)`, `y ∈ [25cy, 25cy+25)`; merkezi `P(25cx+12.5, 25cy+12.5)`.
- **Çerçeve (her bölümde otomatik):** satır `0–1` (alınlık, HUD buraya oyulur), satır `26`, sütun `0` ve `47` obsidyendir. **Oyun alanı:** sütun `1–46`, satır `2–25` → `x ∈ [25, 1175]`, `y ∈ [50, 650]`.
- `tick` = bir 60 Hz adım. Yakalama modunda `1 tick = 1 video karesi`.
- Yön `Dir`: `0=sağ, 1=aşağı, 2=sol, 3=yukarı`. Dönüş `Rot`: ekranda **saat yönünde** çeyrek tur sayısı (`0..3`).

### 0.2 Dosya sahipliği (çakışmasız paralel çalışma)

| Yol | Sahip | İçerik | Kural |
|---|---|---|---|
| `DESIGN_SPEC.md` | Fable | Bu belge | Değişiklik yalnızca buradan başlar |
| `src/sim/types.ts`, `src/sim/feel.ts` | Fable tanımlar, Astra dosyaya döker | `§3` tipleri, `§5.1` tablosu | Birebir kopya; yorumlamak yok |
| `src/sim/**` | Astra | Saf TS simülasyon | DOM, `Math.random`, `Date`, `performance.now` yasak |
| `src/levels/**` | Astra | `§4` verisi + demo betikleri | Sayılar bu belgeden; ayar gerekiyorsa `§4.0` toleransına uy |
| `src/app/**` | Astra | Ana döngü, girdi adaptörü, `window.__VITREUM__` | `§3.4` |
| `src/render/greybox.ts` | Astra | `greybox` + `mechanics` fazlarının düz çizimi | Carbon'u beklemeden M1/M2 çıkar |
| `src/render/**` (diğer) | Carbon | Three.js sahnesi, GLSL, VFX, HUD | Yalnızca `Readonly<SimState>` okur, asla yazmaz |
| `src/audio/**` | Carbon | Tone.js motoru + çevrimdışı render | Yalnızca `AudioEvent` tüketir |
| `scripts/**` | Astra | `verify.mjs`, `capture_milestone.mjs` | `§3.5` |
| `youtube/**` | Fable (metin), Astra (üretim betiği) | Kurgu planı | `§6` |

Render ve ses **simülasyona asla geri yazmaz**. Simülasyon render'dan hiçbir şey okumaz. Aradaki tek köprü `SimState`, `VfxEvent` ve `AudioEvent`tir.

### 0.3 Kilometre taşları (git etiketi = video kanıtı)

| Etiket | Faz | Kabul ölçütü | Sahip |
|---|---|---|---|
| `m1-greybox` | `greybox` | Bölüm 1 gri kutuyla oynanır; `npm test` Bölüm 1 demosunu kazanır; iki koşu aynı özet (hash) | Astra |
| `m2-mechanics` | `mechanics` | 5 yasa + 7 bölüm; tüm demolar `demoTicks` içinde kazanır; determinizm testi yeşil | Astra |
| `m3-shaders` | `shaders` | Cam, ışık, lehim, Voronoi shader'ları; aynı demo, aynı hash | Carbon |
| `m4-final` | `final` | VFX, sarsıntı, ses, HUD cilası; çevrimdışı ses WAV'ı; 1080p60 klipler | Carbon + Astra |

Her commit mesajına `Model: claude-fable-5.2 | gpt-6.3-astra | gemini-4-carbon` satırı eklenir. Videodaki "kim ne yaptı" iddiaları `git log` ile doğrulanır (`§6.4`).

### 0.4 Mevcut dosyalarla uyum notları

`scripts/capture_milestone.mjs` ve `youtube/DEVLOG_BLUEPRINT.md` bu belgeden önce yazılmış. Uyum kararları:

1. **API adları korunur.** Betiğin çağırdığı `setCaptureMode`, `setVisualPhase`, `loadLevel(level, { autoDemo })`, `stepFrame`, `getRecordedAudioEvents`, `setHudVisible` `§3.4`te aynı adla durur. Ses olayı alanı `frame`dir (`tick` değil), `0 ≤ frame < kare sayısı`.
2. **Kare bütçesi bölüme göre değişir.** Betiğin varsayılanı `--frames 480`. Bölüm 1–4 demoları 480 kareye sığar; Bölüm 5 `720`, Bölüm 6 `1620` ister (`LevelDef.demoTicks`). Astra: ön ayarlar `frames` değerini `demoTicks`ten okusun; `M5` ön ayarına Bölüm 6 eklensin.
3. **Rol dağılımı.** Blueprint `§2/§4` rolleri ters yazmış. Doğrusu: Fable tasarım + sözleşme + anlatı, Astra motor + video hattı, Carbon shader + VFX + ses. `§6` bunu düzeltir.
4. **Mekanik tarifleri.** Blueprint'teki "görüş konili nöbetçi", "su çarkıyla dönen platform", "zinciri patlatan zaman dalgası" bu oyunda yok. Geçerli olan `§2.4`teki beş yasadır. `§6` seslendirmesi blueprint `§4` metinlerinin yerine geçer; blueprint `§3` (video tipografisi) ve `§5` (FFmpeg / edge-tts) aynen geçerlidir.
5. **Hit-stop etiketi.** 60 Hz'de 45 ms yoktur; kesim hit-stop'u 3 tick = **50 ms**. Videodaki etiket `50 ms HİT-STOP` olur.

---

## 1. Sanat Yönü ve Görsel Dil

### 1.1 Ana fikir

Oyun ekranı, bir Venedik atölyesinin duvarına asılmış **tek bir vitray pencere**dir. Oyuncu pencerenin iç tarafındadır; güneş arkadan vurur. Görülen her şey camdır: su kobalt camın içinde akar, ateş yakut camın içinde yanar. Kesmek gerçek bir cam ustası hareketidir, lehim altındır ve iz bırakır. Bölümün sonunda pencere, oyuncunun kendi altın dikişleriyle süslenmiş olur. Kırık gizlenmez, tarihe dönüşür (Kintsugi).

**Yasaklar:** neon, siber mor/camgöbeği gradyan, siyah zemin üstüne parlayan çizgi, bloom'la boğulmuş kenar, "sci-fi" HUD. Parlaklık ışıktan gelir (arkadan geçen güneş), kendiliğinden ışıyan boyadan değil.

### 1.2 Palet (tam hex)

| Rol | Koyu | Ana | Açık / parıltı | Kullanım |
|---|---|---|---|---|
| Parşömen duvar (arka plan) | `#8C7A56` | `#E9DCC0` | `#F7EFDC` | Pencerenin arkasındaki sıcak gün ışığı ve atölye duvarı |
| Kurşun çerçeve (came) | `#17181D` | `#2B313E` | `#5B6272` | Hücreler arası hatlar, alınlık, HUD oyması |
| Obsidyen (kesilmez) | `#0E0C12` | `#1B1722` | `#3A2F45` | Çerçeve taşı; çift kontur + çapraz tarama |
| Kobalt su camı | `#16397A` | `#2456B8` | `#A9CCF2` | Su parçacıkları, çeşme, su kadehi dolgusu |
| Yakut ateş / lav camı | `#7A1022` | `#B3202E` | `#FF8A3C` (çekirdek `#FFD9A0`) | Lav, alev perdesi, nöbetçi ışını, Muhafız kalkanı |
| Kehribar zaman camı | `#9A5E12` | `#E59838` | `#FFD98A` | Zaman hapsi bölgesi, donmuş patlama |
| Kristal prizma camı | `#B9CCD2` | `#DDEBEE` | `#F8FCFD` | Mercek, prizma, kristal kilit. Dağılma tonları: `#F2C4D0`, `#BFE3D0`, `#C9D4F5` |
| Zümrüt cam | `#14493A` | `#1F6B4F` | `#57B98F` | Su geçirmeyen, ışık geçiren duvar |
| Fildişi süt camı | `#B9AD92` | `#F1E9D8` | `#FFFBF0` | Opak zemin, duvar, kaide |
| Bazalt (soğumuş lav) | `#2E2B27` | `#4A4640` | `#6E685F` | Suyla sönmüş lav |
| Buz / kırağı camı | `#7FA9B6` | `#CFE6EA` | `#F2FBFC` | Buz barajı (kesilmez) |
| Erimiş Kintsugi altını | `#8A6A1E` | `#D4AF37` | `#FFD97D` (kıvılcım `#FFF1C2`) | Lehim dikişi, altın lazer, kadeh, zafer |
| Mürekkep (HUD metni) | — | `#F6EFE2` | — | Alınlıktaki oyma yazı ve sayılar |
| Pas kırmızısı (geçersiz) | — | `#8E2B1F` | — | Geçersiz kesim / yerleştirme uyarısı |

Doygunluk kuralı: ekranın en doygun üç şeyi her zaman **su, ateş ve altın**dır. Fildişi, kurşun ve parşömen bilerek soluktur. Altın yalnızca oyuncunun eylemiyle (lehim, odaklanmış ışık, zafer) ortaya çıkar; dekor olarak altın kullanılmaz.

### 1.3 Katman sırası (arkadan öne)

| z | Katman | Not |
|---|---|---|
| 0 | Gökyüzü ışığı | `#FFF4D8 → #F0D9A6` dikey gradyan + yavaş bulut gölgesi (deterministik, `simStep`ten) |
| 1 | Cam hücreleri | 48×27 veri dokusundan tek tam ekran quad |
| 2 | Kurşun hatlar | Farklı malzemeli komşu hücreler arasında 3 px; kilitli hücrelerde baklava kafes |
| 3 | Altın dikişler ve kesik izleri | `SimState.seams` |
| 4 | Varlıklar | Çeşme, nöbetçi, kadeh, kilit, bomba, Muhafız |
| 5 | Akışkan | Metaball (bulanıklaştır + eşikle) kobalt cam; parçacık başına sprite değil |
| 6 | Işınlar | Güneş, odak, altın, yakut |
| 7 | Tutulan parça | 14 px "yükseltilmiş"; gölgesi alt katmanlara düşer |
| 8 | VFX | Voronoi kırıkları, kıvılcım, buhar, şok halkası |
| 9 | HUD | Alınlık oyması, imleç, geçici çağrı yazıları |

### 1.4 Işıklandırma (Carbon için shader sözleşmesi)

Işık yönü sabit: sol üstten sağ alta, `L = normalize(0.55, 0.83)` (ekran uzayı). Hiçbir shader duvar saatine bakmaz; zaman `u_time = simStep × FIXED_DT`.

1. **Arkadan vuran katedral güneşi (transmisyon):** `renk = camTonu × arkaIşık(uv)`. `arkaIşık` gökyüzü gradyanı × düşük frekanslı gürültü (el yapımı camın dalgası, 0.8–1.0 arası). Opak camlar (fildişi, bazalt, obsidyen) ışığı %25–0 geçirir, kendi dokularıyla görünür.
2. **Cam kalınlık kenarı (bevel):** her malzeme sınırında içe doğru 3 px pah. Işığa bakan kenar `+%35` parlak, karşı kenar `−%30`. Pah bölgesinde arka plan UV'si normal yönünde `0.012` kaydırılır (kırılma).
3. **Parallax gölge:** cam katmanı parşömenin 6 px önündedir; kurşun hatların gölgesi `L × 6 px` kayık düşer. Tutulan parça 14 px yüksektir: gölgesi `(8, 12) px` kayık, 10 px yumuşak, `%35` opak; ayrıca camın kendi renginde, `%20` opak bir "renkli ışık lekesi" düşer.
4. **Renkli ışık havuzları:** su, ateş, kehribar ve altın lazer, altındaki fildişi/parşömene kendi renginde 40–60 px yumuşak leke bırakır (eklemeli, en çok `0.25`).
5. **Altın dikiş parlaması:** dikiş 2.5 px çekirdek `#FFD97D` + 6 px hale `#D4AF37`. Doğduğu an çevresini 350 ms'de dolaşan bir ışık süpürmesi; sonra 6 saniyede bir, 0.5 saniyelik hafif parıltı (faz = `seam.id`).
6. **Dönüş okuması (grain):** her hücrede yerçekimi yönünü gösteren çok hafif Art Nouveau "kamçı" çizgileri (`%8` kontrast). Döndürülmüş panoda çizgiler de döner; oyuncu suyun nereye düşeceğini camın damarından okur.
7. **Kilit okuması:** kesilemez/lehimlenemez hücreler (`CellFlag.Locked`) ince baklava kurşun kafesle örtülür. Obsidyen, lav, alev ve buzda çift kontur vardır. Renk körlüğü için her malzemenin deseni ayrıdır; hiçbir bilgi yalnızca renkle verilmez.

### 1.5 Görsel fazlar (`setVisualPhase`)

Dört faz da **aynı simülasyonu, aynı kamerayı, aynı kare zamanlamasını** kullanır. Yalnızca çizim değişir.

| Faz | Çizim | VFX / sarsıntı | Ses | HUD |
|---|---|---|---|---|
| `greybox` | Düz gri dikdörtgenler (`#3A3D45` zemin, `#8A8F9A` katı, `#C9CCD3` varlık), su mavi nokta, ışın 2 px çizgi | Yok | Yok | Tek renk monospace sayılar |
| `mechanics` | `§1.2` ana renkleriyle düz dolgu, 1 px kontur, shader yok | Yok | Yok | Aynı yerleşim, düz |
| `shaders` | Tam cam, ışık, dikiş, Voronoi shader'ları | Yalnızca shader'ın parçası olanlar (dikiş, kırık); parçacık, sarsıntı, flaş yok | Yok | Final yerleşim, animasyonsuz |
| `final` | Hepsi | Hepsi | Hepsi | Hepsi |

Hit-stop simülasyonun parçasıdır ve dört fazda da çalışır; bu sayede fazlar kare kare hizalı kalır.

### 1.6 Tipografi ve diegetik arayüz

- **Dil:** oyun içi her metin Türkçe. Yazı tipleri depoya gömülür (woff2), `İ ı Ş ş Ğ ğ Ç ç Ö ö Ü ü` gliflerini içerdiği testle doğrulanır.
- **Başlık:** `Cinzel` 700 (yedek `Cormorant Garamond`, `Georgia`). **Sayı ve etiket:** `Inter` 600, tabular rakam. Başka yazı tipi yok.
- **HUD yalnızca alınlıktadır** (`y ∈ [0, 50]`), kurşuna oyulmuş gibi görünür; oyun alanının üstünde hiçbir panel durmaz.

| Öğe | Konum | Biçim |
|---|---|---|
| Bölüm | `P(40, 25)` sola yaslı | Roma rakamı + ad: `I · İLK KESİK`, Cinzel 18 px |
| Hedef | `P(600, 25)` ortalı | Kadeh (veya taç) ikonu + çevresinde dolan altın yay; yüzde yazmaz |
| Kesim hakkı | `P(1160, 25)` sağa yaslı | Elmas ikonu + sayı (`◆ 3`), Inter 18 px; par aşılırsa elmas soluklaşır |
| Muhafız (yalnız Bölüm 6) | `P(820, 25)` | Üç mücevher: kalkan, kalp, taç; kırılan söner. Çatlak ölçer: alınlık boyunca ilerleyen ince çatlak çizgisi |

- **Bölüm kartı:** yüklemede 1.2 s, ortada, Cinzel 44 px, altın alt çizgi. Girdi kilitlemez.
- **Çağrı yazıları** en çok üç kelime, 0.9 s: `KUSURSUZ AN`, `FOS!`, `ALTIN PRİZMA`, `KİLİT KIRILDI`, `KALKAN DÜŞTÜ`, `KALP ÇATLADI`, `TAÇ KIRILDI`.
- **Öğretim metinsizdir.** Bölüm 1'de imlecin yanında 6 saniye boyunca yalnızca fare + `Q/E` ikonu görünür. Geçersiz eylemde yazı çıkmaz: imleç titrer, sorunlu hücreler pas kırmızısı taranır, kısa "tık" sesi çalar.
- **İmleç:** pirinç saplı elmas kesici, ucu tam piksel noktasında. Sürüklerken arkasında 0.3 s sönen beyaz çizik izi.

---

## 2. Çekirdek Mekanik ve Kontrol Şeması

### 2.1 Döngü

`KES → (ÇEVİR) → LEHİMLE` ya da `KES → (TAŞI) → PARÇALA`. Oyuncu avatarı yoktur; imleç ustanın elidir. Tutulan parça dünyanın üstünde süzülür ve dünyayla etkileşmez.

### 2.2 Kontroller

| Girdi | Durum | Eylem | `InputCommand` |
|---|---|---|---|
| Sol tuş bas-sürükle-bırak | Boşta | Izgaraya oturan kesim dikdörtgeni; bırakınca parça kopar ve imlece yapışır | `cutBegin` → `cutEnd` |
| Sol tık, sonra ikinci sol tık | Boşta | Aynı kesim, sürüklemeden (ilk tık köşe, ikinci tık karşı köşe). 8 px'ten az hareketle bırakılan tık "tık" sayılır | `cutBegin` → `cutEnd` |
| Sağ tık / `Esc` | Kesim çizerken | Kesimi iptal | `cutCancel` |
| `E`, `R`, tekerlek aşağı | Parça tutarken | 90° saat yönünde | `rotate {dir: 1}` |
| `Q`, tekerlek yukarı | Parça tutarken | 90° saat yönü tersine | `rotate {dir: -1}` |
| Sol tık | Parça tutarken | Kintsugi lehimi: parçayı imlecin altındaki ızgara konumuna kaynat | `place` |
| Sağ tık / `Space` | Parça tutarken | Voronoi parçalama | `shatter` |
| `Z` | Her zaman | Son kesimden önceki ana geri sar (8 derinlik) | `undo` |
| `R` (0.4 s basılı tut) | Parça tutmuyorken | Bölümü sıfırla; imleç çevresinde dolan halka | `reset` |
| `1`–`7` | Parça tutmuyorken | Bölüm 1–6 / Atölye | `loadLevel` |
| `M` | Her zaman | Ses aç/kapa (komut üretmez) | — |

Hantallığı önleyen kurallar:

- **Girdi tamponu:** hit-stop sırasında gelen komutlar sırayla bekler, ilk canlı tick'te uygulanır. Hiçbir tuş yutulmaz.
- **Dönüş anlıktır:** simülasyonda `rot` aynı tick'te değişir; yaylı animasyon yalnızca görseldir. Art arda dönüşler arası en az 6 tick.
- **Tutma serbesttir:** parça tutulurken dünya normal hızda akar; parçanın **içi donuktur** (su, nöbetçi saati, patlama yaşı durur).
- **Parça bırakılamaz:** ya lehimlenir ya parçalanır. Kesildiği boşluk her zaman geçerli bir lehim yeridir.
- **Önizleme:** kesim çizerken ızgaraya oturmuş dikdörtgen (geçerli: fildişi-altın kesik çizgi; geçersiz: pas kırmızısı + sorunlu hücreler taralı). Tutarken hedef konumda `%35` opak hayalet ve dikiş çizgisi; geçersizse kırmızı.

### 2.3 Kesim, dönüş, lehim, parçalama kuralları

**Malzeme tablosu** (`Mat`):

| Mat | Akışkana katı | Işına opak | Kesilir | Özel |
|---|---|---|---|---|
| `Clear` | hayır | hayır | evet | Boş saydam cam |
| `Obsidian` | evet | evet | **hayır** | Çerçeve; her şeyi durdurur |
| `Ivory` | evet | evet | evet | Opak duvar, zemin |
| `Emerald` | evet | **hayır** | evet | Suyu tutar, ışığı geçirir |
| `Basalt` | evet | evet | evet | Sönmüş lav |
| `Lava` | evet | evet | **hayır** | Suyu yutar; `hp 8` su parçacığı sonra `Basalt` olur |
| `Flame` | hayır | hayır | **hayır** | Alev perdesi; suyu yutar; `hp 4` sonra `Clear` + buhar |
| `Ice` | evet | evet | **hayır** | Altın lazerle `hp 30` tick'te, patlamayla anında erir → `Clear` + 6 su parçacığı |
| `Amber` | hayır | hayır | evet | İçindeki her şey için zaman `× 0.08` |
| `Crystal` | hayır | hayır (mercek +1) | evet | Mercek camı |
| `CrystalDouble` | hayır | hayır (mercek +2) | evet | Üst üste iki mercek |
| `MirrorSlash` `/` | hayır | yansıtır | evet | 45° prizma: sağ↔yukarı, sol↔aşağı |
| `MirrorBack` `\` | hayır | yansıtır | evet | 45° prizma: sağ↔aşağı, sol↔yukarı |

Kesilmezlerin gerekçesi oyuncuya tek bakışta okunur: elmas **sıvıyı** (lav, alev), **kırağıyı** (buz) ve **çerçeve taşını** çizemez. Bunun dışında, `CellFlag.Locked` taşıyan her hücre (baklava kafes) ne kesilir ne üstüne lehim tutar; bölüm tasarımının kısıt aracıdır.

**Kesim geçerliliği** (`cutEnd` anında; geçersizse hak harcanmaz, `cutInvalid` olayı çıkar):

1. Dikdörtgen iki köşenin hücrelerini kapsar; her kenar `MIN_CUT = 2` ile `MAX_CUT = 8` hücre arası (50–200 px). Sürükleme 8 hücreyi aşarsa dikdörtgen başlangıç köşesinden 8 hücrede kırpılır; 2'den kısaysa geçersizdir.
2. Tamamı oyun alanı içinde.
3. İçinde kesilmez malzeme veya `Locked` hücre yok.
4. Hiçbir varlığın kutusu sınırla **kısmen** kesişmiyor (varlık ya tam içeride ya tam dışarıda); içeride `anchored` varlık yok.
5. `cutsUsed < cutBudget`.

Geçerli kesimde: hücreler, tam içerideki varlıklar, merkezi içerideki su parçacıkları ve **merkezi içerideki patlamalar** parçaya geçer. Geride `Clear` hücreler (grain `0`) ve ince bir kesik izi kalır. İçerideki **patlamamış bombanın fitili kesilir** (`defused = true`). Kesim anında geri alma için tam durum kopyası alınır.

**Dönüş** (parça `W × H` px, `cw × ch` hücre):

| | Saat yönü (`dir = 1`) | Tersi (`dir = -1`) |
|---|---|---|
| Hücre `(i, j)` | `(ch−1−j, i)` | `(j, cw−1−i)` |
| Nokta `(lx, ly)` | `(H − ly, lx)` | `(ly, W − lx)` |
| Hız `(vx, vy)` | `(−vy, vx)` | `(vy, −vx)` |
| `Dir d`, grain `g` | `(d+1) & 3`, `(g+1) & 3` | `(d+3) & 3`, `(g+3) & 3` |
| Prizma | `/` ↔ `\` | `/` ↔ `\` |

Yeni boyut `ch × cw`. Parçanın merkezi imleçte kalır. **Grain** hücrenin yerçekimi yönüdür: `yerçekimiYönü = (1 + g) & 3`. Yani saat yönünde bir dönüş "aşağı"yı sola, tersine bir dönüş sağa çevirir. Lehimlenen pano bu yönü kalıcı olarak taşır.

**Lehim** (`place`): sol üst hücre `round((imleç − boyut/2) / 25)`, oyun alanına kırpılır. Hücre hücre birleştirme:

| Hedef hücre | Parça hücresi | Sonuç |
|---|---|---|
| kesilmez malzeme veya `Locked` | herhangi | **geçersiz** |
| herhangi (kesilebilir) | `Clear` | hedef kalır |
| `Clear` | herhangi | parça hücresi |
| `Crystal` | `Crystal` | `CrystalDouble` (mercek çakışması) |
| `Amber` | `Amber` | `Amber` |
| diğer tüm çiftler | | **geçersiz** |

Ek koşullar: ayak izinde `anchored` varlık yok; parçadaki varlıklar hedefteki varlıklarla kesişmiyor. Geçerliyse ayak izindeki tüm hücrelerin grain'i parçanınkiyle değişir, içerik dünya koordinatına taşınır ve saatler kaldığı yerden devam eder, `seams` listesine kalıcı altın dikiş eklenir. Katı hücrenin içinde kalan su parçacığı en yakın boş hücreye itilir (2 hücre içinde yoksa silinir). Geçersizse `placeInvalid` olayı çıkar, parça elde kalır.

**Parçalama** (`shatter`): parça ve hücreleri yok olur (her yerde yapılabilir, kilitli bölgenin üstünde de).

- İçindeki su, merkezden dışa `180–320 px/s` hızla saçılır.
- İçindeki nöbetçi ve çeşme yok olur.
- İçindeki fitili kesik bomba **fos** çıkar (`dud`).
- İçindeki her donmuş patlama, bulunduğu dünya noktasında **tam güçle yeniden doğar** (`released` / `megaReleased`).
- 180 px yarıçaplı şok dalgası su parçacıklarına `260 × (1 − d/180) px/s` itme verir. Şok dalgası hasar vermez.
- Görsel olarak en az 30 Voronoi kırığı (`§5.3`).

**Geri al** (`Z`): son kesimin başındaki durum kopyasına döner (su, saatler, PRNG dahil). `tick` geri gitmez; yalnızca `simStep` ve dünya geri sarılır.

### 2.4 Beş Etkileşim Yasası

Tüm sabitler `src/sim/types.ts` içindedir (`§3.1`).

#### Yasa 1 — Su ve Ateş

- **Çeşme (`spout`):** her `interval` tick'te bir parçacık; hız `speed` (varsayılan `300 px/s`), yön `dir`, hız `±%6`, açı `±3°` PRNG sapması. `maxAlive` dolunca bekler.
- **Parçacık:** yarıçap `4 px`, dinlenme aralığı `7 px`, yerçekimi `GRAVITY = 900 px/s²` **bulunduğu hücrenin grain yönünde**, hız sınırı `700 px/s`, ömür `900 tick`, en çok `MAX_FLUID = 1000`. Çarpışma hücre ızgarasıyla (sekme `0.1`), parçacıklar arası konum tabanlı ayrıştırma (2 yineleme, dizin sırasıyla). Serbest jet balistik kalmalıdır (ayrıştırma jeti yavaşlatmaz).
- **Döndürülmüş çeşme:** çeşme parçayla döner, pano yerçekimi de aynı yöne döner. Jet pano içinde hızlanır, panodan çıkınca dünya yerçekimiyle parabol çizer. **Kabul testi:** 4×4 panoda çeşme yerel `P(12.5, 62.5)`, yön sağ → pano çıkış hızı `497 ± 15 px/s`; çıkıştan `375 px` ötede düşüş `256 ± 20 px`.
- **Alev perdesi (`Flame`):** dokunan su parçacığı yok olur, hücre `hp −1`. `hp 0` → `Clear` + `quench {to: 'steam'}`. Su jeti alevde kendi genişliğinde bir delik açar ve içinden geçer.
- **Lav (`Lava`):** dokunan su yok olur, `hp −1` (`hp 8`). `hp 0` → `Basalt` + `quench {to: 'basalt'}`. Sönmüş lav, suyun üstünden akabileceği köprüdür.
- **Kadeh (su):** `bowl` kutusuna giren parçacık emilir, `fill +1`. `fill ≥ target` → uyanır.
- **Su çarkı (`wheel`, yalnızca Atölye):** kutusundan geçen her parçacık `spin +1`; `spin` tick başına `0.5` söner; `spin ≥ target` iken çan çalar.
- **Gider (`drain`):** kutusuna giren parçacık silinir.

#### Yasa 2 — Dönen Nöbetçi

- Yakut gözlü cam nöbetçi (`44 × 44 px`, merkezi hücre merkezinde). Kendi saatiyle çalışır: `clock ≥ offset` ve `(clock − offset) mod period < pulse` iken yakut ışın atar (`dir` yönünde, hücre merkez hattında). Atıştan önceki 20 tick gözü parlar (`sentinelCharge`).
- Yakut ışın her atışta ilk değdiği hasar alabilir varlığa `1` hasar verir (atış başına bir kez). Opak hücrede durur; kristalden etkilenmeden geçer; prizmada yansır.
- Kesilip döndürülünce `dir` de döner. İki dönüş = 180°: nöbetçi artık arkasındakini vurur.
- Tutulurken saati donar; kehribarda saati `× 0.08` akar. Parçalanırsa, yakut/altın ışın ya da patlama alırsa ölür.

#### Yasa 3 — Kristal Mercek ve Prizma

- **Güneş gözü (`oculus`)** çerçeveden sürekli, eksene hizalı bir güneş ışını yollar. Tek başına ışın zararsızdır; yalnızca ışık kadehini uyandırır.
- Işın hücre merkez hattında ilerler. Malzemesi öncekinden farklı bir hücreye girerken: `Crystal` → `lens +1`, `CrystalDouble` → `lens +2`.
  - `lens 0` → `sun` (soluk altın-beyaz, 4 px).
  - `lens 1` → `focus` (daha parlak, 6 px; hâlâ zararsız).
  - `lens ≥ 2` → **`gold` — Altın Prizma Lazeri** (10 px çekirdek, `lensFocus` olayı).
- İki yol da geçerlidir: mercekleri **üst üste lehimle** (`CrystalDouble`) ya da aynı ışın üstünde **art arda diz**.
- **Altın lazer:** `Ice` hücresini tick başına `hp −1` eritir; hasar alabilir varlıkta her 30 temas tick'i `1` hasar; bombaları patlatır; nöbetçiyi öldürür.
- **Prizma:** ışını 90° çevirir (`§2.3` tablosu). Parça dönünce `/` ve `\` yer değiştirir; prizmanın açısı da döner.
- Tek ışın en çok 200 hücre ve 16 yansıma izler. Işınlar her tick sıfırdan hesaplanır, parçada taşınmaz.

#### Yasa 4 — Kehribar Zaman Hapsi

- `Amber` hücresindeki her şeyin yerel zamanı `AMBER_TIME_SCALE = 0.08` ile çarpılır (yaklaşık 12 kat yavaş): su, bomba, nöbetçi saati, patlama yaşı. Bir patlamanın saati **merkezinin** bulunduğu hücreye göre işler.
- **Bomba:** çarpma fitilli; katı hücreye ya da katı varlığa değince patlar. Kehribara düşen bomba bal içindeymiş gibi yavaşça iner, zemine değer ve patlama **5.6 saniyelik** ağır çekime yayılır (`0.45 s / 0.08`).
- **Kesim kuralı:** patlamamış bombayı kesersen fitilini kesmiş olursun → fos. Yalnızca **yanmakta olan patlama** taşınabilir. Patlama merkezini içine alan kesim, alev topunu parçaya hapseder (görsel olarak parçanın sınırına kırpılır). Yaşının ilk `%25`inde yakalanırsa `KUSURSUZ AN`.
- **Serbest bırakma:** parçalanınca patlama o noktada **%100 güçle** yeniden doğar: yaş `0`, tüm yarıçapta düz hasar. Lehimlenirse kaldığı yaştan, kaldığı hızda devam eder (zayıf seçenek).

| Patlama | Yarıçap | Süre (yerel) | Hasar |
|---|---|---|---|
| `bomb` | 110 px | 0.45 s | merkezden yarıçapın 1/3'üne kadar `3`, 2/3'üne kadar `2`, ötesi `1` |
| `released` | 140 px | 0.35 s | her yerde `3` |
| `mega` | 160 px | 0.50 s | `6 / 4 / 2` (üçte birlik halkalar) |
| `megaReleased` | 190 px | 0.40 s | her yerde `6` |

Yarıçap `maxRadius × easeOutCubic(yaş / süre)`. Dalga cephesi bir varlığa ilk ulaştığında bir kez hasar verir; hasar `armor`dan küçükse sekme (`armorClink`). Cephe içindeki `Ice` hücreleri erir; su parçacıkları dışa itilir.

#### Yasa 5 — Altın Kadeh ve Gül Pencere (kazanma koşulu)

Her bölümde hedef ilk karede, açıklamasız okunur: ekranın en büyük altın nesnesi, üstünde ağır ağır nefes alan bir hale, alınlıkta aynı ikon.

- **Su kadehi:** boş kâse, içinde kobalt damla işareti. Dolunca uyanır.
- **Işık kadehi:** kâsesinde sönük güneş işareti. `sun`, `focus` ya da `gold` ışın 60 tick kesintisiz değince uyanır (değmeyince tick başına 2 geri sayar).
- **Kasa (Bölüm 4):** kırılınca içinden uyanmış kadeh çıkar.
- **Taç (Bölüm 6):** Muhafız'ın tacı kırılınca gül pencere açılır.

Uyanış: 60 tick'lik zafer gösterisi, sonra `status = 'won'`. Yıldızlar: `★` bitir, `★★` par kesim sayısı içinde, `★★★` par içinde ve hiç `Z` kullanmadan.

**Hasar matrisi** (boş hücre = etkisiz):

| Hedef | `hp` | `armor` | Yakut ışın | Altın lazer | Patlama |
|---|---|---|---|---|---|
| Kristal kilit (zayıf nokta) | 2–3 | 1 | 1 / atış | 1 / 30 tick | cephe hasarı |
| Nöbetçi | 1 | 1 | ölür | ölür | ölür |
| Bomba | — | — | patlar | patlar | patlar |
| Zırhlı kasa | 3 | 3 | — | — | yalnız hasar `≥ 3` |
| Muhafız kalkan mührü | 3 | 1 | 1 / atış | — | — |
| Muhafız kalbi | 6 | 1 | — | 1 / 30 tick | — |
| Muhafız tacı | 6 | 6 | — | — | yalnız `megaReleased` |

`weak` kutusu olan varlıklar (kilit, kalkan) yalnızca ışın ya da patlama cephesi o kutuya değerse hasar alır; gövdeye isabet `armorClink` üretir.

### 2.5 Bir tick'in sırası (determinizm sözleşmesi)

1. `frame == tick` olan komutları liste sırasıyla uygula (hit-stop'ta bekleyenler dahil).
2. `hitstop > 0` ise: `hitstop −= 1`, `tick += 1`, dur (olaylar yine dağıtılır).
3. Varlıklar, `id` sırasıyla: çeşme, dağıtıcı, bomba hareketi, nöbetçi saati, Muhafız yapay zekâsı.
4. Akışkan: hareket, çarpışma, ayrıştırma, etkileşimler (alev, lav, kadeh, gider, çark).
5. Işınlar: sıfırdan izle, etkileri uygula (buz, kilit, kadeh, kalp, bomba).
6. Patlamalar: yaş, cephe hasarı, itme, bitenleri sil.
7. Kazanma / kaybetme, Muhafız faz geçişi.
8. `simStep += 1`, `tick += 1`. Olaylar abonelere dağıtılır.

Yasaklar: `Math.random`, `Date`, `performance.now`, `Map`/`Set` üzerinde sıraya güvenen yineleme, render'dan veri okuma. Hedef: aynı derleme + aynı Chromium + aynı komut listesi → aynı `getStateHash()`.

---

## 3. Paylaşılan TypeScript Sözleşmesi

### 3.1 `src/sim/types.ts` (birebir)

```ts
// ───────── Sabitler ─────────
export const WORLD_W = 1200;
export const WORLD_H = 675;
export const CELL = 25;
export const GRID_W = 48;
export const GRID_H = 27;
export const FIXED_DT = 1 / 60;
export const PLAY = { cx0: 1, cy0: 2, cx1: 46, cy1: 25 } as const; // dahil
export const MIN_CUT = 2;
export const MAX_CUT = 8;
export const GRAVITY = 900;            // px/s²
export const FLUID_RADIUS = 4;
export const FLUID_REST = 7;
export const FLUID_MAX_SPEED = 700;
export const FLUID_LIFE = 900;         // tick
export const MAX_FLUID = 1000;
export const AMBER_TIME_SCALE = 0.08;
export const UNDO_DEPTH = 8;
export const ROTATE_COOLDOWN = 6;      // tick
export const SHOCK_RADIUS = 180;
export const SHOCK_IMPULSE = 260;
export const LIGHT_CHALICE_TICKS = 60;
export const GOLD_TICKS_PER_DAMAGE = 30;

// ───────── Temel tipler ─────────
export type Vec2 = { x: number; y: number };
export type PxRect = { x: number; y: number; w: number; h: number };
export type CellRect = { cx: number; cy: number; cw: number; ch: number };
export type Rot = 0 | 1 | 2 | 3;       // saat yönünde çeyrek tur
export type Dir = 0 | 1 | 2 | 3;       // 0 sağ, 1 aşağı, 2 sol, 3 yukarı
export type LevelId = 1 | 2 | 3 | 4 | 5 | 6 | 7;
export type VisualPhase = 'greybox' | 'mechanics' | 'shaders' | 'final';

export const Mat = {
  Clear: 0, Obsidian: 1, Ivory: 2, Emerald: 3, Basalt: 4, Lava: 5, Flame: 6,
  Ice: 7, Amber: 8, Crystal: 9, CrystalDouble: 10, MirrorSlash: 11, MirrorBack: 12,
} as const;
export type Mat = (typeof Mat)[keyof typeof Mat];

export const CellFlag = { Locked: 1 } as const;

/** Tohumlu PRNG. Durum SimState.rng içinde yaşar; kopyalanır ve geri alınır. */
export function mulberry32(s: { rng: number }): number {
  let t = (s.rng = (s.rng + 0x6d2b79f5) | 0);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

// ───────── Izgara ─────────
/** Dizin = cy * GRID_W + cx. Parçada: j * cw + i. */
export interface GridState {
  mat: Uint8Array;    // Mat
  grain: Uint8Array;  // Rot; yerçekimi yönü = (1 + grain) & 3
  hp: Uint8Array;     // Lava 8, Flame 4, Ice 30; diğerleri 0
  flags: Uint8Array;  // CellFlag bit alanı
}

// ───────── Varlıklar ─────────
export type EntityKind =
  | 'spout' | 'drain' | 'chalice' | 'sentinel' | 'lock' | 'oculus'
  | 'dispenser' | 'bomb' | 'safe' | 'wheel'
  | 'bossScepter' | 'bossShield' | 'bossHeart' | 'bossCrown' | 'bossHand';

export interface EntityBase {
  id: number;
  kind: EntityKind;
  x: number; y: number;          // merkez (dünyada dünya px, parçada yerel px)
  w: number; h: number;          // eksene hizalı kutu
  dir: Dir;                      // yönü olmayanlarda 0
  anchored: boolean;             // true: kesilemez, üstüne lehim tutmaz
  solid: boolean;                // akışkanı ve bombayı durdurur
  blocksBeam: boolean;
  hp: number;
  armor: number;
  heat: number;                  // altın lazer temas sayacı
  clock: number;                 // yerel zaman (tick, kesirli); kehribarda yavaş akar
  alive: boolean;
}
export interface Spout extends EntityBase {
  kind: 'spout'; interval: number; speed: number; maxAlive: number; aliveCount: number;
}
export interface Drain extends EntityBase { kind: 'drain' }
export interface Chalice extends EntityBase {
  kind: 'chalice'; need: 'water' | 'light'; bowl: PxRect; fill: number; target: number; awake: boolean;
}
export interface Sentinel extends EntityBase {
  kind: 'sentinel'; period: number; pulse: number; offset: number; firing: boolean; hitThisPulse: boolean;
}
export interface Lock extends EntityBase { kind: 'lock'; weak: PxRect }
export interface Oculus extends EntityBase { kind: 'oculus'; active: boolean }
export interface Dispenser extends EntityBase {
  kind: 'dispenser'; period: number; first: number; mega: boolean; spawn: Vec2;
}
export interface Bomb extends EntityBase {
  kind: 'bomb'; vx: number; vy: number; radius: number; mega: boolean; defused: boolean; inAmber: boolean;
}
export interface Safe extends EntityBase { kind: 'safe' }
export interface Wheel extends EntityBase { kind: 'wheel'; spin: number; target: number }
export interface BossPart extends EntityBase {
  kind: 'bossScepter' | 'bossShield' | 'bossHeart' | 'bossCrown' | 'bossHand';
  weak: PxRect | null;
}
export type Entity =
  | Spout | Drain | Chalice | Sentinel | Lock | Oculus
  | Dispenser | Bomb | Safe | Wheel | BossPart;

// ───────── Akışkan, ışın, patlama ─────────
export interface FluidParticle {
  id: number;
  kind: 'water';
  x: number; y: number; vx: number; vy: number;
  life: number;      // kalan tick
  source: number;    // çeşme id'si (maxAlive sayımı), yoksa 0
}

export type BeamKind = 'sun' | 'focus' | 'gold' | 'ruby';
/** Her tick sıfırdan üretilir. Bir ışın, uç uca eklenen parçalardan oluşur. */
export interface BeamSegment {
  sourceId: number;
  kind: BeamKind;
  a: Vec2; b: Vec2;
  lens: number;                 // bu parçadaki mercek sayısı
  intensity: number;            // 0..1; yakut atış zarfı, güneşte 1
  end: 'cell' | 'entity' | 'mirror' | 'upgrade' | 'frame';
  hitId: number;                // end === 'entity' ise varlık id'si, değilse 0
}

export type ExplosionKind = 'bomb' | 'released' | 'mega' | 'megaReleased';
export interface ExplosionState {
  id: number;
  kind: ExplosionKind;
  x: number; y: number;
  age: number;                  // yerel saniye
  duration: number;
  maxRadius: number;
  radius: number;               // maxRadius * easeOutCubic(age / duration)
  flat: boolean;                // true: tüm yarıçapta tam hasar
  maxDamage: number;            // 3 ya da 6
  hit: number[];                // hasar almış varlık id'leri
  captured: boolean;            // bir parçanın içinde donuk
  perfect: boolean;             // yaşının ilk %25'inde yakalandı
}

// ───────── Parça, dikiş ─────────
export interface ShardState {
  id: number;
  origin: CellRect;             // dünyadan koptuğu yer
  cw: number; ch: number;       // güncel (döndürülmüş) hücre boyutu
  rot: Rot;                     // kesimden beri toplam dönüş
  grid: GridState;              // cw*ch, güncel yönelimde
  entities: Entity[];           // yerel px, güncel yönelimde, saatleri donuk
  fluids: FluidParticle[];      // yerel px
  explosions: ExplosionState[]; // yerel px, captured = true
  pos: Vec2;                    // dünya px; parçanın merkezi = imleç
  snap: { cx: number; cy: number }; // lehimlenirse sol üst hücre
  canPlace: boolean;
  invalidCells: number[];       // önizleme için sorunlu yerel hücre dizinleri
  poly: Vec2[];                 // yerel dış hat; v1'de 4 köşe
  cutFrame: number;
  rotFrame: number;             // son dönüşün tick'i (yay animasyonu)
  rotDir: 1 | -1 | 0;
}

export interface SeamState {
  id: number;
  kind: 'solder' | 'scar' | 'merge' | 'pane'; // lehim, kesik izi, mercek çakışması, bölümde hazır pano
  rect: CellRect;
  rot: Rot;
  frame: number;                // doğduğu tick
}

export interface CutDragState { anchor: Vec2; rect: CellRect; valid: boolean; invalidCells: number[] }

export interface BossState {
  phase: 1 | 2 | 3;
  phaseStep: number;            // faz başından beri simStep
  stagger: number;              // faz geçişinde kalan sersemleme tick'i
  crack: number;                // 0..1; 1'de pencere kırılır
  telegraph: number;            // 0..1; asa şarjı
  bombsThrown: number;
}

// ───────── Ana durum ─────────
export interface SimState {
  version: 1;
  tick: number;                 // bölüm yüklendiğinden beri; hiç geri gitmez; komut ve olay dizini
  simStep: number;              // fizik adımı; hit-stop'ta durur, geri alınca geri sarar
  seed: number;
  rng: number;
  levelId: LevelId;
  status: 'playing' | 'won' | 'failed';
  winFrame: number;             // yoksa -1
  grid: GridState;
  entities: Entity[];
  nextId: number;
  fluids: FluidParticle[];
  beams: BeamSegment[];
  explosions: ExplosionState[];
  held: ShardState | null;
  cut: CutDragState | null;
  cursor: Vec2;
  seams: SeamState[];
  cutsUsed: number;
  cutBudget: number;
  undosUsed: number;
  hitstop: number;              // kalan tick
  boss: BossState | null;
  vfx: VfxEvent[];              // yalnızca bu tick'in olayları
  audio: AudioEvent[];          // yalnızca bu tick'in olayları
}

// ───────── Girdi ve demo ─────────
/** frame = bölüm tick'i. Oyuncu girdisi de, demo da, replay de bu listedir. */
export type InputCommand =
  | { frame: number; type: 'cursor'; x: number; y: number }
  | { frame: number; type: 'cutBegin'; x: number; y: number }
  | { frame: number; type: 'cutEnd'; x: number; y: number }
  | { frame: number; type: 'cutCancel' }
  | { frame: number; type: 'rotate'; dir: 1 | -1 }
  | { frame: number; type: 'place' }
  | { frame: number; type: 'shatter' }
  | { frame: number; type: 'undo' }
  | { frame: number; type: 'reset' }
  | { frame: number; type: 'loadLevel'; level: LevelId };

/** Demo yazım dili; compileDemo() bunu InputCommand[] yapar ve imleç yolunu üretir. */
export type DemoAction =
  | { at: number; do: 'cut'; from: [number, number]; to: [number, number]; dur: number }
  | { at: number; do: 'rotate'; dir: 1 | -1 }
  | { at: number; do: 'carry'; to: [number, number]; dur: number }
  | { at: number; do: 'place' }
  | { at: number; do: 'shatter' }
  | { at: number; do: 'undo' };

// ───────── Bölüm tanımı ─────────
export type EntitySpec =
  { kind: EntityKind; x: number; y: number; w?: number; h?: number; dir?: Dir; anchored?: boolean }
  & Record<string, unknown>; // türe özgü alanlar; zod ile doğrulanır

export interface LevelDef {
  id: LevelId;
  roman: string;                // 'I'
  name: string;                 // 'İLK KESİK'
  seed: number;
  cutBudget: number;            // Atölye: 999
  par: number;
  warmupTicks: number;          // yüklemede sessizce ileri sarılır; tick 0 bundan sonra başlar
  fills: { mat: Mat; rect: [number, number, number, number]; locked?: boolean }[]; // sırayla, çerçeveden sonra
  locks: [number, number, number, number][]; // yalnızca Locked bayrağı
  panes: [number, number, number, number][]; // hazır pano dış hatları (SeamState kind 'pane')
  entities: EntitySpec[];
  win: { type: 'chalice' } | { type: 'safe' } | { type: 'crown' } | { type: 'none' };
  demo: DemoAction[];
  demoTicks: number;            // demo + zafer gösterisi için kare bütçesi
}

// ───────── Olaylar ─────────
type Ev<T extends string, P = {}> = { frame: number; seed: number; type: T } & P;

export type VfxEvent =
  | Ev<'levelStart', { level: LevelId }>
  | Ev<'cutDone', { rect: PxRect; shardId: number }>
  | Ev<'cutInvalid', { rect: PxRect }>
  | Ev<'rotate', { shardId: number; dir: 1 | -1 }>
  | Ev<'solder', { rect: PxRect; seamId: number; merged: boolean }>
  | Ev<'placeInvalid', { rect: PxRect }>
  | Ev<'shatter', { rect: PxRect; rot: Rot; mainMat: Mat; shardCount: number }>
  | Ev<'shock', { x: number; y: number; radius: number }>
  | Ev<'undo'> | Ev<'reset'>
  | Ev<'quench', { cx: number; cy: number; to: 'steam' | 'basalt' }>
  | Ev<'iceMelt', { cx: number; cy: number }>
  | Ev<'splash', { x: number; y: number; speed: number }>
  | Ev<'sentinelCharge', { id: number }>
  | Ev<'sentinelFire', { id: number }>
  | Ev<'sentinelDeath', { id: number; x: number; y: number }>
  | Ev<'beamHit', { x: number; y: number; kind: BeamKind }>
  | Ev<'lensFocus', { x: number; y: number }>
  | Ev<'lockHit', { id: number; hp: number }>
  | Ev<'lockBreak', { id: number; rect: PxRect }>
  | Ev<'armorClink', { x: number; y: number }>
  | Ev<'bombSpawn', { id: number }>
  | Ev<'amberEnter', { id: number; x: number; y: number }>
  | Ev<'explosionStart', { id: number; kind: ExplosionKind; x: number; y: number; slow: boolean }>
  | Ev<'explosionCapture', { id: number; shardId: number; perfect: boolean }>
  | Ev<'explosionRelease', { id: number; kind: ExplosionKind; x: number; y: number }>
  | Ev<'dud', { x: number; y: number }>
  | Ev<'safeBreak', { rect: PxRect }>
  | Ev<'chaliceProgress', { id: number; fill01: number }>
  | Ev<'chaliceAwake', { id: number; x: number; y: number }>
  | Ev<'bossTelegraph'> | Ev<'bossFire'>
  | Ev<'bossHit', { part: 'shield' | 'heart' | 'crown'; hp: number }>
  | Ev<'bossPhase', { phase: 2 | 3 }>
  | Ev<'bossCrack', { crack: number }>
  | Ev<'bossDeath'>
  | Ev<'win'> | Ev<'fail'>;

export type VfxType = VfxEvent['type'];

/** Tek atımlık sesler VfxType ile aynı adı taşır; 'loops' sürekli seslerin 6 tick'te bir anlık miksidir. */
export type AudioEvent =
  | { frame: number; type: VfxType; x: number; gain: number; pitch: number; slow: boolean }
  | { frame: number; type: 'scratch'; x: number; gain: number; pitch: number; slow: boolean }
  | { frame: number; type: 'loops'; water: number; flame: number; beam: number; gold: number; amber: number; scratch: number };
```

Notlar:

- `Ev` içindeki `seed`, o olaya özgü PRNG tohumudur (`mulberry32`den çekilir). Render tarafı kendi parçacıklarını bu tohumla üretir; böylece video da deterministiktir.
- `AudioEvent.x` dünya px (pan = `x / 1200 × 2 − 1`), `gain` `0..1`, `pitch` yarım ton, `slow` olayın kehribar içinde doğduğunu söyler.
- `warmupTicks` sırasında olay kaydedilmez; `frame` hiçbir zaman negatif olmaz.
- Serbest poligon kesim **v1 kapsamı dışıdır**. `ShardState.poly` renderer'ın tek tip çalışması ve ileride açılabilmesi için vardır; hiçbir bölüm buna ihtiyaç duymaz.

### 3.2 `src/sim/feel.ts`

`§5.1` tablosunun kod hâli. Simülasyon `hitstop` sütununu, renderer `trauma` sütununu okur.

```ts
import type { VfxType } from './types';
export const FEEL: Partial<Record<VfxType, { hitstop: number; trauma: number }>> = {
  cutDone: { hitstop: 3, trauma: 0.12 },
  solder: { hitstop: 5, trauma: 0.18 },
  shatter: { hitstop: 8, trauma: 0.55 },
  explosionStart: { hitstop: 4, trauma: 0.45 },
  explosionCapture: { hitstop: 6, trauma: 0.2 },
  explosionRelease: { hitstop: 11, trauma: 0.9 },
  lensFocus: { hitstop: 4, trauma: 0.25 },
  lockBreak: { hitstop: 6, trauma: 0.4 },
  safeBreak: { hitstop: 10, trauma: 0.8 },
  bossHit: { hitstop: 6, trauma: 0.5 },
  bossPhase: { hitstop: 14, trauma: 0.9 },
  bossDeath: { hitstop: 20, trauma: 1.0 },
  chaliceAwake: { hitstop: 6, trauma: 0.15 },
};
```

Aynı tick'te birden çok olay varsa `hitstop` en büyüğünü alır (toplanmaz); `trauma` toplanır ve `1`de kırpılır.

### 3.3 Render ve ses arayüzleri (`src/contracts.ts`)

```ts
import type { SimState, VfxEvent, AudioEvent, VisualPhase } from './sim/types';

export interface FrameInfo {
  tick: number;
  alpha: number;        // canlı modda adımlar arası 0..1; yakalama modunda her zaman 0
  capture: boolean;
}
export interface IRenderer {
  init(canvas: HTMLCanvasElement): Promise<void>;
  resize(pixelW: number, pixelH: number): void;   // her zaman 16:9; dünya tam sığar
  setVisualPhase(phase: VisualPhase): void;
  setHudVisible(visible: boolean): void;
  onVfx(e: VfxEvent, s: Readonly<SimState>): void;
  advance(ticks: number): void;                   // VFX saatini tick sayısıyla ilerlet
  render(s: Readonly<SimState>, f: FrameInfo): void;
}
export interface IAudio {
  init(): Promise<void>;                          // ilk kullanıcı hareketinde
  setVisualPhase(phase: VisualPhase): void;       // 'final' dışında sessiz
  setMuted(muted: boolean): void;
  onAudio(e: AudioEvent): void;
  renderOffline(events: AudioEvent[], frames: number): Promise<ArrayBuffer>; // 48 kHz stereo WAV
}
```

Renderer kuralları:

- **Kamera sabittir.** `OrthographicCamera`, mantıksal `1200 × 675` tam ekran; yakınlaştırma ve kaydırma yok. Sarsıntı yalnızca `final` fazında, en çok `10 px` ve `0.6°`, yalnızca çizim ofsetidir.
- Renderer'ın kendi durumu (parçacıklar, yaylar, sarsıntı, GSAP zaman çizgileri) yalnızca `advance(ticks)` ile ilerler. Yakalama modunda GSAP elle sürülür: `gsap.ticker.remove(gsap.updateRoot)` ve her tick'te `gsap.updateRoot(tick × FIXED_DT)`.
- Izgara, `48 × 27` RGBA8 `DataTexture` olarak yüklenir: `R = mat`, `G = grain | flags << 2`, `B = hp`, `A = dikiş maskesi`.
- Canlı modda girdi gecikmesini gizlemek için imleç ve tutulan parça fare konumundan çizilebilir; yakalama modunda yalnızca `state.cursor` kullanılır.

### 3.4 `window.__VITREUM__` otomasyon API'si

```ts
export interface StateSummary {
  tick: number; simStep: number; levelId: LevelId; phase: VisualPhase;
  status: SimState['status']; winFrame: number;
  cutsUsed: number; cutBudget: number; holding: boolean;
  fluidCount: number; chaliceFill01: number;
  bossPhase: 0 | 1 | 2 | 3; bossCrack: number;
  hash: string;
}

export interface VitreumAPI {
  readonly version: string;
  readonly ready: Promise<void>;

  /** true: RAF döngüsü simülasyonu ilerletmez, tuval 1920×1080 ve DPR 1 olur, DOM süsleri gizlenir,
      duvar saati kullanan her şey kapanır, ses olayları kaydedilir. */
  setCaptureMode(on: boolean): Promise<void>;
  setVisualPhase(phase: VisualPhase): Promise<void>;
  getVisualPhase(): VisualPhase;
  setHudVisible(visible: boolean): void;

  /** Bölümü kurar, warmupTicks kadar sessizce ileri sarar, tick = 0 yapar, kayıtları temizler.
      autoDemo: LevelDef.demo derlenip kuyruğa alınır. */
  loadLevel(id: LevelId, opts?: { autoDemo?: boolean; seed?: number }): Promise<void>;

  /** Tam n tick (varsayılan 1) ilerletir, sonra tam bir kare çizer. Yeni tick'i döndürür. */
  stepFrame(n?: number): number;

  /** Komutları kuyruğa alır. base 'now' (varsayılan): frame alanları şimdiki tick'e eklenir.
      base 'level': frame alanları bölüm tick'idir. zod ile doğrulanır; hatalıysa fırlatır. */
  runDemoScript(cmds: InputCommand[], opts?: { base?: 'now' | 'level' }): void;
  compileDemo(actions: DemoAction[]): InputCommand[];
  isDemoDone(): boolean;

  getState(): Readonly<SimState>;        // canlı başvuru; sayfa içi kullanım
  getSummary(): StateSummary;            // JSON güvenli; Playwright için
  getStateHash(): string;                // FNV-1a: ızgara + varlıklar + akışkan + rng + simStep

  getRecording(): InputCommand[];        // son loadLevel'dan beri uygulanan tüm komutlar
  getRecordedAudioEvents(): AudioEvent[];
  renderAudioOffline(): Promise<ArrayBuffer>;

  on(type: 'vfx' | 'audio' | 'win' | 'fail', cb: (e: unknown) => void): () => void;
}
declare global { interface Window { __VITREUM__: VitreumAPI } }
```

Bu mimari iki ayrı ihtiyacı aynı kodla karşılar:

1. **Gerçek kilometre taşları:** `m1`…`m4` etiketlerinin her biri aynı API'yi sunar; aynı demo betiği her etikette çalışır. Eski bir etikette olmayan faz istenirse `setVisualPhase` o etiketin en yüksek fazına düşer ve `getVisualPhase()` gerçeği söyler.
2. **Karşılaştırmalı çekim:** final derlemede aynı demo dört fazda kaydedilir. Kamera sabit, hit-stop simülasyonda ve komutlar tick'e bağlı olduğu için dört klip kare kare üst üste oturur; kayan perde geçişinde geometri kaymaz.

Kontrol: aynı bölüm + aynı demo için dört fazda `getStateHash()` aynı olmak **zorundadır**; `scripts/verify.mjs` bunu sınar.

### 3.5 Doğrulama ve video hattı (Astra)

- `npm test` → `scripts/verify.mjs`: her bölümü `autoDemo` ile başsız koşturur; `status === 'won'` ve `winFrame < demoTicks − 60` bekler; iki koşunun hash'ini ve dört fazın hash'ini karşılaştırır; `§2.4` Yasa 1 kabul testini ölçer.
- Tek klip: `node scripts/capture_milestone.mjs --level N --phase P --frames <demoTicks> --out milestones/LN_P.mp4`.
- Ses: betiğin yazdığı `*.audio.json` olayları `renderOffline` ile WAV'a çevrilir, FFmpeg ile eklenir. Tarayıcıdan canlı ses kaydı alınmaz.
- Klip adlandırma: `milestones/L{1..7}_{greybox|mechanics|shaders|final}.mp4`. Blueprint'in beklediği `M1…M5` dosyaları bu kliplerin birleştirilmiş hâlidir (`§6.3`).

---

## 4. Bölümler

### 4.0 Ortak kurallar

- Her bölümde çerçeve otomatik kurulur (`§0.1`), sonra `fills` sırayla uygulanır, sonra `locks`.
- Tüm ışın kaynakları ve nöbetçiler hücre merkezindedir.
- Demo sütunundaki `at` değerleri bölüm tick'idir ve **nominaldir**: fizik sabitleri bu belgeden alınırsa çalışacak biçimde hesaplanmıştır. Astra uygulamadan sonra `verify.mjs` ile doğrular; tutmazsa **önce** yalnızca `at` değerlerini kaydırır, koordinatlara dokunmaz. Koordinat değişikliği gerekirse bu dosya güncellenir.
- `cut` eylemi: imleç `at − 12`den itibaren `from` noktasına süzülür, `at`te `cutBegin`, `at + dur`da `to` noktasında `cutEnd`. `carry`: imleç `dur` tick'te yumuşak hızlanmayla `to` noktasına gider.
- Kazanınca 60 tick zafer gösterisi vardır; `demoTicks` bunu kapsar.

| Bölüm | Öğrettiği | Kesim hakkı / par | `warmupTicks` | `demoTicks` |
|---|---|---|---|---|
| I · İlk Kesik | Kes, çevir, lehimle; su ateşi söndürür | 3 / 1 | 90 | 480 |
| II · Aynadaki Düşman | Dönüş varlığın yönünü de döndürür; taşı ve hizala | 3 / 1 | 0 | 480 |
| III · Güneş Prizması | Mercek çakışması, altın lazer, buz | 3 / 2 | 600 | 480 |
| IV · Kehribar Hapsi | Zamanlama; patlamayı kes, taşı, parçala | 3 / 1 | 0 | 480 |
| V · Büyük Kintsugi | Dört parçalı zincir | 6 / 4 | 120 | 720 |
| VI · Katedral Muhafızı | Üç fazlı sınav | 12 / 6 | 0 | 1620 |
| VII · Venedik Atölyesi | Serbest deney | 999 / — | 120 | 600 |

---

### 4.1 Bölüm I — İLK KESİK

**İlk bakış kancası:** solda aslan ağzı çeşmeden dümdüz inen kobalt şelale; ortada yukarıdan aşağı yanan alev perdesi; sağda, baklava kafesin ardında boş Altın Kadeh. Su burada, kadeh orada, arada ateş. Soru sormaya gerek yok.

**Yerleşim:**

| Öğe | Tanım |
|---|---|
| Zemin | `Ivory C[1,24,46,2]` |
| Gider kuyusu | `Clear C[5,24,3,2]` + `drain R(125, 600, 75, 50)` |
| Lento (üstten geçişi kapatır) | `Obsidian C[27,2,4,7]` |
| Alev perdesi | `Flame C[28,9,2,15]` (`x 700–750`, `y 225–600`), hücre `hp 4` |
| Kilitli bölge (çeşme buraya taşınamaz) | `locks: C[31,2,16,7]`, `C[30,9,17,15]` |
| Kaide | `Ivory C[38,22,2,2]` |
| Çeşme | `spout P(162.5, 87.5)`, `dir 1`, `interval 2`, `speed 300`, `maxAlive 400`, kesilebilir |
| Kadeh (su) | merkez `P(975, 525)`, `bowl R(925, 525, 100, 25)`, `target 40`, `anchored` |

**Çözüm:**

1. Çeşmeyi içine alan 4×4 parçayı kes: `C[5,3,4,4]`. Çeşmenin yerel konumu `P(37.5, 12.5)`.
2. `Q` ile bir kez tersine çevir. Çeşme artık sağa bakar, pano yerçekimi sağa çeker; çeşmenin yeni yerel konumu `P(12.5, 62.5)`.
3. Parçayı alev perdesinin soluna taşı ve lehimle. Demo konumu `C[20,9,4,4]`: çeşme `P(512.5, 287.5)`, jet panodan `x = 600`, `y = 287.5` noktasında `≈ 497 px/s` ile çıkar.
4. Jet aleve `y ≈ 306–329` (satır 12–13) aralığında çarpar, dört hücreyi söndürüp delik açar, delikten geçer ve `x ≈ 961–980`, `y = 525–550` aralığında kâseye iner.

Çözüm tek değildir: panoyu sola alan oyuncu yukarı da kaldırmalıdır. Oyuncu jetin yayını deneyerek bulur; kilitli bölge "çeşmeyi kadehin üstüne koy" kestirmesini kapatır.

**Demo:**

| at | Eylem | Sonuç |
|---|---|---|
| 40 | `cut from (130, 80) to (220, 170) dur 26` | `C[5,3,4,4]` kopar (tick 66) |
| 76 | `rotate −1` | Çeşme sağa bakar |
| 84 | `carry to (550, 275) dur 40` | Hedef `C[20,9,4,4]` |
| 126 | `place` | Jet başlar; alev deliği `≈ 200`, kadeh `≈ 320` |

İlk 180 karede kesim, dönüş, lehim, jet ve alevde açılan delik görünür. Bu, videonun ilk üç saniyesidir.

---

### 4.2 Bölüm II — AYNADAKİ DÜŞMAN

**İlk bakış kancası:** ortada, kaidenin üstünde kırmızı gözlü cam nöbetçi sol duvara ateş ediyor, duvarda is lekeleri. Üstte bir güneş ışını sağa gidiyor ve kristal bir kapıda kesiliyor; kapının göbeğinde yakut bir yuva. Kapının ardında ışık kadehi karanlıkta.

**Yerleşim:**

| Öğe | Tanım |
|---|---|
| Zemin | `Ivory C[1,24,46,2]` |
| Bölme duvarı | `Obsidian C[34,2,2,22]`, sonra kapı boşluğu `Clear C[34,4,2,12]` |
| Kristal kilit (kapı) | `lock R(850, 100, 50, 300)`, `hp 3`, `armor 1`, `weak R(850, 250, 50, 75)` (satır 10–12), `anchored`, ışını ve suyu durdurur |
| Kilitli bölge | `locks: C[36,2,11,22]` |
| Nöbetçi kaidesi | `Ivory C[21,22,3,2]` |
| İsli duvar | `Ivory C[1,18,2,6]` |
| Kadeh rafı | `Ivory C[42,9,4,1]` |
| Güneş gözü | `oculus P(12.5, 162.5)`, `dir 0` (satır 6) |
| Nöbetçi | `sentinel P(562.5, 512.5)`, `dir 2`, `period 72`, `pulse 20`, `offset 30`, kesilebilir |
| Kadeh (ışık) | kutu `R(1062.5, 125, 75, 100)`, `target 60`, `anchored` |

**Çözüm:**

1. Nöbetçiyi 3×3 kes: `C[21,19,3,3]`.
2. İki kez çevir (180°): artık sağa bakar.
3. Yakut yuvanın hizasına kaldır ve lehimle: `C[21,10,3,3]` → nöbetçi `P(562.5, 287.5)`, ışın `y = 287.5` hattında kapının zayıf noktasına gider.
4. Üç atışta kilit kırılır, güneş ışını kadehe ulaşır.

Yerinde çevirmek yetmez: ışın satır 20'de obsidyen duvarda söner. Yuvanın dışında kapı gövdesine gelen ışın da yalnızca seker (`armorClink`). Oyuncu hem döndürmeyi hem taşımayı kullanır. Nöbetçiyi güneş ışınının satırına koyarsa ışığı kendisi keser; küçük bir tuzak.

**Demo:**

| at | Eylem | Sonuç |
|---|---|---|
| 30 | `cut from (530, 480) to (595, 545) dur 20` | `C[21,19,3,3]` (tick 50) |
| 58, 70 | `rotate 1`, `rotate 1` | 180° |
| 82 | `carry to (562, 288) dur 36` | Hedef `C[21,10,3,3]` |
| 120 | `place` | Atışlar `≈ 172, 244, 316`; kilit `≈ 316`, kadeh `≈ 380` |

---

### 4.3 Bölüm III — GÜNEŞ PRİZMASI

**İlk bakış kancası:** sağ üstte buz barajının ardında ağzına kadar dolu kobalt bir hazne; tam altında boş kadeh. Soldan gelen soluk bir güneş ışını buza çarpıp sönüyor. Yerde, raflarda iki kristal mercek duruyor.

**Yerleşim:**

| Öğe | Tanım |
|---|---|
| Zemin | `Ivory C[1,24,46,2]` |
| Baraj üstü | `Obsidian C[30,2,2,4]` |
| Buz barajı | `Ice C[30,6,2,3]` (satır 6–8), hücre `hp 30` |
| Hazne tabanı, sağ duvarı | `Obsidian C[30,9,9,1]`, `Obsidian C[38,2,1,7]` |
| Baraj ayağı | `Obsidian C[30,10,1,14]` |
| Hazne içi (kilitli) | `locks: C[32,2,6,7]` |
| Kanal sol duvarı | `Emerald C[25,5,1,5]` (ışık geçer, su geçmez) + `Ivory C[25,10,1,14]`; ikisi de kilitli |
| Kanal içi (kilitli) | `locks: C[26,9,4,15]` |
| Kaide | `Ivory C[27,22,2,2]` |
| Mercek A + raf | `Crystal C[8,14,2,3]`, `Ivory C[7,17,4,1]` |
| Mercek B + raf | `Crystal C[16,18,2,3]`, `Ivory C[15,21,4,1]` |
| Güneş gözü | `oculus P(12.5, 212.5)`, `dir 0` (satır 8) |
| Hazne çeşmesi | `spout P(887.5, 62.5)`, `dir 1`, `interval 2`, `maxAlive 300`, `anchored` |
| Kadeh (su) | merkez `P(700, 525)`, `bowl R(650, 525, 100, 25)`, `target 45`, `anchored` |

`warmupTicks 600` hazneyi doldurur. Işın satır 8'dedir, yani haznenin en alt satırı: delik açılınca haznenin tamamı boşalır.

**Çözüm:**

1. Mercek A'yı kes (`C[8,14,2,3]`), ışının üstüne lehimle (`C[12,7,2,3]`). Işın `focus` olur: parlar ama buz erimez. Oyuncu "bir tane yetmiyor"u görür.
2. Mercek B'yi kes (`C[16,18,2,3]`), A'nın **üstüne** lehimle. Hücreler `CrystalDouble` olur, ışın altın lazere döner.
3. Lazer buzun satır 8'deki iki hücresini 60 tick'te eritir. Hazne kanala boşalır, kadeh dolar.

Mercekleri üst üste koymak yerine ışın üstünde art arda dizmek de çalışır.

**Demo:**

| at | Eylem | Sonuç |
|---|---|---|
| 24 | `cut from (205, 355) to (245, 420) dur 16` | Mercek A |
| 46 | `carry to (325, 212) dur 30` | Hedef `C[12,7,2,3]` |
| 78 | `place` | Işın `focus` |
| 92 | `cut from (405, 455) to (445, 520) dur 16` | Mercek B |
| 114 | `carry to (325, 212) dur 30` | Aynı hedef |
| 146 | `place` | `ALTIN PRİZMA`; buz `≈ 206`, kadeh `≈ 400` |

---

### 4.4 Bölüm IV — KEHRİBAR HAPSİ

**İlk bakış kancası:** tavandan bir bomba düşüyor, kehribar bloğa giriyor ve bal içine düşmüş gibi yavaşlıyor. Uçurumun karşısında, hiçbir şeyin ulaşamadığı yerde zırhlı bir kasa; kapağındaki camdan içindeki kadeh görünüyor.

**Yerleşim:**

| Öğe | Tanım |
|---|---|
| Sol yaka | `Ivory C[1,22,15,4]` (üst yüzey `y = 550`) |
| Sağ yaka | `Ivory C[34,22,13,4]` |
| Uçurum dibi (dekor) | `Lava C[16,25,18,1]` |
| Kehribar bölge | `Amber C[7,14,7,8]` (`x 175–350`, `y 350–550`) |
| Kilitli bölge | `locks: C[34,2,13,20]` |
| Dağıtıcı | `dispenser P(262.5, 37.5)`, `period 600`, `first 30`, `spawn P(262.5, 62.5)`, `anchored` |
| Zırhlı kasa | `safe R(950, 450, 100, 100)`, `hp 3`, `armor 3`, `anchored` |

Kazanma: kasa kırılır (`win: safe`), içinden uyanmış kadeh çıkar.

**Zaman çizgisi (nominal):** bomba tick 30'da doğar, `≈ 78`de kehribara girer (hız `≈ 719 px/s`), `≈ 250`de zemine değer ve patlar. Patlama `≈ 587`ye kadar sürer (337 tick). `KUSURSUZ AN` penceresi `≈ 250–334`. Patlama merkezi `≈ P(262.5, 538)`.

**Çözüm:**

1. Bombanın kehribarda inişini izle. **Erken kesme:** patlamamış bomba kesilirse fos.
2. Alev topu açılırken merkezini içine alan parçayı kes: `C[8,18,5,4]`. Patlama parçanın içinde donar.
3. Uçurumun üstünden kasaya taşı.
4. Kasanın üstünde parçala: patlama tam güçle (yarıçap 140, hasar 3) boşalır, zırh yarılır.

Kaçırılırsa 600 tick sonra yeni bomba gelir; ceza yalnızca bekleyiştir.

**Demo:**

| at | Eylem | Sonuç |
|---|---|---|
| 316 | `cut from (205, 455) to (320, 545) dur 12` | `C[8,18,5,4]`, patlama yakalanır (`≈ %23` yaş) |
| 334 | `carry to (1000, 440) dur 50` | Uçurumu geçer |
| 392 | `shatter` | Patlama `≈ P(1000, 478)`; kasa kırılır |

---

### 4.5 Bölüm V — BÜYÜK KİNTSUGİ

**İlk bakış kancası:** sağda kapalı bir cam hücrede kadeh, üstünde buz kapak. Solda güneş gözünün önünde kristal kepenk. Ortada sağ duvara boş yere ateş eden bir nöbetçi, aşağıda gidere akan bir çeşme, raflarda iki mercek. Her parça tanıdık; bulmaca sırayı kurmak.

**Yerleşim:**

| Öğe | Tanım |
|---|---|
| Zemin | `Ivory C[1,24,46,2]` |
| Gider kuyusu | `Clear C[26,24,3,2]` + `drain R(650, 600, 75, 50)` |
| Güneş gözü | `oculus P(12.5, 137.5)`, `dir 0` (satır 5) |
| Kristal kepenk | `lock R(25, 75, 50, 150)` (sütun 1–2, satır 3–8), `hp 2`, `weak` = tüm kutu, `anchored` |
| Nöbetçi | `sentinel P(312.5, 187.5)` (satır 7), `dir 0`, `period 72`, `pulse 20`, `offset 30` |
| Sabit prizma | `MirrorBack C[36,5,1,1]` kilitli; yuvası `Obsidian C[35,3,3,2]`, `Obsidian C[37,5,1,1]` |
| Havuz duvarları | `Obsidian C[32,10,1,14]`, `Obsidian C[40,10,1,14]` |
| Buz kapak | `Ice C[33,12,7,2]` |
| Havuz ve hücre içi (kilitli) | `locks: C[33,10,7,2]`, `C[33,14,7,10]` |
| Kaide | `Ivory C[36,22,1,2]` |
| Mercek A + raf | `Crystal C[5,17,2,3]`, `Ivory C[4,20,4,1]` |
| Mercek B + raf | `Crystal C[14,19,2,3]`, `Ivory C[13,22,4,1]` |
| Çeşme | `spout P(687.5, 362.5)`, `dir 1`, `interval 2`, `speed 300`, kesilebilir |
| Kadeh (su) | merkez `P(912.5, 525)`, `bowl R(850, 525, 125, 25)`, `target 60`, `anchored` |

Kepenk güneş gözüne bitişiktir: araya mercek sığmaz, yani kepengi altın lazerle açma kestirmesi yoktur. Onu yalnızca nöbetçi açar.

**Çözüm (sıra serbest, dört kesim):**

1. **Nöbetçi:** `C[11,6,3,3]` kes, 180° çevir, yerine lehimle. Işın satır 7 boyunca sola gider, kepengi iki atışta kırar. Güneş ışını satır 5'te serbest kalır, prizmada aşağı döner ve buz kapağa iner (tek başına eritmez).
2. **Mercek A:** `C[5,17,2,3]` → `C[18,4,2,3]`.
3. **Mercek B:** `C[14,19,2,3]` → aynı yere, üst üste. Altın lazer prizmadan aşağı döner, kapağın sütun 36'daki iki hücresini eritir.
4. **Çeşme:** `C[26,14,4,4]` kes, `Q` ile çevir, `C[20,2,4,4]` konumuna lehimle. Çeşme `P(512.5, 112.5)`, jet `x = 600`den çıkar, sol havuz duvarının (`y = 250`) üstünden `y ≈ 185–205`te geçer ve `x ≈ 900–940`ta havuza iner. Su delikten kadehe akar.

**Demo:**

| at | Eylem | Sonuç |
|---|---|---|
| 24 | `cut from (280, 155) to (345, 220) dur 16` | Nöbetçi |
| 44, 54 | `rotate 1`, `rotate 1` | 180° |
| 60 | `carry to (312, 187) dur 8` | Hedef `C[11,6,3,3]` |
| 70 | `place` | Atışlar `≈ 132, 204`; kepenk `≈ 204` |
| 84 | `cut from (130, 430) to (170, 495) dur 14` | Mercek A |
| 102 | `carry to (475, 137) dur 30`, sonra `134 place` | `C[18,4,2,3]` |
| 148 | `cut from (355, 480) to (395, 545) dur 14` | Mercek B |
| 166 | `carry to (475, 137) dur 28`, sonra `196 place` | Çift mercek; lazer `≈ 204`, kapak `≈ 264` |
| 212 | `cut from (655, 355) to (745, 445) dur 18` | Çeşme |
| 236 | `rotate −1` | Sağa bakar |
| 244 | `carry to (550, 100) dur 34`, sonra `280 place` | `C[20,2,4,4]`; kadeh `≈ 560` |

---

### 4.6 Bölüm VI — KATEDRAL MUHAFIZI

**İlk bakış kancası:** ekranın sağ üçte birini kaplayan dev vitray figür. Önünde yakut bir kalkan, göğsünde kalkanın ardından sızan bir kalp ışığı, başında altın taç. Asasının gözü şarj oluyor.

**Yerleşim:**

| Öğe | Tanım |
|---|---|
| Zemin | `Ivory C[1,24,32,2]`; Muhafız altı `Obsidian C[33,24,14,2]` |
| Muhafız bölgesi (kilitli) | `locks: C[33,2,14,22]` |
| Kehribar bölge | `Amber C[9,16,7,8]` (`x 225–400`, `y 400–600`) |
| Köşe prizması (hazır pano) | `MirrorBack C[3,21,1,1]`, `MirrorSlash C[5,21,1,1]`; `panes: C[3,20,3,2]`; raf `Ivory C[2,22,5,1]` |
| Mercek yuvaları (faz 2'ye kadar kilitli ve boş) | `locks: C[20,11,2,3]`, `C[26,19,2,3]` |
| Asa | `bossScepter P(862.5, 187.5)`, `dir 2` (satır 7) |
| Kalkan | `bossShield R(825, 225, 50, 325)`, `hp 3`; mühür `weak R(825, 225, 50, 25)` (satır 9); ışını durdurur |
| Kalp | `bossHeart R(925, 362.5, 50, 50)`, `hp 6` |
| Taç | `bossCrown R(925, 75, 150, 75)`, `hp 6`, `armor 6` |
| El | `bossHand P(875, 300)` |
| Güneş gözü | `oculus P(12.5, 387.5)`, `dir 0` (satır 15), başta kapalı |

**Ceza saati:** gül pencere çatlağı `crack` her adımda `1 / 10800` artar (180 saniyede dolar). Faz geçişinde `0.15` geriler. Elde edilmemiş mega patlama `+0.12`. `crack ≥ 1` → pencere kırılır, 90 tick sonra **içinde bulunulan fazın başından** yeniden başlar. Çatlak, alınlıkta ve arka planda ilerleyen çizgilerle görünür.

**Faz 1 — Kalkan.** Asa 120 tick'lik döngüyle çalışır: 40 tick şarj (`bossTelegraph`), 24 tick yakut ışın, satır 7 boyunca sola. Prizma yokken ışın sol çerçevede söner.

- Köşe prizması rafta yatık durur. `C[3,20,3,2]` kes, `E` ile bir kez çevir: pano 2×3 olur, üst sol hücresi `/`, alt sol hücresi `\`.
- Satır 7'ye, üst hücresi ışının yolunda olacak biçimde lehimle (demo: `C[10,7,2,3]`). Işın `/`de aşağı, `\`de sağa döner ve **satır 9 boyunca Muhafız'a geri gider**, kalkanın mührüne çarpar.
- Üç isabet: kalkan paramparça olur (`KALKAN DÜŞTÜ`).

**Faz 2 — Kalp.** 60 tick sersemleme. Kalkanın kırıklarından ikisi boş yuvalara düşüp kristalleşir: yuvalar `Crystal` olur ve kilidi açılır. Güneş gözü açılır; ışın satır 15 boyunca kalbe gider ama tek başına zararsızdır. Asa susar.

- Mercek A `C[20,11,2,3]` ve mercek B `C[26,19,2,3]` kesilir, satır 15'te üst üste lehimlenir (demo: `C[24,14,2,3]`).
- Altın lazer kalbe 180 tick değer; her 30 tick'te bir çatlak (`bossHit`). Altıncıda `KALP ÇATLADI`.

**Faz 3 — Taç.** 60 tick sersemleme. Muhafız her 480 tick'te (ilki 60. tick'te) elinden mega bomba fırlatır: çıkış `P(875, 300)`, hız `(−357, −559) px/s`, bomba yarıçapı 16. Bomba `≈ 84` tick sonra kehribarın üstünden girer, `≈ 172` tick daha yavaşça iner ve `≈ P(293, 584)` noktasında patlar; mega patlama 375 tick sürer.

- Alev topunu kes (demo: `C[9,19,6,5]`), tacın üstüne taşı, parçala. `megaReleased` (yarıçap 190, hasar 6) tacı kırar: `TAÇ KIRILDI`, gül pencere açılır, kazanılır.

**Demo (nominal):**

| at | Eylem | Sonuç |
|---|---|---|
| 30 | `cut from (80, 505) to (145, 545) dur 16` | Köşe prizması |
| 52 | `rotate 1` | 2×3 |
| 60 | `carry to (275, 212) dur 30`, sonra `92 place` | `C[10,7,2,3]`; isabetler `≈ 160, 280, 400` |
| 520 | `cut from (505, 280) to (545, 345) dur 14` | Mercek A |
| 538 | `carry to (625, 387) dur 28`, sonra `568 place` | `C[24,14,2,3]` |
| 582 | `cut from (655, 480) to (695, 545) dur 14` | Mercek B |
| 600 | `carry to (625, 387) dur 28`, sonra `630 place` | Altın lazer; kalp `≈ 815` |
| 1260 | `cut from (230, 480) to (370, 595) dur 14` | Mega patlama yakalanır (patlama `≈ 1191`) |
| 1280 | `carry to (1000, 80) dur 60` | Tacın üstü |
| 1350 | `shatter` | Patlama `≈ P(993, 127)`; taç kırılır |

Faz 3 `at` değerleri hit-stop birikimine en duyarlı olanlardır; pencere 375 tick olduğu için ±60 tick kayma sorun çıkarmaz.

---

### 4.7 Bölüm VII — VENEDİK ATÖLYESİ (Sandbox)

Kazanma koşulu yok (`win: none`), kesim hakkı sınırsız, kilitli hücre yok (çerçeve dışında). Kadehler uyanınca yalnızca çan çalar ve 300 tick sonra yeniden boşalır. `R` her şeyi geri getirir.

| Tezgâh | Öğeler |
|---|---|
| Zemin | `Ivory C[1,24,46,2]` |
| Su | `spout P(112.5, 87.5)` `dir 1`; kuyu `Clear C[3,24,3,2]` + `drain R(75, 600, 75, 50)`; su çarkı `wheel R(200, 462.5, 75, 75)` `target 40`; su kadehi `bowl R(250, 575, 100, 25)` `target 40` |
| Ateş | `Flame C[12,14,2,10]`; lav çukuru `Lava C[16,24,5,1]` |
| Nöbetçi | `sentinel P(612.5, 562.5)` `dir 2` `period 72`; serbest kilit `lock R(450, 500, 25, 100)` `hp 3`, `weak` = tüm kutu |
| Işık | `oculus P(12.5, 262.5)` `dir 0` (satır 10); mercekler `Crystal C[24,4,2,3]`, `Crystal C[28,4,2,3]`; prizma `MirrorSlash C[33,5,1,1]`; buz `Ice C[40,9,2,3]`; ışık kadehi `R(1087.5, 212.5, 75, 100)` |
| Kehribar | `Amber C[34,16,7,8]`; `dispenser P(937.5, 37.5)` `period 480` `first 120` `spawn P(937.5, 62.5)` |

**Demo (vitrin, 600 tick):** çeşmeyi kes ve çevirip alev perdesini söndür; nöbetçiyi 90° çevirip yukarı ateş ettir; iki merceği ışına dizip buzu erit; kehribardaki patlamayı kesip nöbetçinin üstünde parçala. Koordinatları Astra, `§4.1–4.4` kalıplarından türetir.

---

## 5. Oyun Hissi, VFX ve Prosedürel Ses

### 5.1 Eylem tablosu

Hit-stop tick cinsindendir (`1 tick = 16.7 ms`). Travma `0..1` eklenir.

| Eylem (olay) | Hit-stop | Travma | Parçacık ve görsel | Ses reçetesi (`§5.4`) |
|---|---|---|---|---|
| Kesim çizme (sürekli) | — | — | İmleç ardında 0.3 s sönen çizik; saniyede 20 cam tozu | `scratch` |
| Kesim tamam (`cutDone`) | 3 (50 ms) | 0.12 | Çevre boyunca 24 cam tozu + 8 beyaz kıvılcım; parça 14 px "yükselir" (yay) | `cutDone` |
| Geçersiz kesim / lehim | — | — | Sorunlu hücreler 12 tick pas kırmızısı; imleç ±4 px, 3 salınım | `cutInvalid` |
| Dönüş (`rotate`) | — | — | Yay: sertlik 420, sönüm 26 (yaklaşık %8 aşım, 220 ms); ölçek `0.96 → 1.03 → 1`; 6 toz | `rotate` |
| Lehim (`solder`) | 5 (83 ms) | 0.18 | Çevrede 60 altın kıvılcım, 12 duman; 350 ms ışık süpürmesi; pano `1.04 → 1` oturur | `solder` |
| Mercek çakışması (`solder.merged`, `lensFocus`) | 4 (67 ms) | 0.25 | Beyaz-altın halka (0 → 120 px, 300 ms); 40 gökkuşağı kırığı | `lensFocus` |
| Parçalama (`shatter`) | 8 (133 ms) | 0.55 | 36 Voronoi kırığı (en az 30), 80 toz, şok halkası (0 → 180 px, 250 ms) | `shatter` |
| Su saçılması (`splash`) | — | — | Çarpma başına 3–6 damlacık (hıza göre) | `splash` |
| Alev sönmesi (`quench`) | — | 0.03 | Hücre başına 6 buhar bulutu, yukarı 40–80 px/s, 0.8 s | `quench` |
| Buz erimesi (`iceMelt`) | — | 0.05 | 10 buz kıymığı + 6 damla | `iceMelt` |
| Nöbetçi şarj / atış | — | 0 / 0.06 | Göz parlaması (20 tick); ışın 2 tick'te açılır; namluda 8 kıvılcım | `sentinelCharge`, `sentinelFire` |
| Işın isabeti (`beamHit`) | — | 0.04 | Tick başına 2 kıvılcım, isabet noktasında 12 px hale | `beamHit` |
| Kilit kırılması (`lockBreak`) | 6 (100 ms) | 0.40 | 24 kristal kırığı, 30 toz, beyaz flaş `%25`, 2 kare | `lockBreak` |
| Zırh sekmesi (`armorClink`) | — | 0.05 | 6 kıvılcım | `armorClink` |
| Kehribara giriş (`amberEnter`) | — | — | Giriş noktasında yavaş genişleyen halka; bombanın ardında bal izi | `amberEnter` |
| Patlama başlar (`explosionStart`) | 4 (67 ms) | 0.45 | Çekirdek `#FFD9A0`, kabuk `#FF8A3C → #B3202E`; 60 kor | `explosionStart` |
| Patlama yakalanır (`explosionCapture`) | 6 (100 ms) | 0.20 | Alev parçaya kırpılır; kenarda 20 kıvılcım; `KUSURSUZ AN` ise altın çerçeve nabzı | `explosionCapture` |
| Patlama boşalır (`explosionRelease`) | 11 (183 ms) | 0.90 | 120 kor, 40 duman, `#FFF1C2` flaş `%60`, 2 kare; 6 px renk ayrışması 300 ms'de söner | `explosionRelease` |
| Fos (`dud`) | — | — | 8 gri duman | `dud` |
| Kasa kırılır (`safeBreak`) | 10 (167 ms) | 0.80 | 40 kurşun parçası, 60 toz; kadeh içinden yükselir | `safeBreak` |
| Kadeh uyanır (`chaliceAwake`, `win`) | 6 (100 ms) | 0.15 | Kadehten yukarı 80 altın zerre; tüm dikişler sırayla parlar (dikiş başına 4 tick) | `win` |
| Muhafız isabeti (`bossHit`) | 6 (100 ms) | 0.50 | İsabet noktasında çatlak ağı büyür; 30 kırık | `bossHit` |
| Faz geçişi (`bossPhase`) | 14 (233 ms) | 0.90 | Tam ekran `%35` flaş; Muhafız 60 tick titrer | `bossPhase` |
| Muhafız kırılır (`bossDeath`) | 20 (333 ms) | 1.00 | 300 Voronoi kırığı, tüm figür altın çatlaklarla sarılır (40 tick), sonra dağılır | `bossDeath` |
| Geri al (`undo`) | — | — | 10 tick'lik geri sarma silmesi (sepya `%30`) | `undo` |

### 5.2 Kamera sarsıntısı ve yaylar

- **Travma modeli:** `travma = min(1, travma + eklenen)`; saniyede `1.6` söner. Ofset `= 10 px × travma² × gürültü(tick × 0.9)`, dönme `= 0.6° × travma² × gürültü`. Gürültü, `tick` tabanlı değer gürültüsüdür (deterministik). Yalnızca `final` fazında.
- **Tutulan parçanın takibi (yalnız görsel):** yay sertlik 600, sönüm 40; hıza göre en çok `6°` eğilme. Simülasyondaki `pos` her zaman tam imleçtir.
- **Dönüş yayı:** sertlik 420, sönüm 26, kütle 1.
- **Oturma:** lehimde ölçek `1.04 → 1.0`, sertlik 700, sönüm 30.
- **Kehribar hissi:** kehribar içindeki nesnelerin çevresinde `%6` genlikli yavaş kırılma dalgası; kehribarda aktif patlama varken tüm ekrana `%8` sıcak ton.
- **Hit-stop görseli:** donan karelerde sarsıntı sürer, parçacıklar donar; olayın merkezinde 2 px beyaz kontur.

### 5.3 Voronoi parçalama (Carbon)

- Olay `shatter { rect, rot, mainMat, shardCount }` ve `seed` ile gelir; simülasyon kırıkları **tutmaz**.
- Çekirdek sayısı `clamp(30 + alan_px² / 1000, 30, 48)`; titretilmiş ızgara + merkeze yakın yoğunlaşma (darbe noktası imleç).
- Her kırık, parçanın o anki görüntüsünden dokulanır: içindeki su, alev, kehribar kırıkla birlikte uçar.
- Hız merkezden dışa `220–520 px/s`, açısal hız `±9 rad/s`, yerçekimi 900, ömür 1.6 s, son 0.4 s'de söner. Kırıklar dünyayla çarpışmaz.
- Kırık kenarında 2 px parlak hat (cam kalınlığı). Hit-stop boyunca kırıklar yerinde durur, yalnızca çatlak ağı görünür; sonra dağılır.

### 5.4 Prosedürel ses (Tone.js)

Hazır ses dosyası yoktur; her şey sentezlenir. Örnekleme `48 kHz`.

**Yollar:** `sfx` → `amberFilter` → `master`; `loops` → `master`; `music` → `duck` → `master`. Ana çıkışta sınırlayıcı (`−1 dBTP`), hedef `−16 LUFS` (video miksi blueprint `§5.4`te `−14 LUFS`e çıkarır). Katedral yankısı: `Tone.Reverb`, sönüm 3.5 s, ön gecikme 20 ms, `sfx` için `%22`, `music` için `%35` ıslak. Yankı darbe yanıtı tohumlu gürültüyle bir kez üretilir (çevrimdışı render ile canlı aynı olsun diye).

**Akort:** Re Dorian (`D E F G A B C`). Perdeli her ses bu diziye oturur.

| Ses | Reçete |
|---|---|
| `scratch` (elmas çizik) | Beyaz gürültü → bant geçiren `5.5 kHz`, Q 6; merkez frekans imleç hızıyla `4–7 kHz` arası kayar; `%15` halka modülasyonu 180 Hz (cam cızırtısı). Kazanç imleç hızıyla orantılı, 30 ms açılış, 60 ms kapanış |
| `cutDone` (kristal kopma) | FM çan: taşıyıcı `1760 Hz`, oran `3.5`, indeks `10 → 0` (80 ms), sönüm 350 ms; üstüne 12 ms beyaz gürültü tıkı (yüksek geçiren 6 kHz); altında `110 Hz` sinüs, 60 ms |
| `cutInvalid` | İki kısa kare dalga, `220 Hz` ve `208 Hz`, 40 ms arayla, alçak geçiren 1.2 kHz |
| `rotate` | Gürültü süpürmesi: bant geçiren `400 → 1600 Hz`, 140 ms; yay oturunca üçgen dalga "tın". Art arda dönüşlerde perde `D5 → E5 → G5 → A5` çıkar (800 ms sessizlikte sıfırlanır) |
| `solder` (altın lehim cızırtısı) | Pembe gürültü → bant geçiren `2.5 kHz`, Q 2; `30 Hz` genlik titremesi, 400 ms'de söner; üstüne sıcak beşli: `D4 + A4` (sinüs + üçgen, 900 ms). Bölümdeki her yeni dikişte beşli bir basamak yükselir (`D, E, G, A, C`) |
| `lensFocus` (altın prizma) | Yükselen parıltı: `D4, A4, D5, E5, A5` sinüsleri 40 ms arayla girer, 1.2 s tutar; `8 kHz` üstü gürültü parıltısı; sonda `gold` döngüsüne bağlanır |
| `shatter` (Voronoi şangırtı) | (1) 25 ms gürültü patlaması, bant `3–9 kHz`. (2) 14 kısa sinüs çınlaması, frekans `2–8 kHz` arası tohumlu rastgele, her biri 60–180 ms, başlangıçları 0–900 ms arasına üstel dağılır (kırık yağmuru). (3) `55 Hz` sinüs vuruşu, 120 ms. Pan, kırıkların yayılımını izler |
| `splash` | Gürültü → alçak geçiren 1.8 kHz, 50 ms; kazanç hıza bağlı; saniyede en çok 12 |
| `quench` | Yüksek geçiren 3 kHz gürültü, 250 ms, hızlı açılış; 4 olayda bir tetiklenir |
| `iceMelt` | 5 kısa çıtırtı (2 ms tık, rastgele 3–6 kHz) + `1200 → 600 Hz` sinüs damlası |
| `sentinelCharge` / `sentinelFire` | Şarj: testere dişi `110 → 220 Hz`, 330 ms, alçak geçiren açılır. Atış: `A2` kare + `A4` FM, 20 tick tutar, sert kesilir; `%10` bozulma |
| `beamHit` | 3 kHz bant gürültü, 20 ms; saniyede en çok 15 |
| `lockHit` / `lockBreak` | İsabet: `A5` FM çan, kısa. Kırılma: `shatter` reçetesinin 8 çınlamalı, bir oktav tiz hâli + `D3` org notası 600 ms |
| `armorClink` | `2.2 kHz` ve `3.1 kHz` iki sinüs, 90 ms, metalik (uyumsuz) |
| `bombSpawn` | `60 Hz` kısa vuruş + tahta tık |
| `amberEnter` (kehribar alt-bas yavaşlama) | Master `sfx` yolunda alçak geçiren `18 kHz → 600 Hz`, 250 ms; kehribar içinde doğan (`slow`) tüm sesler `−7` yarım ton ve `×3` uzun çalar; `48 Hz` sinüs dron, `0.5 Hz` titreme; girişte "bant yavaşlaması": `300 → 70 Hz` sinüs, 600 ms |
| `explosionStart` | Normal: `90 → 35 Hz` sinüs düşüşü 500 ms + bozuk gürültü (alçak geçiren 900 Hz). `slow` ise aynı ses `×12` uzatılmış ve 2 oktav pes: uzun, gürleyen bir çiçeklenme |
| `explosionCapture` | Tüm `amber` dronu 60 ms'de susar; ters çevrilmiş çan (`D5`, 200 ms kabarma) ve cam "tık". Sessizlik bilerek 150 ms sürer |
| `explosionRelease` | 30 ms tam sessizlik, sonra: `120 → 30 Hz` sinüs 700 ms, bozuk gürültü patlaması, 200 ms gecikmeli `shatter` yağmuru. Müzik 1 s `−9 dB` |
| `dud` | Alçak geçiren 400 Hz gürültü, 120 ms, perdesi düşen "pof" |
| `safeBreak` | `explosionRelease` kuyruğu + 6 metal çınlaması + kadeh için yükselen `D5 → A5` |
| `bossTelegraph` / `bossFire` / `bossHit` | Org pedalı `D2` kabarır (40 tick) → `sentinelFire`in bir oktav pesi ve iki kat genişi → `D3 + Ab3` (tritone) org darbesi + cam çatlaması |
| `bossPhase` | 200 ms sessizlik, sonra tam org kümesi `D2 A2 D3 F3` ve çan; müzik bir üst katmana geçer |
| `bossDeath` | 1.5 s boyunca 60 çınlamalı dev `shatter`; altında Re minörden Re majöre çözülen org |
| `win` (zafer org ve çan akoru) | Boru org (toplamalı sentez; kısmiler 1, 2, 3, 4, 6, 8; 16', 8', 4' kayıtları): `D3 A3 D4 F#4 A4 E5`, 80 ms açılış, 3.2 s. Üstüne boru çan (FM oran 3.5, indeks `8 → 0`): `D5, A5, D6, F#6` arpej, 110 ms arayla. Re majörün tek duyulduğu an budur |
| `undo` | Son 300 ms'lik `sfx` hissini taklit eden ters süpürme: `1600 → 400 Hz` gürültü |

**Döngüler** (`loops` olayı, 6 tick'te bir; kazançlar 100 ms'de yumuşatılır):

| Alan | Kaynak (simülasyon) | Ses |
|---|---|---|
| `water` | hareketli parçacık sayısı `/ 300` | Pembe gürültü, bant `600 Hz – 3 kHz`, hafif rastgele filtre gezintisi |
| `flame` | ekrandaki `Flame` + `Lava` hücre sayısı `/ 60` | Kahverengi gürültü + seyrek çıtırtı |
| `beam` | aktif `sun` / `focus` ışın uzunluğu `/ 1200` | `D4` sinüs + `A4`, çok kısık |
| `gold` | aktif `gold` ışın var mı | `D3` testere, alçak geçiren 2 kHz, `6 Hz` titreme + tiz parıltı |
| `amber` | kehribardaki hareketli nesne sayısı `/ 4` | `48 Hz` dron (yukarıda) |
| `scratch` | kesim sürüklemesi hızı | Çizik (yukarıda) |

**Müzik:** 60 BPM, Re Dorian, cam armonika pedleri (sinüs + hafif titreme, 2 s açılış). Üç katman: (1) tek pedal, her zaman; (2) yavaş arpej, ilk lehimden sonra; (3) org basları, yalnızca Bölüm 6. Nota seçimi bölüm tohumuyla, `tick`e bağlıdır. SFX tepe yaptığında müzik `−6 dB` iner (150 ms).

**Çevrimdışı render:** `renderOffline(events, frames)` aynı sentez grafiğini `Tone.Offline` içinde kurar ve olayları `frame / 60` saniyesine yerleştirir. Canlı ve çevrimdışı sonuç duyulur biçimde aynı olmalıdır; rastgelelik yalnızca olay `seed`inden gelir.

---

## 6. YouTube Videosu: Anlatı ve Kurgu Planı

### 6.1 İlkeler

- **Süre 2:30** (150 s), 1080p60, Türkçe seslendirme. Blueprint'in 8 segmentlik iskeleti, segment kimlikleri (`seg_01…seg_08`), FFmpeg ve edge-tts ayarları korunur; **metinler ve rol dağılımı aşağıdakiyle değişir**.
- **İlk üç saniye Bölüm I'dir**, logo ve selamlama yoktur: şelale kesilir, döner, ateşi söndürür.
- Anlatı sırası gerçek üretim sırasıdır: belge → gri kutu motor → mekanikler → shader → ses → final. Her model, kendi işinin ekranda göründüğü anda anılır; ayrı bir "ekip tanıtımı" bölümü yoktur.
- **Kanıt kuralı:** söylenen her şeyin kanıtı aynı anda ekrandadır. Önce/sonra karşılaştırmaları aynı demo betiğinden, aynı kameradan gelir (`§3.4`).
- **Dürüstlük kuralları:**
  1. Köşeli parantezli alanlar gerçek veriyle doldurulur ya da cümle çıkarılır: `[GERÇEK HATA]`, `[COMMIT SAYISI]`.
  2. "Önce" klipleri mümkünse gerçek `m1`/`m2`/`m3` etiketlerinden çekilir. Final derlemenin `setVisualPhase` moduyla üretilen her karşılaştırmada köşede küçük etiket durur: `AYNI TEKRAR · GÖRSEL KATMAN: GRİ KUTU`.
  3. Hızlandırılmış her görüntüde `×2` rozeti olur. Demo betiğiyle oynanan sahnelerde bir kez `OTOMATİK TEKRAR` rozeti gösterilir.
  4. Üstünlük sıfatı ("kusursuz", "inanılmaz") seslendirmede kullanılmaz.
  5. Roller `git log` satırlarıyla (`Model:`) eşleşmek zorundadır; eşleşmiyorsa metin düzeltilir, kayıt değil.

### 6.2 Zaman çizelgesi

Seslendirme hızı yaklaşık 135–145 kelime/dakika. Toplam yaklaşık 270 kelime + bilinçli sessizlikler.

---

#### SEGMENT 1 — KANCA
- **Zaman:** `0:00 – 0:07` (**7 saniye**)
- **Görüntü:**
  - `0:00–0:04.5`: `L1_final.mp4`, kare 0'dan itibaren gerçek hızda. `0:00.7`de kesim, `0:01.3`te dönüş, `0:02.1`de lehim ve jet, `0:03.3`te alevde delik, `0:04`te kadehe ilk damlalar.
  - `0:04.5–0:07`: sert kesme, cam çatlama sesi → `L1_greybox.mp4`, **aynı kare** (270). Geometri kıpırdamaz, yalnızca dünya grileşir.
- **Ekran metni:** `0:00.7` **KES.** · `0:01.3` **ÇEVİR.** · `0:02.1` **LEHİMLE.** (Cinzel, altın, her biri 0.6 s) · `0:04.8–0:06.8` sol üst rozet: `İLK HÂLİ: GRİ KUTU`
- **Seslendirme (Narration — 13 kelime):**
  > *"Bu şelaleyi kestim. Çevirdim. Ateşi onunla söndürdüm. Ve bu oyunun ilk hâli… buydu."*
- **Ses notu:** ilk 4.5 saniyede müzik yok; yalnızca oyunun kendi sesi (çizik, kopma, lehim, su, buhar). `0:04.5`te tam sessizlik.

---

#### SEGMENT 2 — OYUN VE EKİP
- **Zaman:** `0:07 – 0:21` (**14 saniye**)
- **Görüntü:**
  - `0:07–0:11`: `L1_final.mp4` devamı (kare 270'ten): kadeh dolar, zafer akoru, dikişler parlar.
  - `0:11–0:15`: üç hızlı kesit (1.3 s): `L2_final` nöbetçi çevrilirken, `L3_final` altın lazer doğarken, `L4_final` patlama yakalanırken.
  - `0:15–0:21`: arkada `L5_final` akarken solda sırayla yanan üç kart.
- **Ekran metni:** `0:07.5–0:10.5` **VITREUM** / alt satır *Kes · Çevir · Lehimle* · kartlar: `CLAUDE FABLE 5.2 — Tasarım ve Sözleşme` · `GPT-6.3 ASTRA — Motor ve Video Hattı` · `GEMINI 4 CARBON — Shader, VFX ve Ses`
- **Seslendirme (Narration — 32 kelime):**
  > *"Bu, VITREUM. Vitraydan yapılmış bir dünyada tek kural var: gördüğün her şeyi kesip alabilirsin; içindeki suyla, ateşle, düşmanla birlikte. Oyunu üç yapay zekâ yaptı: biri tasarladı, biri motoru kurdu, biri boyayıp seslendirdi."*
- **Ses notu:** cam armonika pedi girer, anlatım altında `−14 dB`.

---

#### SEGMENT 3 — AŞAMA 1: BELGE VE GRİ KUTU
- **Zaman:** `0:21 – 0:41` (**20 saniye**)
- **Görüntü:**
  - `0:21–0:27`: `DESIGN_SPEC.md` ekran kaydı: `§2.4` beş yasa başlığı, sonra `§4.1` tablosuna kaydırma; `C[20,9,4,4]` satırı altınla çerçevelenir.
  - `0:27–0:33`: `§3.1` tip sözleşmesinden 2 saniyelik geçiş (okutulmaz, yalnızca gösterilir), ardından `L1_greybox.mp4`.
  - `0:33–0:41`: `L1_greybox.mp4`: kesim, dönüş, lehim. Lehim anında ekranda `C[20,9,4,4]` kutusu çizilir ve belgedeki satırla yan yana durur.
- **Ekran metni:** `0:21.2–0:24.5` **AŞAMA 01 — BELGE VE GRİ KUTU** · `0:27.5–0:31` `5 YASA · 7 BÖLÜM · 1 TİP SÖZLEŞMESİ` · `0:35–0:40` `BELGEDEKİ KOORDİNAT = OYUNDAKİ KOORDİNAT`
- **Seslendirme (Narration — 43 kelime):**
  > *"Önce kod yoktu; bir belge vardı. Claude Fable 5.2 beş etkileşim yasasını, yedi bölümün koordinatlarını ve herkesin uyacağı tip sözleşmesini yazdı. GPT-6.3 Astra o belgeyi gri kutularla çalışan bir dünyaya çevirdi. Belgede 'şelaleyi kes, çevir, yirminci sütuna yapıştır' yazıyordu; motor aynen onu yaptı."*
- **Ses notu:** minimal, mekanik ritim; `0:40`ta kısa yükseliş.

---

#### SEGMENT 4 — AŞAMA 2: BEŞ YASA VE DETERMİNİZM
- **Zaman:** `0:41 – 1:07` (**26 saniye**)
- **Görüntü (hepsi `mechanics` fazı, düz renk):**
  - `0:41–0:47`: `L2_mechanics`: nöbetçi kesilir, 180° döner, kapıyı vurur.
  - `0:47–0:54`: `L3_mechanics`: ikinci mercek birincinin üstüne oturur, ışın kalınlaşır, buz erir.
  - `0:54–1:01`: `L4_mechanics`: bomba kehribarda yavaşlar, patlama açılırken kesilir, kasanın üstünde parçalanır.
  - `1:01–1:07`: ekran ikiye bölünür: aynı demo iki ayrı koşuda yan yana; altta iki özet (hash) satırı belirir ve aynı oldukları altınla işaretlenir.
- **Ekran metni:** `0:41.2–0:44` **AŞAMA 02 — BEŞ YASA** · `0:42–0:46.5` `NÖBETÇİ: 180°` · `0:48–0:53.5` `ÇİFT MERCEK → ALTIN LAZER` · `0:55–1:00.5` (kehribar çerçeve) `KEHRİBAR: ZAMAN ×0.08` · `1:01.5–1:06.5` `60 Hz SABİT ADIM · AYNI KOMUT = AYNI KARE`
- **Seslendirme (Narration — 55 kelime):**
  > *"Sonra yasalar tek tek canlandı. Nöbetçiyi kesip ters çevir; kendi kilidini vursun. İki merceği güneşin önünde üst üste koy; ışık altın bir lazere dönüşsün. Ve kehribar: içinde zaman on iki kat yavaş akıyor. Bomba patlarken patlamanın kendisini kesip cebine koyabiliyorsun. Hepsi saniyede altmış sabit adımla çalışıyor; aynı komutlar her seferinde kare kare aynı sonucu veriyor."*
- **Ses notu:** her yasa değişiminde kısa geçiş sesi; `0:55`te alçak geçiren filtre iner, `1:00`da açılır.

---

#### SEGMENT 5 — AŞAMA 3: CAM [KAYAN PERDE]
- **Zaman:** `1:07 – 1:31` (**24 saniye**)
- **Görüntü:**
  - `1:07–1:09.5`: `L3_mechanics.mp4` tam ekran.
  - `1:09.5–1:17.5`: **kayan perde** (blueprint `§5.5` komutu): `L3_mechanics` ← altın çizgi → `L3_shaders`. Çizgi ortada 2 saniye bekler. Seslendirme burada 2.5 saniye susar.
  - `1:17.5–1:22`: `L3_shaders` yakın plan (1.6× kırpma): cam kalınlık kenarı ve arkadan vuran ışık.
  - `1:22–1:26.5`: `L5_shaders`: dört altın dikiş art arda doğar.
  - `1:26.5–1:31`: `L4_shaders`: Voronoi parçalama, `%50` hızda (`×0.5` rozeti).
- **Ekran metni:** `1:07.2–1:09.5` **AŞAMA 03 — CAM** · perde boyunca sol üst `ÖNCE · DÜZ RENK`, sağ üst `SONRA · GLSL VİTRAY` · `1:18–1:21.5` `ARKADAN VURAN GÜNEŞ + CAM KALINLIĞI` · `1:22.5–1:26` `KİNTSUGİ ALTIN DİKİŞ` · `1:27–1:30.5` `VORONOİ: 36 KIRIK`
- **Seslendirme (Narration — 42 kelime):**
  > *"Motor hazırdı ama dünya hâlâ griydi. Burada Gemini 4 Carbon devreye girdi. Aynı sahne, aynı tekrar, aynı kamera; değişen tek şey ışığın matematiği. [2.5 sn görsel wipe nefesi] Arkadan vuran katedral güneşi, camın kalınlığı, kesiğin üstünde kalan altın Kintsugi dikişi ve otuz altı parçaya bölünen Voronoi kırılması."*
- **Ses notu:** altın çizgi geçerken çan kabarması; müzik daha sıcak katmana geçer.

---

#### SEGMENT 6 — AŞAMA 4: SES VE HİS
- **Zaman:** `1:31 – 1:51` (**20 saniye**)
- **Görüntü:**
  - `1:31–1:34`: `L4_shaders.mp4`: patlama yakalanıp kasaya taşınır.
  - `1:34–1:37.5`: aynı sekansın parçalama anı, `shaders` fazı, **tamamen sessiz**.
  - `1:37.5–1:42.5`: **aynı kareler**, `L4_final.mp4`: sarsıntı, parçacık, flaş ve ses açık. Seslendirme susar.
  - `1:42.5–1:51`: üç kısa vurgu (yaklaşık 2.8 s): `L1_final` lehim cızırtısı (yakın plan) → `L4_final` kehribara giriş (alt-bas yavaşlaması) → `L3_final` zafer akoru.
- **Ekran metni:** `1:31.2–1:33.8` **AŞAMA 04 — SES VE HİS** · `1:34.2–1:37.3` `SES VE SARSINTI KAPALI` · `1:37.7–1:42.3` `TONE.JS · SIFIR SES DOSYASI` · `1:43–1:50.5` sırayla `ALTIN LEHİM` · `KEHRİBAR ALT-BAS` · `ORG + ÇAN`
- **Seslendirme (Narration — 27 kelime):**
  > *"Bir şey daha eksikti. Aynı hamleyi önce sessiz izleyin. [3.5 sn sessiz klip] Şimdi sesle. [5 sn saf oyun SFX şovu] Tek bir ses dosyası yok; elmasın çiziği de, şangırtı da, org da o anda kodla sentezleniyor."*
- **Ses notu:** `1:34–1:37.5` müzik ve SFX sıfır; `1:37.5–1:42.5` müzik kapalı, oyun sesi tam (`−6 dBFS` tepe); sonra müzik geri gelir.

---

#### SEGMENT 7 — FİNAL: KATEDRAL MUHAFIZI
- **Zaman:** `1:51 – 2:17` (**26 saniye**)
- **Görüntü (`L6_final.mp4`, gerekirse `×2`, rozetli):**
  - `1:51–1:55`: açılış: Muhafız, asa şarj oluyor.
  - `1:55–2:01`: Faz 1: köşe prizması döner ve yerine oturur; yakut ışın geri döner; kalkan kırılır.
  - `2:01–2:06`: Faz 2: iki mercek üst üste; altın lazer kalbe; `KALP ÇATLADI`.
  - `2:06–2:13`: Faz 3: mega bomba kehribarda; patlama kesilir; taca taşınır; parçalanır.
  - `2:13–2:17`: **anlatımsız 4 saniye:** taç kırılır, Muhafız altın çatlaklarla sarılıp dağılır, gül pencere açılır.
- **Ekran metni:** `1:51.5–1:54.5` **BÖLÜM VI — KATEDRAL MUHAFIZI** · `1:56–2:00` `1 · KENDİ IŞINI` · `2:01.5–2:05.5` `2 · ÇİFT MERCEK` · `2:06.5–2:12` `3 · DONMUŞ PATLAMA`
- **Seslendirme (Narration — 30 kelime):**
  > *"Ve hepsinin sınavı: Katedral Muhafızı. Önce kendi yakut ışınını prizmayla kalkanına geri gönder. Sonra iki mercekle kalbini çatlat. Sana fırlattığı dev bombayı kehribarda yakala, patlamayı kes… ve tacının üstünde kır. [4 sn saf boss patlama + org finali]"*
- **Ses notu:** müzik `1:51–2:12` arası yükselir; `2:12.7`de 0.3 s sessizlik, sonra `explosionRelease` + `bossDeath` + Re majör org.

---

#### SEGMENT 8 — KAPANIŞ
- **Zaman:** `2:17 – 2:30` (**13 saniye**)
- **Görüntü:**
  - `2:17–2:21`: `[GERÇEK HATA]` klibi: geliştirme sırasında yaşanan gerçek bir hatanın kaydı (ör. bir ara derlemede yanlış davranan su ya da ışın). Yoksa bu dört saniye `L7_final` ile doldurulur ve cümle çıkarılır.
  - `2:21–2:26`: `L7_final.mp4` (Atölye): serbest oyun vitrini.
  - `2:26–2:30`: Bölüm I'in bitmiş penceresi, tüm altın dikişleriyle; üstünde final kartı.
- **Ekran metni:** `2:17.3–2:20.7` `GERÇEK HATA · [ETİKET / TARİH]` · `2:21.5–2:25.5` `ATÖLYE MODU` · final kartı: **VITREUM** / *Claude Fable 5.2 · GPT-6.3 Astra · Gemini 4 Carbon* / `Sen neyi kesip nereye lehimlerdin?`
- **Seslendirme (Narration — 28 kelime, hata cümlesi dahil):**
  > *"Kusursuz değildi: [GERÇEK HATA — tek cümle]. Ama bir belge, bir motor ve bir avuç shader'la gri kutudan buraya geldi. Atölye modunda sen neyi kesip nereye lehimlerdin? Yorumlara yaz."*
- **Ses notu:** son cümleden sonra org çözülmesi 2 saniyede söner.

---

#### Özet

| # | Segment | Zaman | Süre | Kaynak klipler | Kelime |
|:-:|---|:-:|:-:|---|:-:|
| 1 | Kanca | 0:00 – 0:07 | 7 s | `L1_final`, `L1_greybox` | 13 |
| 2 | Oyun ve ekip | 0:07 – 0:21 | 14 s | `L1`–`L5_final` | 32 |
| 3 | Aşama 1: belge ve gri kutu | 0:21 – 0:41 | 20 s | belge kaydı, `L1_greybox` | 43 |
| 4 | Aşama 2: beş yasa | 0:41 – 1:07 | 26 s | `L2`–`L4_mechanics`, çift koşu | 55 |
| 5 | Aşama 3: cam | 1:07 – 1:31 | 24 s | `L3_mechanics` ↔ `L3_shaders`, `L4`/`L5_shaders` | 42 |
| 6 | Aşama 4: ses ve his | 1:31 – 1:51 | 20 s | `L4_shaders` ↔ `L4_final`, `L1`/`L3_final` | 27 |
| 7 | Final | 1:51 – 2:17 | 26 s | `L6_final` | 30 |
| 8 | Kapanış | 2:17 – 2:30 | 13 s | hata klibi, `L7_final`, `L1_final` | 28 |
| ∑ | | 0:00 – 2:30 | 150 s | | ≈ 270 |

### 6.3 Çekim listesi (Astra)

| Klip | Komut | Kare |
|---|---|---|
| `L1_{greybox,mechanics,shaders,final}` | `--level 1 --phase P --frames 480` | 480 |
| `L2_{mechanics,final}` | `--level 2 --frames 480` | 480 |
| `L3_{mechanics,shaders,final}` | `--level 3 --frames 480` | 480 |
| `L4_{mechanics,shaders,final}` | `--level 4 --frames 480` | 480 |
| `L5_{shaders,final}` | `--level 5 --frames 720` | 720 |
| `L6_final` | `--level 6 --phase final --frames 1620` | 1620 |
| `L7_final` | `--level 7 --phase final --frames 600` | 600 |
| Çift koşu (Segment 4) | `L2_mechanics` iki kez; iki `getStateHash()` çıktısı metin olarak kaydedilir | 480 × 2 |
| Belge kaydı (Segment 3) | `DESIGN_SPEC.md` önizlemesinin 1080p ekran kaydı | ≈ 360 |

Blueprint'in beklediği dosyalar bu kliplerden birleştirilir: `M1_greybox = L1_greybox`; `M2_mechanics = L2 + L3 + L4 mechanics`; `M3_shaders_vfx = L3 + L5 + L4 shaders`; `M4_audio_feel = L4_shaders + L4_final + L1_final`; `M5_final_boss_showcase = L6_final + L7_final`.

Kayan perde ve sessiz/sesli karşılaştırmada iki klip **aynı kare numarasından** başlatılır; kırpma ve yeniden zamanlama yapılmaz.

### 6.4 Yayın öncesi doğrulama

- [ ] İlk 3 saniye sessiz izlendiğinde "bir şey kesildi, döndü, ateşi söndürdü" anlaşılıyor.
- [ ] Segment 3'teki koordinat, belgedeki ve oyundaki değerle aynı.
- [ ] Segment 4'teki iki hash gerçekten aynı koşulardan alındı ve ekranda okunuyor.
- [ ] Kayan perdede geometri piksel piksel örtüşüyor; köşe etiketi doğru fazı söylüyor.
- [ ] Sessiz bölüm gerçekten sıfır; sesli bölümde müzik kapalı.
- [ ] `[...]` alanlarının hepsi dolduruldu ya da cümlesiyle birlikte çıkarıldı.
- [ ] Üç modelin rolü `git log` içindeki `Model:` satırlarıyla uyuşuyor.
- [ ] Hızlandırılmış ve otomatik oynatılan sahnelerde rozet var.
- [ ] Türkçe karakterler (`ğ ş ı İ ö ü ç`) başlıklarda ve altyazıda doğru.
- [ ] Ses `−14 ± 0.5 LUFS`, gerçek tepe `≤ −1 dBTP`.

---

## Ek A — Kapsam dışı (v1)

Serbest poligon kesim · oyuncu avatarı · bölüm düzenleyici · kayıt/ilerleme dosyası (yalnızca `localStorage`da yıldızlar) · dokunmatik girdi · çok oyunculu · Atölye'de öğe üretme paleti. Bunlar istenirse önce bu belgeye eklenir.

## Ek B — Hızlı sözlük

| Türkçe (oyun içi) | Kod |
|---|---|
| Elmas kesici | `cutBegin` / `cutEnd` |
| Pano, parça | `ShardState` |
| Altın dikiş | `SeamState` |
| Aslan ağzı çeşme | `spout` |
| Alev perdesi | `Mat.Flame` |
| Nöbetçi | `sentinel` |
| Kristal kilit, kepenk | `lock` |
| Güneş gözü | `oculus` |
| Mercek, çift mercek | `Mat.Crystal`, `Mat.CrystalDouble` |
| Prizma | `Mat.MirrorSlash`, `Mat.MirrorBack` |
| Kehribar | `Mat.Amber` |
| Kurşun kafes (kilitli) | `CellFlag.Locked` |
| Altın Kadeh | `chalice` |
| Katedral Muhafızı | `boss*`, `BossState` |
