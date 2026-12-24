import type { LanguagePreference } from "../preferences";

type Words = readonly [string, string, string, string, string, string];
const copy = {
  en: ["Spaces to visit", "Preview a space without joining.", "No spaces to suggest yet.", "Browse spaces", "Your first feed", "Discover posts beyond the people you follow."],
  pl: ["Przestrzenie do odkrycia", "Możesz zajrzeć do przestrzeni bez dołączania.", "Na razie nie mamy przestrzeni do polecenia.", "Przeglądaj przestrzenie", "Twój pierwszy kanał", "Odkrywaj wpisy także spoza grona obserwowanych osób."],
  de: ["Spaces entdecken", "Sieh dir einen Space an, ohne beizutreten.", "Noch keine passenden Spaces.", "Spaces durchsuchen", "Dein erster Feed", "Entdecke auch Beiträge von Personen, denen du nicht folgst."],
  es: ["Espacios por descubrir", "Explora un espacio sin unirte.", "Aún no hay espacios que recomendar.", "Explorar espacios", "Tu primer feed", "Descubre publicaciones de personas a las que aún no sigues."],
  fr: ["Des espaces à découvrir", "Visite un espace sans le rejoindre.", "Pas encore d’espace à suggérer.", "Parcourir les espaces", "Ton premier fil", "Découvre aussi les publications de personnes que tu ne suis pas."],
  uk: ["Простори для знайомства", "Переглядай простір, не приєднуючись.", "Поки що немає рекомендованих просторів.", "Переглянути простори", "Твоя перша стрічка", "Відкривай дописи не лише тих, за ким стежиш."],
  it: ["Spazi da scoprire", "Visita uno spazio senza iscriverti.", "Non ci sono ancora spazi da suggerire.", "Esplora gli spazi", "Il tuo primo feed", "Scopri anche i post delle persone che non segui."],
  "pt-BR": ["Espaços para conhecer", "Visite um espaço sem participar.", "Ainda não há espaços para recomendar.", "Explorar espaços", "Seu primeiro feed", "Descubra também publicações de quem você não segue."],
  nl: ["Ontdek ruimtes", "Bekijk een ruimte zonder lid te worden.", "Nog geen aanbevolen ruimtes.", "Bekijk alle ruimtes", "Je eerste tijdlijn", "Ontdek ook berichten van mensen die je niet volgt."],
  cs: ["Prostory k objevování", "Prohlédni si prostor bez připojení.", "Zatím nemáme žádné prostory k doporučení.", "Procházet prostory", "Tvůj první přehled", "Objevuj i příspěvky lidí, které nesleduješ."],
  sv: ["Rum att upptäcka", "Titta in i ett rum utan att gå med.", "Inga rum att föreslå ännu.", "Utforska rum", "Ditt första flöde", "Upptäck även inlägg från personer du inte följer."],
  tr: ["Keşfedilecek alanlar", "Bir alana katılmadan göz at.", "Henüz önerilecek alan yok.", "Alanlara göz at", "İlk akışın", "Takip etmediğin kişilerin gönderilerini de keşfet."],
  ja: ["おすすめのスペース", "参加せずにスペースを見てみましょう。", "今のところおすすめのスペースはありません。", "スペースを探す", "最初のフィード", "フォローしていない人の投稿も見つけましょう。"],
  ko: ["둘러볼 스페이스", "가입하지 않고 스페이스를 살펴보세요.", "아직 추천할 스페이스가 없어요.", "스페이스 둘러보기", "첫 피드", "팔로우하지 않은 사람들의 게시물도 발견해 보세요."],
  id: ["Ruang untuk dijelajahi", "Lihat ruang tanpa bergabung.", "Belum ada ruang yang disarankan.", "Jelajahi ruang", "Linimasa pertamamu", "Temukan juga kiriman dari orang yang tidak kamu ikuti."],
  vi: ["Không gian để khám phá", "Xem trước không gian mà không cần tham gia.", "Chưa có không gian nào để gợi ý.", "Khám phá không gian", "Bảng tin đầu tiên của bạn", "Khám phá cả bài viết từ những người bạn chưa theo dõi."],
  hu: ["Felfedezésre váró terek", "Nézz körül csatlakozás nélkül.", "Egyelőre nincs ajánlott tér.", "Terek böngészése", "Az első hírfolyamod", "Fedezz fel bejegyzéseket olyanoktól is, akiket nem követsz."],
  da: ["Rum at udforske", "Se et rum uden at blive medlem.", "Der er ingen rum at foreslå endnu.", "Gennemse rum", "Dit første feed", "Opdag også opslag fra folk, du ikke følger."],
  fi: ["Tutustu tiloihin", "Voit tutustua tilaan liittymättä.", "Ei vielä suositeltavia tiloja.", "Selaa tiloja", "Ensimmäinen syötteesi", "Löydä julkaisuja myös muilta kuin seuraamiltasi ihmisiltä."],
  nb: ["Rom å utforske", "Se på et rom uten å bli med.", "Ingen rom å foreslå ennå.", "Utforsk rom", "Din første strøm", "Oppdag også innlegg fra folk du ikke følger."],
  ro: ["Spații de explorat", "Poți vizita un spațiu fără să te alături.", "Nu avem încă spații de recomandat.", "Explorează spațiile", "Primul tău flux", "Descoperă postări și de la persoane pe care nu le urmărești."],
  el: ["Χώροι για εξερεύνηση", "Δες έναν χώρο χωρίς να γίνεις μέλος.", "Δεν υπάρχουν ακόμη προτεινόμενοι χώροι.", "Εξερεύνηση χώρων", "Η πρώτη σου ροή", "Ανακάλυψε αναρτήσεις και από άτομα που δεν ακολουθείς."],
  th: ["สเปซที่น่าสนใจ", "ดูสเปซได้โดยไม่ต้องเข้าร่วม", "ยังไม่มีสเปซแนะนำ", "สำรวจสเปซ", "ฟีดแรกของคุณ", "ค้นพบโพสต์จากคนที่คุณยังไม่ได้ติดตามด้วย"],
  hi: ["देखने लायक स्पेस", "बिना शामिल हुए स्पेस देखें।", "अभी सुझाने के लिए कोई स्पेस नहीं है।", "स्पेस देखें", "आपकी पहली फ़ीड", "जिन्हें आप फ़ॉलो नहीं करते, उनकी पोस्ट भी खोजें।"],
  "zh-Hans": ["值得探索的空间", "无需加入即可预览空间。", "暂无推荐空间。", "浏览空间", "你的初始动态流", "发现你尚未关注的用户发布的内容。"],
  "zh-Hant": ["值得探索的空間", "無須加入即可預覽空間。", "目前沒有推薦空間。", "瀏覽空間", "你的初始動態消息", "探索你尚未追蹤的使用者發布的貼文。"],
} satisfies Record<LanguagePreference, Words>;

export function onboardingDiscoveryCopy(language: LanguagePreference) {
  const [spaces, preview, empty, browse, feed, discover] = copy[language];
  return { spaces, preview, empty, browse, feed, discover };
}
