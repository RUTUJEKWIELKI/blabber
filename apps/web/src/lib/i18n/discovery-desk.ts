import type { MessageKey } from "@/lib/i18n";
import type { LanguagePreference } from "@/lib/preferences";

const keys = [
  "social.friendsTitle", "social.birthdays", "social.friendLists",
  "unique.askInbox", "unique.askSomeone", "unique.askSent",
  "extras.cgPeople", "extras.cgGroups", "extras.cgEvents", "extras.cgDiscussions", "unique.goalsTitle",
  "chat.today", "unique.dailyArchive", "unique.dailyPropose",
] as const satisfies readonly MessageKey[];

export type ModeLabel = typeof keys[number];
type PartialLocale = Exclude<LanguagePreference, "en" | "pl" | "de" | "fr" | "es" | "uk">;
type Labels = readonly [string,string,string, string,string,string, string,string,string,string,string, string,string,string];

// The six full dictionaries already translate these keys. Do not silently use
// English for the new controls when the user selected a public-entry locale.
const labels: Record<PartialLocale, Labels> = {
  it: ["Amici","Compleanni","Liste private","In arrivo","Fai una domanda","Inviate","Persone affini","Gruppi e canali","Eventi per te","Discussioni","Obiettivi comuni","Oggi","Archivio","Proponi una domanda"],
  "pt-BR": ["Amigos","Aniversários","Listas privadas","Caixa de entrada","Faça uma pergunta","Enviadas","Pessoas parecidas","Grupos e canais","Eventos para você","Discussões","Objetivos em comum","Hoje","Arquivo","Sugira uma pergunta"],
  nl: ["Vrienden","Verjaardagen","Privélijsten","Postvak IN","Stel een vraag","Verzonden","Mensen zoals jij","Groepen en kanalen","Evenementen voor jou","Discussies","Gezamenlijke doelen","Vandaag","Archief","Stel een dagvraag voor"],
  cs: ["Přátelé","Narozeniny","Soukromé seznamy","Přijaté otázky","Položit otázku","Odeslané","Lidé jako ty","Skupiny a kanály","Akce pro tebe","Diskuze","Společné cíle","Dnes","Archiv","Navrhnout otázku"],
  sv: ["Vänner","Födelsedagar","Privata listor","Inkorg","Ställ en fråga","Skickade","Personer som du","Grupper och kanaler","Evenemang för dig","Diskussioner","Gemensamma mål","I dag","Arkiv","Föreslå en fråga"],
  tr: ["Arkadaşlar","Doğum günleri","Özel listeler","Gelen kutusu","Soru sor","Gönderilenler","Sana benzer kişiler","Gruplar ve kanallar","Sana özel etkinlikler","Tartışmalar","Ortak hedefler","Bugün","Arşiv","Soru öner"],
  ja: ["友達","誕生日","非公開リスト","受信箱","質問する","送信済み","趣味の合う人","グループとチャンネル","おすすめのイベント","ディスカッション","共通の目標","今日","アーカイブ","質問を提案"],
  ko: ["친구","생일","비공개 목록","받은 질문","질문하기","보낸 질문","나와 비슷한 사람","그룹 및 채널","추천 이벤트","토론","공동 목표","오늘","보관함","질문 제안"],
  id: ["Teman","Ulang tahun","Daftar pribadi","Kotak masuk","Ajukan pertanyaan","Terkirim","Orang dengan minat serupa","Grup dan kanal","Acara untukmu","Diskusi","Tujuan bersama","Hari ini","Arsip","Usulkan pertanyaan"],
  vi: ["Bạn bè","Sinh nhật","Danh sách riêng tư","Hộp thư đến","Đặt câu hỏi","Đã gửi","Người cùng sở thích","Nhóm và kênh","Sự kiện dành cho bạn","Thảo luận","Mục tiêu chung","Hôm nay","Lưu trữ","Đề xuất câu hỏi"],
  th: ["เพื่อน","วันเกิด","รายชื่อส่วนตัว","กล่องข้อความ","ถามคำถาม","ส่งแล้ว","คนที่สนใจคล้ายกัน","กลุ่มและช่อง","กิจกรรมสำหรับคุณ","การสนทนา","เป้าหมายร่วมกัน","วันนี้","คลังคำถาม","เสนอคำถาม"],
  hi: ["दोस्त","जन्मदिन","निजी सूचियाँ","इनबॉक्स","सवाल पूछें","भेजे गए सवाल","आप जैसी रुचि वाले लोग","समूह और चैनल","आपके लिए कार्यक्रम","चर्चाएँ","साझा लक्ष्य","आज","संग्रह","सवाल सुझाएँ"],
  ro: ["Prieteni","Zile de naștere","Liste private","Întrebări primite","Pune o întrebare","Trimise","Persoane cu interese similare","Grupuri și canale","Evenimente pentru tine","Discuții","Obiective comune","Astăzi","Arhivă","Propune o întrebare"],
  el: ["Φίλοι","Γενέθλια","Ιδιωτικές λίστες","Εισερχόμενα","Κάνε μια ερώτηση","Απεσταλμένες","Άτομα με κοινά ενδιαφέροντα","Ομάδες και κανάλια","Εκδηλώσεις για εσένα","Συζητήσεις","Κοινοί στόχοι","Σήμερα","Αρχείο","Πρότεινε μια ερώτηση"],
  hu: ["Ismerősök","Születésnapok","Privát listák","Beérkezett kérdések","Kérdés feltevése","Elküldött","Hasonló érdeklődésű emberek","Csoportok és csatornák","Neked ajánlott események","Beszélgetések","Közös célok","Ma","Archívum","Kérdés javaslása"],
  da: ["Venner","Fødselsdage","Private lister","Indbakke","Stil et spørgsmål","Sendte","Personer som dig","Grupper og kanaler","Begivenheder for dig","Diskussioner","Fælles mål","I dag","Arkiv","Foreslå et spørgsmål"],
  fi: ["Ystävät","Syntymäpäivät","Yksityiset listat","Saapuneet","Esitä kysymys","Lähetetyt","Samanhenkiset ihmiset","Ryhmät ja kanavat","Tapahtumia sinulle","Keskustelut","Yhteiset tavoitteet","Tänään","Arkisto","Ehdota kysymystä"],
  nb: ["Venner","Fødselsdager","Private lister","Innboks","Still et spørsmål","Sendte","Folk med like interesser","Grupper og kanaler","Arrangementer for deg","Diskusjoner","Felles mål","I dag","Arkiv","Foreslå et spørsmål"],
  "zh-Hans": ["好友","生日","私人列表","收件箱","提问","已发送","志趣相投的人","群组和频道","推荐活动","讨论","共同目标","今天","归档","推荐问题"],
  "zh-Hant": ["好友","生日","私人清單","收件匣","提問","已傳送","志趣相投的人","群組與頻道","推薦活動","討論","共同目標","今天","封存","推薦問題"],
};

export function modeLabel(locale: LanguagePreference, key: ModeLabel, translate: (key: MessageKey) => string) {
  return Object.hasOwn(labels, locale)
    ? labels[locale as PartialLocale][keys.indexOf(key)]!
    : translate(key);
}
