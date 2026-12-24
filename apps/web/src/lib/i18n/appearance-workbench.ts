import type { LanguagePreference } from "../preferences";

// Short fixture text for a local appearance sample; never a published post.
type Words = readonly [string, string, string, string, string];
const words = {
  en: ["On this device", "Account preferences", "Reading preview", "Field notes", "Anyone up for a walk before the rain?"],
  pl: ["Na tym urządzeniu", "Preferencje konta", "Podgląd tekstu", "Notatki terenowe", "Kto ma ochotę na spacer, zanim zacznie padać?"],
  de: ["Auf diesem Gerät", "Kontoeinstellungen", "Lesevorschau", "Feldnotizen", "Hat jemand Lust auf einen Spaziergang, bevor es regnet?"],
  es: ["En este dispositivo", "Preferencias de la cuenta", "Vista previa de lectura", "Notas de campo", "¿A alguien le apetece dar un paseo antes de que llueva?"],
  fr: ["Sur cet appareil", "Préférences du compte", "Aperçu de lecture", "Notes de terrain", "Ça vous dit une balade avant la pluie ?"],
  uk: ["На цьому пристрої", "Налаштування облікового запису", "Зразок тексту", "Польові нотатки", "Хто хоче прогулятися, поки не пішов дощ?"],
  it: ["Su questo dispositivo", "Preferenze dell’account", "Anteprima di lettura", "Note sul campo", "Qualcuno ha voglia di fare una passeggiata prima che piova?"],
  "pt-BR": ["Neste dispositivo", "Preferências da conta", "Prévia de leitura", "Notas de campo", "Alguém topa uma caminhada antes da chuva?"],
  nl: ["Op dit apparaat", "Accountvoorkeuren", "Leesvoorbeeld", "Veldnotities", "Wie heeft zin in een wandeling voordat het gaat regenen?"],
  cs: ["Na tomto zařízení", "Předvolby účtu", "Ukázka textu", "Terénní zápisky", "Nechce se někdo projít, než začne pršet?"],
  sv: ["På den här enheten", "Kontoinställningar", "Läsprov", "Fältanteckningar", "Någon som vill ta en promenad innan det börjar regna?"],
  tr: ["Bu cihazda", "Hesap tercihleri", "Okuma önizlemesi", "Saha notları", "Yağmur başlamadan yürüyüşe çıkmak isteyen var mı?"],
  ja: ["この端末", "アカウント設定", "表示プレビュー", "フィールドノート", "雨が降る前に、誰か一緒に散歩しませんか？"],
  ko: ["이 기기에서", "계정 환경설정", "읽기 미리 보기", "현장 노트", "비 오기 전에 같이 산책할 사람 있나요?"],
  id: ["Di perangkat ini", "Preferensi akun", "Pratinjau bacaan", "Catatan lapangan", "Ada yang mau jalan-jalan sebelum hujan?"],
  vi: ["Trên thiết bị này", "Tùy chọn tài khoản", "Xem trước văn bản", "Ghi chép thực địa", "Có ai muốn đi dạo trước khi trời mưa không?"],
  th: ["ในอุปกรณ์นี้", "การตั้งค่าบัญชี", "ตัวอย่างการอ่าน", "บันทึกภาคสนาม", "มีใครอยากไปเดินเล่นก่อนฝนตกไหม"],
  hi: ["इस डिवाइस पर", "खाते की प्राथमिकताएँ", "पढ़ने का पूर्वावलोकन", "मैदानी नोट्स", "बारिश से पहले कोई टहलने चलेगा?"],
  ro: ["Pe acest dispozitiv", "Preferințele contului", "Previzualizare text", "Note de teren", "Vrea cineva să iasă la plimbare înainte să plouă?"],
  el: ["Σε αυτή τη συσκευή", "Προτιμήσεις λογαριασμού", "Προεπισκόπηση ανάγνωσης", "Σημειώσεις πεδίου", "Πάμε μια βόλτα πριν πιάσει βροχή;"],
  hu: ["Ezen az eszközön", "Fiókbeállítások", "Olvasási előnézet", "Terepnapló", "Van kedve valakinek sétálni egyet az eső előtt?"],
  da: ["På denne enhed", "Kontoindstillinger", "Læseprøve", "Feltnoter", "Nogen, der har lyst til en gåtur, inden det regner?"],
  fi: ["Tällä laitteella", "Tilin asetukset", "Lukunäkymän esikatselu", "Kenttämuistiinpanoja", "Lähtisikö joku kävelylle ennen sadetta?"],
  nb: ["På denne enheten", "Kontoinnstillinger", "Leseprøve", "Feltnotater", "Noen som vil gå en tur før det begynner å regne?"],
  "zh-Hans": ["此设备", "账户偏好设置", "阅读预览", "田野笔记", "下雨前，有人想一起去散步吗？"],
  "zh-Hant": ["此裝置", "帳號偏好設定", "閱讀預覽", "田野筆記", "下雨前，有人想一起去散步嗎？"],
} satisfies Record<LanguagePreference, Words>;

export function appearanceWorkbenchCopy(language: LanguagePreference) {
  const [device, account, preview, byline, sample] = words[language];
  return { device, account, preview, byline, sample };
}
