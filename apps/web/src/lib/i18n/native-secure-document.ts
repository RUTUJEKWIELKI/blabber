import type { LanguagePreference } from "../preferences";
type Words = readonly [open: string, boundary: string];
const labels = {
  en: ["Open secure conversation", "Encryption needs a separate secure page. The conversation’s existing protections do not change."],
  pl: ["Otwórz bezpieczną rozmowę", "Szyfrowanie wymaga osobnej bezpiecznej strony. Dotychczasowe zabezpieczenia rozmowy pozostają bez zmian."],
  de: ["Sichere Unterhaltung öffnen", "Die Verschlüsselung benötigt eine separate sichere Seite. Der bisherige Schutz der Unterhaltung bleibt unverändert."],
  es: ["Abrir conversación segura", "El cifrado necesita una página segura independiente. La protección actual de la conversación no cambia."],
  fr: ["Ouvrir la conversation sécurisée", "Le chiffrement nécessite une page sécurisée distincte. Les protections actuelles de la conversation restent inchangées."],
  uk: ["Відкрити захищену розмову", "Для шифрування потрібна окрема захищена сторінка. Поточний захист розмови не змінюється."],
  it: ["Apri conversazione sicura", "La cifratura richiede una pagina sicura separata. Le protezioni esistenti della conversazione non cambiano."],
  "pt-BR": ["Abrir conversa segura", "A criptografia precisa de uma página segura separada. As proteções atuais da conversa não mudam."],
  nl: ["Beveiligd gesprek openen", "Versleuteling vereist een aparte beveiligde pagina. De bestaande bescherming van het gesprek verandert niet."],
  cs: ["Otevřít zabezpečenou konverzaci", "Šifrování vyžaduje samostatnou zabezpečenou stránku. Stávající ochrana konverzace se nemění."],
  sv: ["Öppna säker konversation", "Kryptering kräver en separat säker sida. Konversationens befintliga skydd förändras inte."],
  tr: ["Güvenli konuşmayı aç", "Şifreleme ayrı bir güvenli sayfa gerektirir. Konuşmanın mevcut koruması değişmez."],
  ja: ["安全な会話を開く", "暗号化には専用の安全なページが必要です。会話の現在の保護は変わりません。"],
  ko: ["보안 대화 열기", "암호화에는 별도의 보안 페이지가 필요합니다. 대화에 적용된 기존 보호는 변경되지 않습니다."],
  id: ["Buka percakapan aman", "Enkripsi memerlukan halaman aman terpisah. Perlindungan percakapan yang sudah ada tidak berubah."],
  vi: ["Mở cuộc trò chuyện bảo mật", "Mã hóa cần một trang an toàn riêng. Các biện pháp bảo vệ hiện có của cuộc trò chuyện không thay đổi."],
  th: ["เปิดการสนทนาที่ปลอดภัย", "การเข้ารหัสต้องใช้หน้าที่ปลอดภัยแยกต่างหาก การป้องกันการสนทนาที่มีอยู่จะไม่เปลี่ยนแปลง"],
  hi: ["सुरक्षित बातचीत खोलें", "एन्क्रिप्शन के लिए अलग सुरक्षित पेज की आवश्यकता है। बातचीत की मौजूदा सुरक्षा नहीं बदलती।"],
  ro: ["Deschide conversația securizată", "Criptarea necesită o pagină securizată separată. Protecțiile existente ale conversației nu se schimbă."],
  el: ["Άνοιγμα ασφαλούς συνομιλίας", "Η κρυπτογράφηση απαιτεί ξεχωριστή ασφαλή σελίδα. Η υπάρχουσα προστασία της συνομιλίας δεν αλλάζει."],
  hu: ["Biztonságos beszélgetés megnyitása", "A titkosításhoz külön biztonságos oldal szükséges. A beszélgetés meglévő védelme nem változik."],
  da: ["Åbn sikker samtale", "Kryptering kræver en separat sikker side. Samtalens eksisterende beskyttelse ændres ikke."],
  fi: ["Avaa suojattu keskustelu", "Salaus edellyttää erillistä suojattua sivua. Keskustelun nykyinen suojaus ei muutu."],
  nb: ["Åpne sikker samtale", "Kryptering krever en separat sikker side. Samtalens eksisterende beskyttelse endres ikke."],
  "zh-Hans": ["打开安全会话", "加密需要单独的安全页面。会话现有的保护不会改变。"],
  "zh-Hant": ["開啟安全對話", "加密需要獨立的安全頁面。對話現有的保護不會改變。"],
} as const satisfies Record<LanguagePreference, Words>;

export function nativeSecureDocumentCopy(language: LanguagePreference) {
  const [open,boundary]=labels[language]; return {open,boundary};
}
