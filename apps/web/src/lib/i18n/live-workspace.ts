import type { LanguagePreference } from "../preferences";

/** Route-specific labels, including locales whose historical live copy is partial. */
const labels = {
  en: ["Room directory", "Checks during this visit"],
  pl: ["Katalog pokoi", "Pomiary z tej wizyty"],
  de: ["Raumverzeichnis", "Messungen bei diesem Besuch"],
  es: ["Directorio de salas", "Comprobaciones de esta visita"],
  fr: ["Répertoire des salons", "Mesures de cette visite"],
  uk: ["Каталог кімнат", "Перевірки за цей візит"],
  it: ["Elenco delle stanze", "Controlli durante questa visita"],
  "pt-BR": ["Diretório de salas", "Verificações nesta visita"],
  nl: ["Kameroverzicht", "Controles tijdens dit bezoek"],
  cs: ["Přehled místností", "Kontroly během této návštěvy"],
  sv: ["Rumsöversikt", "Kontroller under besöket"],
  tr: ["Oda dizini", "Bu ziyaretteki kontroller"],
  ja: ["ルーム一覧", "今回のアクセス中の確認履歴"],
  ko: ["방 목록", "이번 방문의 점검 기록"],
  id: ["Daftar ruang", "Pemeriksaan pada kunjungan ini"],
  vi: ["Danh sách phòng", "Các lần kiểm tra trong lượt truy cập này"],
  th: ["รายชื่อห้อง", "การตรวจสอบในการเข้าชมครั้งนี้"],
  hi: ["कमरों की सूची", "इस बार की जाँचें"],
  ro: ["Lista sălilor", "Verificări în timpul acestei vizite"],
  el: ["Κατάλογος δωματίων", "Έλεγχοι κατά την επίσκεψη"],
  hu: ["Szobajegyzék", "Az aktuális látogatás ellenőrzései"],
  da: ["Rumoversigt", "Kontroller under dette besøg"],
  fi: ["Huoneluettelo", "Tämän käynnin tarkistukset"],
  nb: ["Romoversikt", "Kontroller under dette besøket"],
  "zh-Hans": ["房间目录", "本次访问的检查记录"],
  "zh-Hant": ["房間目錄", "本次造訪的檢查紀錄"],
} satisfies Record<LanguagePreference, readonly [string, string]>;

export function liveWorkspaceCopy(language: LanguagePreference) {
  const [rooms, checks] = labels[language];
  return { rooms, checks };
}
