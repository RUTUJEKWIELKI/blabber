import type { LanguagePreference } from "../preferences";

// Product-authored text only. Announcement titles and bodies are supplied by
// the permission-checked announcements endpoint, not by the translations.
export const officialInboxCopy = {
  en: ["Official updates from incommon", "Welcome to incommon! This read-only channel is for service news. We will never ask for your password or sign-in codes here."],
  pl: ["Oficjalne komunikaty incommon", "Witaj w incommon! Tutaj przeczytasz wiadomości od zespołu. Nie można na nie odpowiadać. Nigdy nie poprosimy Cię tutaj o hasło ani kod logowania."],
  de: ["Offizielle Mitteilungen von incommon", "Willkommen bei incommon! In diesem Kanal kannst du Neuigkeiten zum Dienst lesen, aber nicht antworten. Wir fragen hier nie nach deinem Passwort oder Anmeldecodes."],
  es: ["Avisos oficiales de incommon", "¡Te damos la bienvenida a incommon! En este canal de solo lectura encontrarás novedades del servicio. Nunca te pediremos aquí tu contraseña ni códigos de acceso."],
  fr: ["Annonces officielles d’incommon", "Bienvenue sur incommon ! Ce canal en lecture seule présente les actualités du service. Nous ne vous y demanderons jamais votre mot de passe ni vos codes de connexion."],
  uk: ["Офіційні повідомлення incommon", "Вітаємо в incommon! У цьому каналі лише для читання ми публікуємо новини сервісу. Ми ніколи не проситимемо тут ваш пароль чи коди входу."],
  cs: ["Oficiální zprávy incommon", "Vítejte na incommon! V tomto kanálu pouze ke čtení najdete novinky o službě. Nikdy vás tu nepožádáme o heslo ani přihlašovací kódy."],
  da: ["Officielle meddelelser fra incommon", "Velkommen til incommon! Her kan du læse nyt om tjenesten, men ikke svare. Vi beder aldrig om din adgangskode eller dine loginkoder her."],
  el: ["Επίσημες ανακοινώσεις του incommon", "Καλώς ήρθες στο incommon! Εδώ μπορείς να διαβάζεις νέα της υπηρεσίας, αλλά όχι να απαντάς. Δεν θα σου ζητήσουμε ποτέ εδώ κωδικό πρόσβασης ή κωδικούς σύνδεσης."],
  fi: ["incommonin viralliset tiedotteet", "Tervetuloa incommoniin! Tällä kanavalla voit lukea palvelun uutisia, mutta et voi vastata niihin. Emme koskaan pyydä täällä salasanaasi tai kirjautumiskoodejasi."],
  hi: ["incommon की आधिकारिक सूचनाएँ", "incommon में आपका स्वागत है! इस चैनल पर सेवा से जुड़ी खबरें पढ़ सकते हैं, लेकिन जवाब नहीं दे सकते। हम यहाँ कभी आपका पासवर्ड या लॉगिन कोड नहीं माँगेंगे।"],
  hu: ["Az incommon hivatalos közleményei", "Üdvözlünk az incommonon! Ezen a csak olvasható csatornán a szolgáltatás híreit találod. Itt soha nem kérjük el a jelszavadat vagy a belépési kódjaidat."],
  id: ["Pengumuman resmi incommon", "Selamat datang di incommon! Kanal hanya-baca ini berisi kabar tentang layanan. Kami tidak akan pernah meminta kata sandi atau kode masuk Anda di sini."],
  it: ["Comunicazioni ufficiali di incommon", "Ti diamo il benvenuto su incommon! Questo canale di sola lettura raccoglie le novità del servizio. Qui non ti chiederemo mai la password o i codici di accesso."],
  ja: ["incommon 公式のお知らせ", "incommon へようこそ！ ここはサービスからのお知らせを読むための専用チャンネルです。ここでパスワードやログインコードをお尋ねすることはありません。"],
  ko: ["incommon 공식 공지", "incommon에 오신 것을 환영합니다! 서비스 소식을 전하는 읽기 전용 채널입니다. 여기에서 비밀번호나 로그인 코드를 요청하는 일은 없습니다."],
  nb: ["Offisielle meldinger fra incommon", "Velkommen til incommon! Her kan du lese nytt om tjenesten, men ikke svare. Vi ber aldri om passordet ditt eller innloggingskodene dine her."],
  nl: ["Officiële berichten van incommon", "Welkom bij incommon! Hier lees je nieuws over de dienst. Je kunt niet reageren. We vragen hier nooit om je wachtwoord of inlogcodes."],
  "pt-BR": ["Comunicados oficiais do incommon", "Boas-vindas ao incommon! Este canal é somente leitura e traz novidades do serviço. Nunca pediremos sua senha nem seus códigos de acesso por aqui."],
  ro: ["Anunțuri oficiale incommon", "Bun venit pe incommon! Aici poți citi noutăți despre serviciu, dar nu poți răspunde. Nu îți vom cere niciodată aici parola sau codurile de conectare."],
  sv: ["Officiella meddelanden från incommon", "Välkommen till incommon! Här kan du läsa nyheter om tjänsten, men inte svara. Vi ber aldrig om ditt lösenord eller dina inloggningskoder här."],
  th: ["ประกาศอย่างเป็นทางการจาก incommon", "ยินดีต้อนรับสู่ incommon! ช่องนี้ใช้อ่านข่าวสารเกี่ยวกับบริการเท่านั้น ไม่สามารถตอบกลับได้ เราจะไม่ขอรหัสผ่านหรือรหัสเข้าสู่ระบบของคุณที่นี่"],
  tr: ["incommon resmî duyuruları", "incommon’a hoş geldin! Bu salt okunur kanalda hizmetle ilgili haberleri bulabilirsin. Burada senden asla parolanı veya giriş kodlarını istemeyiz."],
  vi: ["Thông báo chính thức từ incommon", "Chào mừng bạn đến với incommon! Kênh chỉ đọc này đăng tin tức về dịch vụ. Chúng tôi không bao giờ yêu cầu mật khẩu hay mã đăng nhập của bạn tại đây."],
  "zh-Hans": ["incommon 官方公告", "欢迎来到 incommon！这是发布服务消息的只读频道。我们绝不会在此索要你的密码或登录验证码。"],
  "zh-Hant": ["incommon 官方公告", "歡迎來到 incommon！這是發布服務消息的唯讀頻道。我們絕不會在這裡索取你的密碼或登入驗證碼。"],
} satisfies Record<LanguagePreference, readonly [title: string, welcome: string]>;

export const officialReadOnly = {
  en: "Read-only conversation", pl: "Rozmowa tylko do odczytu", de: "Unterhaltung mit Lesezugriff",
  es: "Conversación de solo lectura", fr: "Conversation en lecture seule", uk: "Розмова лише для читання",
  cs: "Konverzace pouze pro čtení", da: "Samtale med skrivebeskyttelse", el: "Συνομιλία μόνο για ανάγνωση",
  fi: "Vain luku -keskustelu", hi: "यह बातचीत केवल पढ़ने के लिए है", hu: "Csak olvasható beszélgetés",
  id: "Percakapan hanya baca", it: "Conversazione di sola lettura", ja: "読み取り専用の会話",
  ko: "읽기 전용 대화", nb: "Skrivebeskyttet samtale", nl: "Gesprek alleen-lezen",
  "pt-BR": "Conversa somente leitura", ro: "Conversație doar pentru citire", sv: "Skrivskyddad konversation",
  th: "การสนทนาแบบอ่านอย่างเดียว", tr: "Salt okunur sohbet", vi: "Cuộc trò chuyện chỉ đọc",
  "zh-Hans": "只读对话", "zh-Hant": "唯讀對話",
} satisfies Record<LanguagePreference, string>;
