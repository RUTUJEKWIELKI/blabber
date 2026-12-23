import type { LanguagePreference } from "../preferences";

type Words = readonly [string, string, string];
const copy = {
  en: ["Search spaces", "Your spaces", "Clear filters"],
  pl: ["Szukaj przestrzeni", "Twoje przestrzenie", "Wyczyść filtry"],
  de: ["Spaces durchsuchen", "Deine Spaces", "Filter zurücksetzen"],
  es: ["Buscar espacios", "Tus espacios", "Quitar filtros"],
  fr: ["Rechercher des espaces", "Tes espaces", "Effacer les filtres"],
  uk: ["Шукати простори", "Твої простори", "Очистити фільтри"],
  it: ["Cerca spazi", "I tuoi spazi", "Cancella filtri"],
  "pt-BR": ["Buscar espaços", "Seus espaços", "Limpar filtros"],
  nl: ["Ruimten zoeken", "Jouw ruimten", "Filters wissen"],
  cs: ["Hledat prostory", "Tvoje prostory", "Zrušit filtry"],
  sv: ["Sök bland utrymmen", "Dina utrymmen", "Rensa filter"],
  tr: ["Alan ara", "Alanların", "Filtreleri temizle"],
  ja: ["スペースを検索", "自分のスペース", "絞り込みを解除"],
  ko: ["스페이스 검색", "내 스페이스", "필터 지우기"],
  id: ["Cari ruang", "Ruangmu", "Hapus filter"],
  vi: ["Tìm không gian", "Không gian của bạn", "Xóa bộ lọc"],
  hu: ["Terek keresése", "Saját terek", "Szűrők törlése"],
  da: ["Søg efter rum", "Dine rum", "Ryd filtre"],
  fi: ["Hae tiloja", "Omat tilat", "Tyhjennä suodattimet"],
  nb: ["Søk etter rom", "Dine rom", "Tøm filtre"],
  ro: ["Caută spații", "Spațiile tale", "Șterge filtrele"],
  el: ["Αναζήτηση χώρων", "Οι χώροι σου", "Εκκαθάριση φίλτρων"],
  th: ["ค้นหาสเปซ", "สเปซของคุณ", "ล้างตัวกรอง"],
  hi: ["स्पेस खोजें", "आपके स्पेस", "फ़िल्टर हटाएँ"],
  "zh-Hans": ["搜索空间", "我的空间", "清除筛选"],
  "zh-Hant": ["搜尋空間", "我的空間", "清除篩選"],
} satisfies Record<LanguagePreference, Words>;

export function spaceDirectoryCopy(language: LanguagePreference) {
  const [search, yours, clear] = copy[language];
  return { search, yours, clear };
}
