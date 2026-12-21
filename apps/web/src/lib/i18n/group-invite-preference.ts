import type { LanguagePreference } from "../preferences";

const copy = {
  en: ["Who can invite me to groups and channels?", "You only join if you accept. Choosing a stricter setting clears pending invitations but keeps your memberships.", "Everyone", "Mutual follows", "Nobody"],
  pl: ["Kto może zapraszać mnie do grup i kanałów?", "Dołączysz dopiero po przyjęciu zaproszenia. Bardziej restrykcyjne ustawienie usuwa oczekujące zaproszenia, ale nie wypisuje Cię z grup ani kanałów.", "Wszyscy", "Obserwujemy się nawzajem", "Nikt"],
  de: ["Wer darf mich in Gruppen und Kanäle einladen?", "Du trittst erst bei, wenn du annimmst. Eine strengere Einstellung entfernt offene Einladungen, nicht deine Mitgliedschaften.", "Alle", "Wir folgen einander", "Niemand"],
  es: ["¿Quién puede invitarme a grupos y canales?", "Solo te unes si aceptas. Si restringes esta opción, se eliminan las invitaciones pendientes, pero sigues en tus grupos y canales.", "Cualquiera", "Nos seguimos mutuamente", "Nadie"],
  fr: ["Qui peut m’inviter dans des groupes et des canaux ?", "Vous ne rejoignez un groupe ou un canal que si vous acceptez. Un réglage plus strict efface les invitations en attente sans modifier vos adhésions.", "Tout le monde", "Abonnements réciproques", "Personne"],
  uk: ["Хто може запрошувати мене до груп і каналів?", "Ви приєднаєтесь, лише якщо приймете запрошення. Суворіше налаштування прибере запрошення, що очікують, але не вплине на ваше членство.", "Усі", "Взаємні підписки", "Ніхто"],
  cs: ["Kdo mě může zvát do skupin a kanálů?", "Připojíte se až po přijetí pozvánky. Přísnější nastavení odstraní čekající pozvánky, ale vaše členství zůstane.", "Kdokoli", "Sledujeme se navzájem", "Nikdo"],
  da: ["Hvem kan invitere mig til grupper og kanaler?", "Du bliver kun medlem, hvis du accepterer. En strengere indstilling fjerner ventende invitationer, men ændrer ikke dine medlemskaber.", "Alle", "Vi følger hinanden", "Ingen"],
  el: ["Ποιοι μπορούν να με προσκαλούν σε ομάδες και κανάλια;", "Συμμετέχετε μόνο αν αποδεχτείτε την πρόσκληση. Η αυστηρότερη ρύθμιση αφαιρεί εκκρεμείς προσκλήσεις, αλλά δεν αλλάζει τις συμμετοχές σας.", "Όλοι", "Ακολουθούμε ο ένας τον άλλο", "Κανείς"],
  fi: ["Kuka voi kutsua minut ryhmiin ja kanaville?", "Liityt vain hyväksymällä kutsun. Tiukempi asetus poistaa odottavat kutsut mutta säilyttää jäsenyytesi.", "Kaikki", "Seuraamme toisiamme", "Ei kukaan"],
  hi: ["मुझे ग्रुप और चैनलों में कौन आमंत्रित कर सकता है?", "आपके स्वीकार करने पर ही आप जुड़ेंगे। ज़्यादा सख्त सेटिंग चुनने से लंबित निमंत्रण हट जाते हैं, लेकिन आपकी सदस्यता नहीं बदलती।", "सभी", "हम एक-दूसरे को फ़ॉलो करते हैं", "कोई नहीं"],
  hu: ["Ki hívhat meg csoportokba és csatornákra?", "Csak a meghívás elfogadásával csatlakozol. A szigorúbb beállítás törli a függő meghívásokat, a tagságaidat viszont nem érinti.", "Bárki", "Kölcsönös követések", "Senki"],
  id: ["Siapa yang dapat mengundang saya ke grup dan kanal?", "Anda hanya bergabung jika menerima undangan. Pengaturan yang lebih ketat menghapus undangan tertunda tanpa mengubah keanggotaan Anda.", "Semua orang", "Saling mengikuti", "Tidak seorang pun"],
  it: ["Chi può invitarmi nei gruppi e nei canali?", "Entri solo se accetti. Un’impostazione più restrittiva elimina gli inviti in attesa, ma non cambia le tue iscrizioni.", "Tutti", "Ci seguiamo a vicenda", "Nessuno"],
  ja: ["グループやチャンネルに招待できる人", "招待を承認した場合のみ参加します。設定を厳しくすると保留中の招待は削除されますが、参加中のグループやチャンネルには影響しません。", "すべての人", "相互フォローのみ", "誰も許可しない"],
  ko: ["누가 나를 그룹과 채널에 초대할 수 있나요?", "초대를 수락해야 참여합니다. 설정을 더 엄격하게 바꾸면 대기 중인 초대가 삭제되지만 기존 멤버십은 유지됩니다.", "모든 사람", "서로 팔로우하는 사람", "아무도 허용하지 않음"],
  nb: ["Hvem kan invitere meg til grupper og kanaler?", "Du blir bare med hvis du takker ja. En strengere innstilling fjerner ventende invitasjoner, men endrer ikke medlemskapene dine.", "Alle", "Vi følger hverandre", "Ingen"],
  nl: ["Wie mag mij uitnodigen voor groepen en kanalen?", "Je wordt pas lid als je de uitnodiging accepteert. Een strengere instelling wist openstaande uitnodigingen, maar verandert je lidmaatschappen niet.", "Iedereen", "We volgen elkaar", "Niemand"],
  "pt-BR": ["Quem pode me convidar para grupos e canais?", "Você só entra se aceitar. Uma configuração mais restrita remove os convites pendentes, mas mantém suas participações atuais.", "Qualquer pessoa", "Seguimos um ao outro", "Ninguém"],
  ro: ["Cine mă poate invita în grupuri și pe canale?", "Te alături doar dacă accepți. O setare mai strictă șterge invitațiile în așteptare, fără a te scoate din grupuri sau canale.", "Oricine", "Ne urmărim reciproc", "Nimeni"],
  sv: ["Vem kan bjuda in mig till grupper och kanaler?", "Du går bara med om du tackar ja. En striktare inställning tar bort väntande inbjudningar men ändrar inte dina medlemskap.", "Alla", "Vi följer varandra", "Ingen"],
  th: ["ใครเชิญฉันเข้ากลุ่มและช่องได้บ้าง", "คุณจะเข้าร่วมต่อเมื่อกดยอมรับเท่านั้น การเลือกการตั้งค่าที่เข้มงวดขึ้นจะลบคำเชิญที่รออยู่ แต่ไม่มีผลต่อกลุ่มและช่องที่คุณเข้าร่วมแล้ว", "ทุกคน", "คนที่ติดตามกันและกัน", "ไม่มีใคร"],
  tr: ["Beni gruplara ve kanallara kim davet edebilir?", "Yalnızca daveti kabul edersen katılırsın. Daha sıkı bir ayar bekleyen davetleri siler ancak mevcut üyeliklerini değiştirmez.", "Herkes", "Karşılıklı takipleştiklerim", "Hiç kimse"],
  vi: ["Ai có thể mời tôi vào nhóm và kênh?", "Bạn chỉ tham gia nếu chấp nhận. Chọn cài đặt chặt chẽ hơn sẽ xóa lời mời đang chờ nhưng không ảnh hưởng đến nhóm và kênh bạn đã tham gia.", "Mọi người", "Người theo dõi lẫn nhau", "Không ai"],
  "zh-Hans": ["谁可以邀请我加入群组和频道？", "只有接受邀请后才会加入。选择更严格的设置会清除待处理的邀请，但不会退出已加入的群组或频道。", "所有人", "互相关注的人", "任何人都不可以"],
  "zh-Hant": ["誰可以邀請我加入群組和頻道？", "只有接受邀請後才會加入。選擇更嚴格的設定會清除待處理的邀請，但不會退出已加入的群組或頻道。", "所有人", "互相追蹤的人", "任何人都不可以"],
} satisfies Record<LanguagePreference, readonly [string, string, string, string, string]>;

export function groupInvitePreferenceLabels(language: LanguagePreference) {
  const [title, help, everyone, mutuals, nobody] = copy[language];
  return { title, help, everyone, mutuals, nobody };
}
