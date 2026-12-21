import type { LanguagePreference } from "../preferences";

// Keep safety choices available even in the smaller public-entry locales.
const copy = {
  en: ["Content warnings", "Choose how posts with a content warning appear. These settings never allow adult content.", "Warned posts", "Cover until opened", "Always hide", "Show fewer", "Standard mix", "Content hidden"],
  pl: ["Ostrzeżenia o treści", "Wybierz sposób wyświetlania wpisów z ostrzeżeniem. Te ustawienia nigdy nie odblokowują treści dla dorosłych.", "Wpisy z ostrzeżeniem", "Zasłoń do otwarcia", "Zawsze ukrywaj", "Pokazuj mniej", "Standardowo", "Treść ukryta"],
  de: ["Inhaltswarnungen", "Wähle, wie Beiträge mit Inhaltswarnung angezeigt werden. Inhalte für Erwachsene bleiben gesperrt.", "Beiträge mit Warnung", "Bis zum Öffnen verdecken", "Immer ausblenden", "Weniger anzeigen", "Standardauswahl", "Inhalt ausgeblendet"],
  es: ["Advertencias de contenido", "Elige cómo se muestran las publicaciones con advertencias. El contenido para adultos sigue bloqueado.", "Publicaciones con advertencia", "Cubrir hasta abrir", "Ocultar siempre", "Mostrar menos", "Selección habitual", "Contenido oculto"],
  fr: ["Avertissements de contenu", "Choisissez comment afficher les publications avec avertissement. Le contenu pour adultes reste bloqué.", "Publications avec avertissement", "Masquer jusqu’à l’ouverture", "Toujours masquer", "En voir moins", "Sélection habituelle", "Contenu masqué"],
  uk: ["Попередження про вміст", "Виберіть, як показувати дописи з попередженням. Вміст для дорослих залишається заблокованим.", "Дописи з попередженням", "Приховувати до відкриття", "Завжди приховувати", "Показувати менше", "Стандартна добірка", "Вміст приховано"],
  cs: ["Upozornění na obsah", "Zvolte, jak zobrazit příspěvky s upozorněním. Obsah pro dospělé zůstane blokovaný.", "Příspěvky s upozorněním", "Zakrýt do otevření", "Vždy skrýt", "Zobrazovat méně", "Běžný výběr", "Obsah je skrytý"],
  da: ["Indholdsadvarsler", "Vælg, hvordan opslag med en advarsel vises. Voksenindhold er stadig blokeret.", "Opslag med advarsel", "Skjul, indtil de åbnes", "Skjul altid", "Vis færre", "Standardudvalg", "Indhold skjult"],
  el: ["Προειδοποιήσεις περιεχομένου", "Επιλέξτε πώς θα εμφανίζονται οι αναρτήσεις με προειδοποίηση. Το περιεχόμενο για ενηλίκους παραμένει αποκλεισμένο.", "Αναρτήσεις με προειδοποίηση", "Κάλυψη μέχρι το άνοιγμα", "Πάντα απόκρυψη", "Εμφάνιση λιγότερων", "Συνήθης επιλογή", "Κρυφό περιεχόμενο"],
  fi: ["Sisältövaroitukset", "Valitse, miten varoituksella merkitty sisältö näkyy. Aikuissisältö pysyy estettynä.", "Varoituksella merkityt julkaisut", "Peitä avaamiseen asti", "Piilota aina", "Näytä vähemmän", "Tavallinen valikoima", "Sisältö piilotettu"],
  hi: ["सामग्री चेतावनियाँ", "चुनें कि चेतावनी वाली पोस्ट कैसे दिखें। वयस्क सामग्री हमेशा अवरुद्ध रहती है।", "चेतावनी वाली पोस्ट", "खोलने तक ढकें", "हमेशा छिपाएँ", "कम दिखाएँ", "सामान्य चयन", "सामग्री छिपी है"],
  hu: ["Tartalmi figyelmeztetések", "Válaszd ki, hogyan jelenjenek meg a figyelmeztetéssel ellátott bejegyzések. A felnőtt tartalmak továbbra is tiltottak.", "Figyelmeztetéssel ellátott bejegyzések", "Takarás megnyitásig", "Mindig elrejtve", "Kevesebbet mutasson", "Szokásos válogatás", "Rejtett tartalom"],
  id: ["Peringatan konten", "Pilih tampilan postingan yang disertai peringatan. Konten dewasa tetap diblokir.", "Postingan dengan peringatan", "Tutupi hingga dibuka", "Selalu sembunyikan", "Tampilkan lebih sedikit", "Pilihan standar", "Konten disembunyikan"],
  it: ["Avvisi sui contenuti", "Scegli come visualizzare i post con un avviso. I contenuti per adulti restano bloccati.", "Post con avviso", "Copri fino all’apertura", "Nascondi sempre", "Mostrane meno", "Selezione standard", "Contenuto nascosto"],
  ja: ["コンテンツ警告", "警告付き投稿の表示方法を選べます。成人向けコンテンツは引き続きブロックされます。", "警告付きの投稿", "開くまで覆う", "常に非表示", "表示を減らす", "標準の表示頻度", "コンテンツは非表示です"],
  ko: ["콘텐츠 경고", "경고가 있는 게시물의 표시 방식을 선택하세요. 성인 콘텐츠는 계속 차단됩니다.", "경고가 있는 게시물", "열기 전까지 가리기", "항상 숨기기", "적게 표시", "기본 구성", "숨겨진 콘텐츠"],
  nb: ["Innholdsadvarsler", "Velg hvordan innlegg med advarsel vises. Vokseninnhold er fortsatt blokkert.", "Innlegg med advarsel", "Skjul til de åpnes", "Skjul alltid", "Vis færre", "Vanlig utvalg", "Skjult innhold"],
  nl: ["Inhoudswaarschuwingen", "Kies hoe berichten met een waarschuwing worden weergegeven. Inhoud voor volwassenen blijft geblokkeerd.", "Berichten met waarschuwing", "Afdekken tot openen", "Altijd verbergen", "Minder weergeven", "Standaardselectie", "Inhoud verborgen"],
  "pt-BR": ["Avisos de conteúdo", "Escolha como exibir publicações com aviso. O conteúdo adulto continua bloqueado.", "Publicações com aviso", "Cobrir até abrir", "Sempre ocultar", "Mostrar menos", "Seleção padrão", "Conteúdo oculto"],
  ro: ["Avertismente de conținut", "Alege cum apar postările cu avertisment. Conținutul pentru adulți rămâne blocat.", "Postări cu avertisment", "Acoperă până la deschidere", "Ascunde întotdeauna", "Arată mai puține", "Selecție standard", "Conținut ascuns"],
  sv: ["Innehållsvarningar", "Välj hur inlägg med varning visas. Vuxeninnehåll förblir blockerat.", "Inlägg med varning", "Dölj tills de öppnas", "Dölj alltid", "Visa färre", "Standardurval", "Innehållet är dolt"],
  th: ["คำเตือนเนื้อหา", "เลือกวิธีแสดงโพสต์ที่มีคำเตือน เนื้อหาสำหรับผู้ใหญ่จะยังถูกบล็อก", "โพสต์ที่มีคำเตือน", "ปิดบังจนกว่าจะเปิด", "ซ่อนเสมอ", "แสดงให้น้อยลง", "แสดงตามปกติ", "ซ่อนเนื้อหาแล้ว"],
  tr: ["İçerik uyarıları", "Uyarılı gönderilerin nasıl gösterileceğini seç. Yetişkinlere yönelik içerikler engellenmeye devam eder.", "Uyarılı gönderiler", "Açılana kadar ört", "Her zaman gizle", "Daha az göster", "Standart seçki", "İçerik gizlendi"],
  vi: ["Cảnh báo nội dung", "Chọn cách hiển thị bài viết có cảnh báo. Nội dung người lớn vẫn bị chặn.", "Bài viết có cảnh báo", "Che cho đến khi mở", "Luôn ẩn", "Hiển thị ít hơn", "Lựa chọn tiêu chuẩn", "Nội dung đã ẩn"],
  "zh-Hans": ["内容警告", "选择如何显示带警告的帖子。成人内容始终被屏蔽。", "带警告的帖子", "打开前遮挡", "始终隐藏", "减少推荐", "标准推荐", "内容已隐藏"],
  "zh-Hant": ["內容警告", "選擇如何顯示附有警告的貼文。成人內容一律封鎖。", "附有警告的貼文", "開啟前遮蔽", "一律隱藏", "減少推薦", "標準推薦", "內容已隱藏"],
} satisfies Record<LanguagePreference, readonly [string, string, string, string, string, string, string, string]>;

export function warningLabels(language: LanguagePreference) {
  const [title, explanation, display, cover, hide, less, standard, hidden] = copy[language];
  return { title, explanation, display, cover, hide, less, standard, hidden };
}
