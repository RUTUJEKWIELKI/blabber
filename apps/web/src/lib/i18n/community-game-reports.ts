import type { LanguagePreference } from "../preferences";

export const gameReportReasons = ["phishing", "unsafe_content", "spam", "broken_link", "other"] as const;
export type GameReportReason = (typeof gameReportReasons)[number];

type Labels = readonly [reportGame: string, lastReported: string, phishing: string, unsafe: string, broken: string];
const labels = {
  en: ["Report game", "Last report", "Phishing or credential theft", "Unsafe content", "Broken link"],
  pl: ["Zgłoś grę", "Ostatnie zgłoszenie", "Wyłudzanie danych logowania", "Niebezpieczne treści", "Niedziałający link"],
  de: ["Spiel melden", "Letzte Meldung", "Phishing oder Datendiebstahl", "Unsichere Inhalte", "Defekter Link"],
  es: ["Denunciar juego", "Última denuncia", "Suplantación o robo de credenciales", "Contenido peligroso", "Enlace roto"],
  fr: ["Signaler le jeu", "Dernier signalement", "Hameçonnage ou vol d’identifiants", "Contenu dangereux", "Lien cassé"],
  uk: ["Поскаржитися на гру", "Остання скарга", "Фішинг або крадіжка облікових даних", "Небезпечний вміст", "Неробоче посилання"],
  it: ["Segnala gioco", "Ultima segnalazione", "Phishing o furto di credenziali", "Contenuti pericolosi", "Link non funzionante"],
  "pt-BR": ["Denunciar jogo", "Última denúncia", "Phishing ou roubo de credenciais", "Conteúdo perigoso", "Link quebrado"],
  nl: ["Spel melden", "Laatste melding", "Phishing of gestolen inloggegevens", "Onveilige inhoud", "Defecte link"],
  cs: ["Nahlásit hru", "Poslední hlášení", "Phishing nebo krádež přihlašovacích údajů", "Nebezpečný obsah", "Nefunkční odkaz"],
  sv: ["Anmäl spelet", "Senaste anmälan", "Nätfiske eller stöld av inloggningsuppgifter", "Osäkert innehåll", "Trasig länk"],
  tr: ["Oyunu bildir", "Son bildirim", "Kimlik avı veya hesap bilgisi hırsızlığı", "Güvenli olmayan içerik", "Bozuk bağlantı"],
  ja: ["ゲームを報告", "最終報告", "フィッシングまたは認証情報の窃取", "危険なコンテンツ", "リンク切れ"],
  ko: ["게임 신고", "최근 신고", "피싱 또는 로그인 정보 도용", "위험한 콘텐츠", "끊어진 링크"],
  id: ["Laporkan permainan", "Laporan terakhir", "Pengelabuan atau pencurian kredensial", "Konten berbahaya", "Tautan rusak"],
  vi: ["Báo cáo trò chơi", "Báo cáo gần nhất", "Lừa đảo hoặc đánh cắp thông tin đăng nhập", "Nội dung không an toàn", "Liên kết hỏng"],
  th: ["รายงานเกม", "รายงานล่าสุด", "ฟิชชิงหรือการขโมยข้อมูลเข้าสู่ระบบ", "เนื้อหาที่ไม่ปลอดภัย", "ลิงก์เสีย"],
  hi: ["गेम की रिपोर्ट करें", "पिछली रिपोर्ट", "फ़िशिंग या लॉगिन जानकारी की चोरी", "असुरक्षित सामग्री", "खराब लिंक"],
  ro: ["Raportează jocul", "Ultima raportare", "Phishing sau furt de date de autentificare", "Conținut periculos", "Link nefuncțional"],
  el: ["Αναφορά παιχνιδιού", "Τελευταία αναφορά", "Ηλεκτρονικό ψάρεμα ή κλοπή στοιχείων σύνδεσης", "Επικίνδυνο περιεχόμενο", "Σύνδεσμος που δεν λειτουργεί"],
  hu: ["Játék jelentése", "Legutóbbi jelentés", "Adathalászat vagy bejelentkezési adatok ellopása", "Veszélyes tartalom", "Hibás hivatkozás"],
  da: ["Anmeld spil", "Seneste anmeldelse", "Phishing eller tyveri af loginoplysninger", "Usikkert indhold", "Defekt link"],
  fi: ["Ilmoita pelistä", "Viimeisin ilmoitus", "Tietojenkalastelu tai tunnusten varkaus", "Vaarallinen sisältö", "Rikkinäinen linkki"],
  nb: ["Rapporter spill", "Siste rapport", "Nettfisking eller tyveri av innloggingsinformasjon", "Utrygt innhold", "Ødelagt lenke"],
  "zh-Hans": ["举报游戏", "最近一次举报", "网络钓鱼或盗取登录信息", "不安全内容", "链接失效"],
  "zh-Hant": ["檢舉遊戲", "最近一次檢舉", "網路釣魚或竊取登入資料", "不安全內容", "連結失效"],
} satisfies Record<LanguagePreference, Labels>;

export function gameReportCopy(language: LanguagePreference, spam: string, other: string) {
  const [reportGame, lastReported, phishing, unsafe_content, broken_link] = labels[language];
  return { reportGame, lastReported, reasons: { phishing, unsafe_content, spam, broken_link, other } };
}
