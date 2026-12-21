import type { LanguagePreference } from "../preferences";

type ArchiveLabels = {
  bookmarkSearch: string;
  draftSearch: string;
  noBookmarks: string;
  noDrafts: string;
  clear: string;
};

// Kept with the archive tools so these translations also ship reliably in
// the smaller entry locales, without loading the complete app dictionary.
const messages = {
  en: ["Search bookmarks", "Search local drafts", "No bookmarks match your search", "No drafts match your search", "Clear search"],
  pl: ["Szukaj w zakładkach", "Szukaj w lokalnych szkicach", "Żadna zakładka nie pasuje do wyszukiwania", "Żaden szkic nie pasuje do wyszukiwania", "Wyczyść wyszukiwanie"],
  de: ["Lesezeichen durchsuchen", "Lokale Entwürfe durchsuchen", "Keine passenden Lesezeichen gefunden", "Keine passenden Entwürfe gefunden", "Suche leeren"],
  es: ["Buscar en marcadores", "Buscar en borradores locales", "Ningún marcador coincide con tu búsqueda", "Ningún borrador coincide con tu búsqueda", "Borrar búsqueda"],
  fr: ["Rechercher dans les favoris", "Rechercher dans les brouillons locaux", "Aucun favori ne correspond à votre recherche", "Aucun brouillon ne correspond à votre recherche", "Effacer la recherche"],
  uk: ["Пошук у закладках", "Пошук у локальних чернетках", "Не знайдено закладок за вашим запитом", "Не знайдено чернеток за вашим запитом", "Очистити пошук"],
  it: ["Cerca nei segnalibri", "Cerca nelle bozze locali", "Nessun segnalibro corrisponde alla ricerca", "Nessuna bozza corrisponde alla ricerca", "Cancella ricerca"],
  "pt-BR": ["Buscar nos itens salvos", "Buscar nos rascunhos locais", "Nenhum item salvo corresponde à busca", "Nenhum rascunho corresponde à busca", "Limpar busca"],
  nl: ["Zoek in bladwijzers", "Zoek in lokale concepten", "Geen bladwijzers gevonden voor je zoekopdracht", "Geen concepten gevonden voor je zoekopdracht", "Zoekopdracht wissen"],
  cs: ["Hledat v záložkách", "Hledat v místních konceptech", "Hledání neodpovídají žádné záložky", "Hledání neodpovídají žádné koncepty", "Vymazat hledání"],
  sv: ["Sök bland bokmärken", "Sök bland lokala utkast", "Inga bokmärken matchar din sökning", "Inga utkast matchar din sökning", "Rensa sökning"],
  tr: ["Yer işaretlerinde ara", "Yerel taslaklarda ara", "Aramanıza uyan yer işareti yok", "Aramanıza uyan taslak yok", "Aramayı temizle"],
  ja: ["ブックマークを検索", "端末内の下書きを検索", "検索条件に一致するブックマークがありません", "検索条件に一致する下書きがありません", "検索をクリア"],
  ko: ["북마크 검색", "이 기기의 임시 저장 글 검색", "검색어와 일치하는 북마크가 없습니다", "검색어와 일치하는 임시 저장 글이 없습니다", "검색어 지우기"],
  id: ["Cari di markah", "Cari di draf lokal", "Tidak ada markah yang cocok dengan pencarian", "Tidak ada draf yang cocok dengan pencarian", "Hapus pencarian"],
  vi: ["Tìm trong mục đã lưu", "Tìm trong bản nháp trên thiết bị", "Không có mục đã lưu nào phù hợp với tìm kiếm", "Không có bản nháp nào phù hợp với tìm kiếm", "Xóa tìm kiếm"],
  th: ["ค้นหาในบุ๊กมาร์ก", "ค้นหาฉบับร่างในอุปกรณ์นี้", "ไม่พบบุ๊กมาร์กที่ตรงกับการค้นหา", "ไม่พบฉบับร่างที่ตรงกับการค้นหา", "ล้างการค้นหา"],
  hi: ["बुकमार्क में खोजें", "इस डिवाइस के ड्राफ़्ट में खोजें", "आपकी खोज से कोई बुकमार्क नहीं मिला", "आपकी खोज से कोई ड्राफ़्ट नहीं मिला", "खोज साफ़ करें"],
  ro: ["Caută în marcaje", "Caută în schițele locale", "Niciun marcaj nu corespunde căutării", "Nicio schiță nu corespunde căutării", "Șterge căutarea"],
  el: ["Αναζήτηση σελιδοδεικτών", "Αναζήτηση στα τοπικά πρόχειρα", "Δεν βρέθηκαν σελιδοδείκτες για την αναζήτησή σας", "Δεν βρέθηκαν πρόχειρα για την αναζήτησή σας", "Εκκαθάριση αναζήτησης"],
  hu: ["Keresés a könyvjelzők között", "Keresés a helyi piszkozatok között", "Nincs a keresésnek megfelelő könyvjelző", "Nincs a keresésnek megfelelő piszkozat", "Keresés törlése"],
  da: ["Søg i bogmærker", "Søg i lokale kladder", "Ingen bogmærker matcher din søgning", "Ingen kladder matcher din søgning", "Ryd søgning"],
  fi: ["Hae kirjanmerkeistä", "Hae laitteen luonnoksista", "Mikään kirjanmerkki ei vastaa hakuasi", "Mikään luonnos ei vastaa hakuasi", "Tyhjennä haku"],
  nb: ["Søk i bokmerker", "Søk i lokale utkast", "Ingen bokmerker samsvarer med søket ditt", "Ingen utkast samsvarer med søket ditt", "Tøm søket"],
  "zh-Hans": ["搜索书签", "搜索本地草稿", "未找到匹配的书签", "未找到匹配的草稿", "清除搜索"],
  "zh-Hant": ["搜尋書籤", "搜尋本機草稿", "找不到符合的書籤", "找不到符合的草稿", "清除搜尋"],
} satisfies Record<LanguagePreference, readonly [string, string, string, string, string]>;

export function archiveLabels(language: LanguagePreference): ArchiveLabels {
  const [bookmarkSearch, draftSearch, noBookmarks, noDrafts, clear] = messages[language];
  return { bookmarkSearch, draftSearch, noBookmarks, noDrafts, clear };
}
