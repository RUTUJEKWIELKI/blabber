import type { LanguagePreference } from "../preferences";

// UI translations are independent of policy text. Never imply that a translated
// navigation label means a legally reviewed version exists in that language.
type Row = readonly [string, string, string, string, string, string, string, string, string, string, string];
const labels = {
  en: ["Policies", "Terms of use", "Privacy", "Community guidelines", "Cookies", "On this page", "Reviewed", "Effective from", "Draft for review. Not in force.", "Document language", "This document is available in English and Polish."],
  pl: ["Zasady serwisu", "Regulamin", "Prywatność", "Zasady społeczności", "Pliki cookie", "Na tej stronie", "Data przeglądu", "Obowiązuje od", "Projekt do konsultacji. Jeszcze nie obowiązuje.", "Język dokumentu", "Ten dokument jest dostępny po angielsku i po polsku."],
  de: ["Richtlinien", "Nutzungsbedingungen", "Datenschutz", "Community-Richtlinien", "Cookies", "Auf dieser Seite", "Geprüft am", "Gültig ab", "Entwurf zur Prüfung. Noch nicht in Kraft.", "Dokumentsprache", "Dieses Dokument ist auf Englisch und Polnisch verfügbar."],
  es: ["Políticas", "Condiciones de uso", "Privacidad", "Normas de la comunidad", "Cookies", "En esta página", "Fecha de revisión", "En vigor desde", "Borrador en revisión. Aún no está en vigor.", "Idioma del documento", "Este documento está disponible en inglés y polaco."],
  fr: ["Règles du service", "Conditions d’utilisation", "Confidentialité", "Règles de la communauté", "Cookies", "Sur cette page", "Date de révision", "En vigueur à partir du", "Projet en cours de révision. Non encore en vigueur.", "Langue du document", "Ce document est disponible en anglais et en polonais."],
  uk: ["Правила сервісу", "Умови користування", "Конфіденційність", "Правила спільноти", "Файли cookie", "На цій сторінці", "Дата перегляду", "Чинний з", "Проєкт для розгляду. Ще не набрав чинності.", "Мова документа", "Документ доступний англійською та польською."],
  it: ["Regole del servizio", "Condizioni d’uso", "Privacy", "Linee guida della community", "Cookie", "In questa pagina", "Data di revisione", "In vigore dal", "Bozza in revisione. Non ancora in vigore.", "Lingua del documento", "Questo documento è disponibile in inglese e in polacco."],
  "pt-BR": ["Políticas", "Termos de uso", "Privacidade", "Diretrizes da comunidade", "Cookies", "Nesta página", "Data da revisão", "Em vigor a partir de", "Rascunho em revisão. Ainda não está em vigor.", "Idioma do documento", "Este documento está disponível em inglês e polonês."],
  nl: ["Beleid", "Gebruiksvoorwaarden", "Privacy", "Communityrichtlijnen", "Cookies", "Op deze pagina", "Laatst beoordeeld", "Van kracht vanaf", "Concept ter beoordeling. Nog niet van kracht.", "Documenttaal", "Dit document is beschikbaar in het Engels en Pools."],
  cs: ["Pravidla služby", "Podmínky použití", "Soukromí", "Pravidla komunity", "Soubory cookie", "Na této stránce", "Datum kontroly", "Platí od", "Návrh k posouzení. Zatím není účinný.", "Jazyk dokumentu", "Tento dokument je dostupný v angličtině a polštině."],
  sv: ["Policyer", "Användarvillkor", "Integritet", "Riktlinjer för gemenskapen", "Kakor", "På den här sidan", "Granskad", "Gäller från", "Utkast för granskning. Gäller inte ännu.", "Dokumentspråk", "Dokumentet finns på engelska och polska."],
  tr: ["Politikalar", "Kullanım koşulları", "Gizlilik", "Topluluk kuralları", "Çerezler", "Bu sayfada", "İnceleme tarihi", "Yürürlük tarihi", "İnceleme için taslak. Henüz yürürlükte değil.", "Belge dili", "Bu belge İngilizce ve Lehçe olarak sunulmaktadır."],
  ja: ["ポリシー", "利用規約", "プライバシー", "コミュニティガイドライン", "Cookie", "このページの内容", "確認日", "発効日", "レビュー用の草案です。まだ発効していません。", "文書の言語", "この文書は英語とポーランド語でご覧いただけます。"],
  ko: ["정책", "이용약관", "개인정보 보호", "커뮤니티 가이드라인", "쿠키", "이 페이지의 내용", "검토일", "시행일", "검토용 초안입니다. 아직 시행되지 않았습니다.", "문서 언어", "이 문서는 영어와 폴란드어로 제공됩니다."],
  id: ["Kebijakan", "Ketentuan penggunaan", "Privasi", "Pedoman komunitas", "Cookie", "Di halaman ini", "Tanggal peninjauan", "Berlaku sejak", "Draf untuk ditinjau. Belum berlaku.", "Bahasa dokumen", "Dokumen ini tersedia dalam bahasa Inggris dan Polandia."],
  vi: ["Chính sách", "Điều khoản sử dụng", "Quyền riêng tư", "Nguyên tắc cộng đồng", "Cookie", "Trên trang này", "Ngày xem xét", "Có hiệu lực từ", "Bản dự thảo đang được xem xét. Chưa có hiệu lực.", "Ngôn ngữ tài liệu", "Tài liệu này có bằng tiếng Anh và tiếng Ba Lan."],
  th: ["นโยบาย", "ข้อกำหนดการใช้งาน", "ความเป็นส่วนตัว", "แนวทางชุมชน", "คุกกี้", "ในหน้านี้", "วันที่ทบทวน", "มีผลตั้งแต่", "ฉบับร่างสำหรับการพิจารณา ยังไม่มีผลบังคับใช้", "ภาษาของเอกสาร", "เอกสารนี้มีภาษาอังกฤษและภาษาโปแลนด์"],
  hi: ["नीतियाँ", "उपयोग की शर्तें", "गोपनीयता", "समुदाय के दिशानिर्देश", "कुकीज़", "इस पेज पर", "समीक्षा की तारीख", "लागू होने की तारीख", "समीक्षा के लिए मसौदा। अभी लागू नहीं है।", "दस्तावेज़ की भाषा", "यह दस्तावेज़ अंग्रेज़ी और पोलिश में उपलब्ध है।"],
  ro: ["Politici", "Condiții de utilizare", "Confidențialitate", "Regulile comunității", "Cookie-uri", "Pe această pagină", "Data revizuirii", "În vigoare de la", "Proiect în curs de revizuire. Nu este încă în vigoare.", "Limba documentului", "Acest document este disponibil în engleză și poloneză."],
  el: ["Πολιτικές", "Όροι χρήσης", "Απόρρητο", "Οδηγίες κοινότητας", "Cookies", "Σε αυτή τη σελίδα", "Ημερομηνία ελέγχου", "Ισχύει από", "Προσχέδιο υπό εξέταση. Δεν έχει τεθεί σε ισχύ.", "Γλώσσα εγγράφου", "Το έγγραφο διατίθεται στα αγγλικά και τα πολωνικά."],
  hu: ["Szabályzatok", "Felhasználási feltételek", "Adatvédelem", "Közösségi irányelvek", "Sütik", "Az oldalon", "Felülvizsgálat dátuma", "Hatályos ettől", "Véleményezésre szánt tervezet. Még nem hatályos.", "A dokumentum nyelve", "Ez a dokumentum angolul és lengyelül érhető el."],
  da: ["Politikker", "Brugsvilkår", "Privatliv", "Retningslinjer for fællesskabet", "Cookies", "På denne side", "Gennemgået", "Gælder fra", "Udkast til gennemgang. Endnu ikke gældende.", "Dokumentets sprog", "Dokumentet findes på engelsk og polsk."],
  fi: ["Käytännöt", "Käyttöehdot", "Tietosuoja", "Yhteisön säännöt", "Evästeet", "Tällä sivulla", "Tarkistettu", "Voimassa alkaen", "Luonnos tarkistettavaksi. Ei vielä voimassa.", "Asiakirjan kieli", "Asiakirja on saatavilla englanniksi ja puolaksi."],
  nb: ["Retningslinjer", "Bruksvilkår", "Personvern", "Retningslinjer for fellesskapet", "Informasjonskapsler", "På denne siden", "Gjennomgått", "Gjelder fra", "Utkast til vurdering. Ikke trådt i kraft.", "Dokumentspråk", "Dokumentet finnes på engelsk og polsk."],
  "zh-Hans": ["服务政策", "使用条款", "隐私", "社区准则", "Cookie", "本页内容", "审阅日期", "生效日期", "待审阅草案，尚未生效。", "文档语言", "本文档提供英语和波兰语版本。"],
  "zh-Hant": ["服務政策", "使用條款", "隱私", "社群準則", "Cookie", "本頁內容", "審閱日期", "生效日期", "待審閱草案，尚未生效。", "文件語言", "本文件提供英語和波蘭語版本。"],
} satisfies Record<LanguagePreference, Row>;

export function legalUiCopy(language: LanguagePreference) {
  const [library, terms, privacy, guidelines, cookies, contents, reviewed, effective, draftNotice, documentLanguage, fallback] = labels[language];
  return { library, terms, privacy, guidelines, cookies, contents, reviewed, effective, draftNotice, documentLanguage, fallback };
}
