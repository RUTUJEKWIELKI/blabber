import type { LanguagePreference } from "../preferences";

const copy = {
  en: ["Good conversations", "start somewhere.", "Share a short post, catch up in messages or get to know someone through their profile. Nothing to install.", "Make it your own", "Host your own instance", "Follow the setup guide for Linux, macOS or Windows.", "Build with the API", "Get started with bots, OAuth and real-time events.", "Documentation"],
  pl: ["Dobra rozmowa", "od czegoś się zaczyna.", "Wrzuć krótki wpis, pogadaj w wiadomościach albo poznaj kogoś przez jego profil. Nic nie musisz instalować.", "Zrób to po swojemu", "Uruchom własną instancję", "Instrukcja konfiguracji na Linuxa, macOS i Windowsa.", "Twórz z API", "Zacznij od botów, OAuth i zdarzeń w czasie rzeczywistym.", "Dokumentacja"],
  de: ["Gute Gespräche", "fangen irgendwo an.", "Schreib einen kurzen Beitrag, chatte per Nachricht oder lerne jemanden über das Profil kennen. Ohne Installation.", "Mach es zu deinem", "Betreibe deine eigene Instanz", "Die Anleitung führt dich durch die Einrichtung unter Linux, macOS oder Windows.", "Entwickeln mit der API", "Steig mit Bots, OAuth und Echtzeit-Ereignissen ein.", "Dokumentation"],
  es: ["Las buenas conversaciones", "empiezan por algo.", "Comparte una publicación breve, ponte al día por mensajes o conoce a alguien a través de su perfil. Sin instalar nada.", "Hazlo a tu manera", "Aloja tu propia instancia", "Sigue la guía de instalación para Linux, macOS o Windows.", "Desarrolla con la API", "Empieza con bots, OAuth y eventos en tiempo real.", "Documentación"],
  fr: ["Une bonne conversation", "commence quelque part.", "Publiez un message court, discutez en privé ou découvrez quelqu’un à travers son profil. Rien à installer.", "À vous de jouer", "Hébergez votre propre instance", "Suivez le guide de configuration pour Linux, macOS ou Windows.", "Développez avec l’API", "Démarrez avec les bots, OAuth et les événements en temps réel.", "Documentation"],
  uk: ["Хороша розмова", "з чогось починається.", "Поділіться коротким дописом, поспілкуйтеся в повідомленнях або познайомтеся з кимось через профіль. Нічого встановлювати не потрібно.", "Зробіть по-своєму", "Розгорніть власний інстанс", "Скористайтеся посібником для Linux, macOS або Windows.", "Розробляйте з API", "Почніть із ботів, OAuth і подій у реальному часі.", "Документація"],
  cs: ["Dobré rozhovory", "někde začínají.", "Sdílejte krátký příspěvek, napište zprávu nebo někoho poznejte přes profil. Bez instalace.", "Po svém", "Provozujte vlastní instanci", "Postupujte podle návodu pro Linux, macOS nebo Windows.", "Tvořte s API", "Začněte s boty, OAuth a událostmi v reálném čase.", "Dokumentace"],
  da: ["Gode samtaler", "starter et sted.", "Del et kort opslag, skriv en besked, eller lær nogen at kende via deres profil. Intet at installere.", "Gør det til dit eget", "Host din egen instans", "Følg vejledningen til Linux, macOS eller Windows.", "Byg med API’et", "Kom i gang med bots, OAuth og hændelser i realtid.", "Dokumentation"],
  el: ["Οι καλές συζητήσεις", "κάπου αρχίζουν.", "Μοιραστείτε μια σύντομη ανάρτηση, στείλτε μήνυμα ή γνωρίστε κάποιον μέσα από το προφίλ του. Χωρίς εγκατάσταση.", "Κάντε το δικό σας", "Φιλοξενήστε τη δική σας εγκατάσταση", "Ακολουθήστε τον οδηγό για Linux, macOS ή Windows.", "Αναπτύξτε με το API", "Ξεκινήστε με bots, OAuth και συμβάντα σε πραγματικό χρόνο.", "Τεκμηρίωση"],
  fi: ["Hyvät keskustelut", "alkavat jostain.", "Julkaise lyhyt viesti, juttele viesteillä tai tutustu uuteen ihmiseen hänen profiilinsa kautta. Ei asennettavaa.", "Tee siitä omasi", "Ylläpidä omaa palvelintasi", "Noudata Linuxin, macOS:n tai Windowsin asennusohjetta.", "Rakenna API:lla", "Aloita boteista, OAuthista ja reaaliaikaisista tapahtumista.", "Dokumentaatio"],
  hi: ["अच्छी बातचीत", "कहीं से तो शुरू होती है।", "छोटी पोस्ट शेयर करें, संदेशों में बात करें या किसी की प्रोफ़ाइल से उसे जानें। कुछ भी इंस्टॉल करने की ज़रूरत नहीं।", "अपने तरीके से इस्तेमाल करें", "अपना इंस्टेंस होस्ट करें", "Linux, macOS या Windows के सेटअप निर्देश देखें।", "API के साथ बनाएँ", "बॉट, OAuth और रियल-टाइम इवेंट से शुरुआत करें।", "दस्तावेज़"],
  hu: ["A jó beszélgetések", "valahol elkezdődnek.", "Ossz meg egy rövid bejegyzést, írj üzenetet, vagy ismerj meg valakit a profilján keresztül. Nem kell telepíteni semmit.", "Alakítsd a magad módján", "Üzemeltess saját példányt", "Kövesd a Linux, macOS vagy Windows beállítási útmutatóját.", "Fejlessz az API-val", "Kezdd a botokkal, az OAuth-fal és a valós idejű eseményekkel.", "Dokumentáció"],
  id: ["Obrolan yang menyenangkan", "bermula dari sesuatu.", "Bagikan kiriman singkat, mengobrol lewat pesan, atau kenali seseorang lewat profilnya. Tidak perlu memasang apa pun.", "Buat sesuai caramu", "Host instans sendiri", "Ikuti panduan penyiapan untuk Linux, macOS, atau Windows.", "Buat dengan API", "Mulailah dengan bot, OAuth, dan peristiwa waktu nyata.", "Dokumentasi"],
  it: ["Una bella conversazione", "inizia da qualche parte.", "Condividi un post breve, scrivi un messaggio o conosci qualcuno dal suo profilo. Niente da installare.", "Fallo a modo tuo", "Ospita la tua istanza", "Segui la guida di configurazione per Linux, macOS o Windows.", "Sviluppa con l’API", "Inizia con bot, OAuth ed eventi in tempo reale.", "Documentazione"],
  ja: ["いい会話には", "きっかけがある。", "短い投稿をシェアしたり、メッセージで話したり、プロフィールで相手を知ったり。インストールは不要です。", "自分らしい使い方", "自分のインスタンスを運用する", "Linux、macOS、Windows 用のセットアップガイドをご覧ください。", "API で開発する", "ボット、OAuth、リアルタイムイベントの使い方を学べます。", "ドキュメント"],
  ko: ["좋은 대화는", "작은 계기에서 시작돼요.", "짧은 글을 올리고 메시지로 이야기를 나누거나 프로필을 통해 새로운 사람을 알아보세요. 설치할 필요가 없어요.", "원하는 방식으로", "자체 인스턴스 호스팅", "Linux, macOS 또는 Windows 설정 가이드를 따라 시작하세요.", "API로 개발하기", "봇, OAuth, 실시간 이벤트를 활용해 보세요.", "문서"],
  nb: ["Gode samtaler", "begynner et sted.", "Del et kort innlegg, slå av en prat på melding, eller bli kjent med noen via profilen deres. Ingenting å installere.", "Gjør det på din måte", "Drift din egen instans", "Følg veiledningen for Linux, macOS eller Windows.", "Bygg med API-et", "Kom i gang med boter, OAuth og sanntidshendelser.", "Dokumentasjon"],
  nl: ["Goede gesprekken", "beginnen ergens.", "Deel een kort bericht, praat bij via chat of leer iemand kennen via diens profiel. Je hoeft niets te installeren.", "Maak het je eigen", "Host je eigen instantie", "Volg de installatiehandleiding voor Linux, macOS of Windows.", "Bouw met de API", "Ga aan de slag met bots, OAuth en realtime gebeurtenissen.", "Documentatie"],
  "pt-BR": ["Boas conversas", "começam em algum lugar.", "Compartilhe uma publicação curta, converse por mensagens ou conheça alguém pelo perfil. Não precisa instalar nada.", "Faça do seu jeito", "Hospede sua própria instância", "Siga o guia de configuração para Linux, macOS ou Windows.", "Desenvolva com a API", "Comece com bots, OAuth e eventos em tempo real.", "Documentação"],
  ro: ["Conversațiile bune", "încep de undeva.", "Distribuie o postare scurtă, trimite un mesaj sau cunoaște pe cineva prin profilul său. Nu trebuie să instalezi nimic.", "Fă-l al tău", "Găzduiește propria instanță", "Urmează ghidul de configurare pentru Linux, macOS sau Windows.", "Dezvoltă cu API-ul", "Începe cu boți, OAuth și evenimente în timp real.", "Documentație"],
  sv: ["Bra samtal", "börjar någonstans.", "Dela ett kort inlägg, skicka ett meddelande eller lär känna någon via profilen. Inget att installera.", "Gör det till ditt", "Driv din egen instans", "Följ guiden för Linux, macOS eller Windows.", "Bygg med API:et", "Kom igång med botar, OAuth och realtidshändelser.", "Dokumentation"],
  th: ["บทสนทนาดี ๆ", "มีจุดเริ่มต้นเสมอ", "แชร์โพสต์สั้น ๆ พูดคุยทางข้อความ หรือทำความรู้จักกันผ่านโปรไฟล์ ไม่ต้องติดตั้งอะไร", "เลือกวิธีใช้ในแบบของคุณ", "โฮสต์อินสแตนซ์ของคุณเอง", "ทำตามคู่มือการตั้งค่าสำหรับ Linux, macOS หรือ Windows", "สร้างด้วย API", "เริ่มใช้บอต OAuth และเหตุการณ์แบบเรียลไทม์", "เอกสารประกอบ"],
  tr: ["İyi sohbetler", "bir yerden başlar.", "Kısa bir gönderi paylaş, mesajlaş veya birini profili üzerinden tanı. Bir şey yüklemene gerek yok.", "Kendi yolunu seç", "Kendi kurulumunu barındır", "Linux, macOS veya Windows kurulum kılavuzunu izle.", "API ile geliştir", "Botlar, OAuth ve gerçek zamanlı olaylarla başla.", "Belgeler"],
  vi: ["Cuộc trò chuyện hay", "đều có điểm bắt đầu.", "Chia sẻ bài viết ngắn, trò chuyện qua tin nhắn hoặc làm quen qua hồ sơ. Không cần cài đặt.", "Dùng theo cách của bạn", "Tự lưu trữ một phiên bản", "Làm theo hướng dẫn thiết lập cho Linux, macOS hoặc Windows.", "Phát triển với API", "Bắt đầu với bot, OAuth và sự kiện theo thời gian thực.", "Tài liệu"],
  "zh-Hans": ["好的对话", "总有一个起点。", "发一条简短的帖子，用消息聊近况，或通过个人资料认识新朋友。无需安装。", "按自己的方式使用", "托管自己的实例", "查看 Linux、macOS 或 Windows 设置指南。", "使用 API 开发", "从机器人、OAuth 和实时事件入手。", "文档"],
  "zh-Hant": ["好的對話", "總有一個起點。", "發一篇簡短的貼文，用訊息聊近況，或透過個人檔案認識新朋友。不必安裝。", "用你自己的方式", "架設自己的服務", "查看 Linux、macOS 或 Windows 設定指南。", "使用 API 開發", "從機器人、OAuth 和即時事件開始。", "文件"],
} satisfies Record<LanguagePreference, readonly [string, string, string, string, string, string, string, string, string]>;

export function productLandingCopy(language: LanguagePreference) {
  const [headline, continuation, summary, builderTitle, hostTitle, hostBody, apiTitle, apiBody, documentation] = copy[language];
  return { headline, continuation, summary, builderTitle, hostTitle, hostBody, apiTitle, apiBody, documentation };
}

export const showcaseGamesCopy = {
  en: ["A break between conversations", "Try three games in your browser and share a challenge with a friend."],
  pl: ["Przerwa między rozmowami", "Zagraj w jedną z trzech gier w przeglądarce i podeślij znajomym wyzwanie."],
  de: ["Eine Pause zwischen Gesprächen", "Probiere drei Spiele im Browser aus und schick Freunden eine Herausforderung."],
  es: ["Una pausa entre conversaciones", "Prueba tres juegos en el navegador y reta a un amigo."],
  fr: ["Une pause entre deux discussions", "Essayez trois jeux dans votre navigateur et lancez un défi à un ami."],
  uk: ["Перерва між розмовами", "Спробуйте три ігри у браузері та киньте виклик другу."],
  cs: ["Pauza mezi rozhovory", "Vyzkoušejte tři hry v prohlížeči a vyzvěte kamaráda."],
  da: ["En pause mellem samtalerne", "Prøv tre spil i browseren, og udfordr en ven."],
  el: ["Ένα διάλειμμα ανάμεσα στις συζητήσεις", "Δοκιμάστε τρία παιχνίδια στο πρόγραμμα περιήγησης και προκαλέστε έναν φίλο."],
  fi: ["Tauko keskustelujen välissä", "Kokeile kolmea peliä selaimessa ja haasta kaverisi."],
  hi: ["बातचीत के बीच एक छोटा ब्रेक", "ब्राउज़र में तीन गेम आज़माएँ और किसी दोस्त को चुनौती भेजें।"],
  hu: ["Szünet két beszélgetés között", "Próbálj ki három böngészős játékot, és hívj ki egy barátot."],
  id: ["Jeda di sela obrolan", "Coba tiga game di browser dan ajak teman menerima tantangan."],
  it: ["Una pausa tra una conversazione e l’altra", "Prova tre giochi nel browser e sfida un amico."],
  ja: ["会話の合間にひと休み", "ブラウザーで遊べる3つのゲームを試して、友達にチャレンジを送りましょう。"],
  ko: ["대화 사이에 잠깐 쉬어 가세요", "브라우저에서 세 가지 게임을 해 보고 친구에게 도전장을 보내 보세요."],
  nb: ["En pause mellom samtalene", "Prøv tre spill i nettleseren, og utfordre en venn."],
  nl: ["Even pauze tussen gesprekken", "Probeer drie spellen in je browser en daag een vriend uit."],
  "pt-BR": ["Uma pausa entre conversas", "Experimente três jogos no navegador e mande um desafio a um amigo."],
  ro: ["O pauză între conversații", "Încearcă trei jocuri în browser și provoacă un prieten."],
  sv: ["En paus mellan samtalen", "Testa tre spel i webbläsaren och utmana en vän."],
  th: ["พักสักครู่ระหว่างการสนทนา", "ลองเล่นสามเกมในเบราว์เซอร์แล้วส่งคำท้าให้เพื่อน"],
  tr: ["Sohbetler arasında bir mola", "Tarayıcında üç oyun dene ve bir arkadaşına meydan oku."],
  vi: ["Nghỉ một chút giữa các cuộc trò chuyện", "Thử ba trò chơi trên trình duyệt và gửi thử thách cho bạn bè."],
  "zh-Hans": ["聊累了，休息一下", "在浏览器里试玩三款游戏，再向好友发起挑战。"],
  "zh-Hant": ["聊天之餘，休息一下", "在瀏覽器裡試玩三款遊戲，再向好友發出挑戰。"],
} satisfies Record<LanguagePreference, readonly [string, string]>;
