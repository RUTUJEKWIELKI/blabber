import type { LanguagePreference } from "../preferences";

// Header and footer only need these two labels. Full comparison text belongs to the route chunk.
const headers = {
  "en": {
    "navLabel": "Compare",
    "title": "Compare platforms"
  },
  "pl": {
    "navLabel": "Porównaj",
    "title": "Porównanie platform"
  },
  "de": {
    "navLabel": "Vergleichen",
    "title": "Plattformen im Vergleich"
  },
  "es": {
    "navLabel": "Comparar",
    "title": "Comparación de plataformas"
  },
  "fr": {
    "navLabel": "Comparer",
    "title": "Comparaison des plateformes"
  },
  "uk": {
    "navLabel": "Порівняти",
    "title": "Порівняння платформ"
  },
  "it": {
    "navLabel": "Confronta",
    "title": "Confronto tra piattaforme"
  },
  "pt-BR": {
    "navLabel": "Comparar",
    "title": "Comparação de plataformas"
  },
  "nl": {
    "navLabel": "Vergelijken",
    "title": "Platforms vergelijken"
  },
  "cs": {
    "navLabel": "Porovnat",
    "title": "Porovnání platforem"
  },
  "sv": {
    "navLabel": "Jämför",
    "title": "Jämför plattformar"
  },
  "tr": {
    "navLabel": "Karşılaştır",
    "title": "Platformları karşılaştır"
  },
  "ja": {
    "navLabel": "比較",
    "title": "プラットフォームを比較"
  },
  "ko": {
    "navLabel": "비교",
    "title": "플랫폼 비교"
  },
  "id": {
    "navLabel": "Bandingkan",
    "title": "Perbandingan platform"
  },
  "vi": {
    "navLabel": "So sánh",
    "title": "So sánh các nền tảng"
  },
  "th": {
    "navLabel": "เปรียบเทียบ",
    "title": "เปรียบเทียบแพลตฟอร์ม"
  },
  "hi": {
    "navLabel": "तुलना करें",
    "title": "प्लैटफ़ॉर्म की तुलना"
  },
  "ro": {
    "navLabel": "Compară",
    "title": "Comparație între platforme"
  },
  "el": {
    "navLabel": "Σύγκριση",
    "title": "Σύγκριση πλατφορμών"
  },
  "hu": {
    "navLabel": "Összehasonlítás",
    "title": "Platformok összehasonlítása"
  },
  "da": {
    "navLabel": "Sammenlign",
    "title": "Sammenlign platforme"
  },
  "fi": {
    "navLabel": "Vertaa",
    "title": "Vertaile alustoja"
  },
  "nb": {
    "navLabel": "Sammenlign",
    "title": "Sammenlign plattformer"
  },
  "zh-Hans": {
    "navLabel": "比较",
    "title": "平台比较"
  },
  "zh-Hant": {
    "navLabel": "比較",
    "title": "平台比較"
  }
} satisfies Record<LanguagePreference, { navLabel: string; title: string }>;

export const compareHeading = (language: LanguagePreference) => headers[language];
