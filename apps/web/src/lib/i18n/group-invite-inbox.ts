import type { LanguagePreference } from "../preferences";

const copy = {
  en: ["Group and channel invitations", "Invite people", "People only join after they accept.", "Invitations are delivered according to each person’s privacy settings.", "Invited by"],
  pl: ["Zaproszenia do grup i kanałów", "Zaproś osoby", "Dołączenie wymaga akceptacji zaproszenia.", "Zaproszenia są dostarczane zgodnie z ustawieniami prywatności odbiorców.", "Zaprasza"],
  de: ["Einladungen zu Gruppen und Kanälen", "Personen einladen", "Ein Beitritt erfolgt erst nach Annahme der Einladung.", "Einladungen werden gemäß den Privatsphäre-Einstellungen der Empfänger zugestellt.", "Eingeladen von"],
  es: ["Invitaciones a grupos y canales", "Invitar a personas", "Cada persona decide si acepta la invitación para unirse.", "Las invitaciones se entregan según la configuración de privacidad de cada persona.", "Invitación de"],
  fr: ["Invitations aux groupes et aux chaînes", "Inviter des personnes", "Chaque personne doit accepter pour rejoindre la conversation.", "Les invitations sont transmises selon les paramètres de confidentialité de chaque personne.", "Invitation de"],
  uk: ["Запрошення до груп і каналів", "Запросити людей", "Щоб приєднатися, потрібно прийняти запрошення.", "Доставка запрошень залежить від налаштувань приватності отримувачів.", "Запрошує"],
  cs: ["Pozvánky do skupin a kanálů", "Pozvat lidi", "Členství vznikne až po přijetí pozvánky.", "Doručení pozvánek závisí na nastavení soukromí příjemců.", "Zve"],
  da: ["Invitationer til grupper og kanaler", "Inviter personer", "Man bliver først medlem, når man accepterer.", "Invitationer leveres efter modtagerens privatlivsindstillinger.", "Inviteret af"],
  el: ["Προσκλήσεις σε ομάδες και κανάλια", "Πρόσκληση ατόμων", "Η συμμετοχή ξεκινά μόνο μετά την αποδοχή της πρόσκλησης.", "Η παράδοση προσκλήσεων εξαρτάται από τις ρυθμίσεις απορρήτου του παραλήπτη.", "Πρόσκληση από"],
  fi: ["Kutsut ryhmiin ja kanaville", "Kutsu ihmisiä", "Jäsenyys alkaa vasta kutsun hyväksymisen jälkeen.", "Kutsut toimitetaan vastaanottajan yksityisyysasetusten mukaisesti.", "Kutsuja"],
  hi: ["ग्रुप और चैनल के निमंत्रण", "लोगों को आमंत्रित करें", "निमंत्रण स्वीकार करने पर ही कोई शामिल होता है।", "निमंत्रण हर व्यक्ति की गोपनीयता सेटिंग के अनुसार पहुँचाए जाते हैं।", "आमंत्रित करने वाला"],
  hu: ["Csoport- és csatornameghívók", "Emberek meghívása", "A csatlakozáshoz el kell fogadni a meghívót.", "A meghívók kézbesítése a címzett adatvédelmi beállításaitól függ.", "Meghívó fél"],
  id: ["Undangan grup dan kanal", "Undang orang", "Orang baru bergabung setelah menerima undangan.", "Undangan dikirim sesuai pengaturan privasi masing-masing penerima.", "Diundang oleh"],
  it: ["Inviti a gruppi e canali", "Invita persone", "Si entra solo dopo aver accettato l’invito.", "Gli inviti vengono recapitati in base alle impostazioni di privacy dei destinatari.", "Invito da"],
  ja: ["グループ・チャンネルへの招待", "メンバーを招待", "招待を承認して初めて参加できます。", "招待は各ユーザーのプライバシー設定に従って配信されます。", "招待者"],
  ko: ["그룹 및 채널 초대", "사용자 초대", "초대를 수락해야 참여하게 됩니다.", "초대는 각 사용자의 개인정보 설정에 따라 전달됩니다.", "초대한 사람"],
  nb: ["Invitasjoner til grupper og kanaler", "Inviter personer", "Ingen blir medlem før de takker ja.", "Invitasjoner leveres i tråd med mottakerens personverninnstillinger.", "Invitert av"],
  nl: ["Uitnodigingen voor groepen en kanalen", "Mensen uitnodigen", "Je wordt pas lid als je de uitnodiging accepteert.", "Uitnodigingen worden bezorgd volgens de privacyinstellingen van de ontvanger.", "Uitgenodigd door"],
  "pt-BR": ["Convites para grupos e canais", "Convidar pessoas", "Cada pessoa só entra após aceitar o convite.", "Os convites são entregues conforme as configurações de privacidade de cada pessoa.", "Convite de"],
  ro: ["Invitații în grupuri și canale", "Invită persoane", "O persoană se alătură numai după acceptarea invitației.", "Invitațiile sunt livrate conform setărilor de confidențialitate ale destinatarilor.", "Invitație de la"],
  sv: ["Inbjudningar till grupper och kanaler", "Bjud in personer", "Man blir medlem först när man tackar ja.", "Inbjudningar levereras enligt mottagarens integritetsinställningar.", "Inbjuden av"],
  th: ["คำเชิญเข้ากลุ่มและช่อง", "เชิญผู้คน", "ผู้รับจะเข้าร่วมก็ต่อเมื่อยอมรับคำเชิญ", "การส่งคำเชิญขึ้นอยู่กับการตั้งค่าความเป็นส่วนตัวของผู้รับแต่ละคน", "ผู้เชิญ"],
  tr: ["Grup ve kanal davetleri", "Kişileri davet et", "Kişiler ancak daveti kabul ettiklerinde katılır.", "Davetler alıcıların gizlilik ayarlarına göre iletilir.", "Davet eden"],
  vi: ["Lời mời vào nhóm và kênh", "Mời mọi người", "Mỗi người chỉ tham gia sau khi chấp nhận lời mời.", "Lời mời được gửi theo cài đặt quyền riêng tư của từng người.", "Người mời"],
  "zh-Hans": ["群组和频道邀请", "邀请用户", "只有接受邀请后才会加入。", "邀请将根据每位用户的隐私设置送达。", "邀请人"],
  "zh-Hant": ["群組與頻道邀請", "邀請使用者", "只有接受邀請後才會加入。", "邀請將依每位使用者的隱私設定送達。", "邀請人"],
} satisfies Record<LanguagePreference, readonly [string, string, string, string, string]>;

export function groupInviteInboxCopy(language: LanguagePreference) {
  const [heading, invitePeople, consent, delivery, inviter] = copy[language];
  return { heading, invitePeople, consent, delivery, inviter };
}
