/* Offline page language picker (external so the SPA CSP can keep
   script-src 'self' without inline exceptions). MESSAGES is audited
   by scripts/check-i18n.mjs against the UI dictionaries. */
// Static offline page: pick the stored UI language, else the browser's.
var MESSAGES = {
  "pl": {
    "offline.title": "Offline — incommon",
    "offline.heading": "Jesteś offline",
    "offline.body": "Sprawdź połączenie z internetem i spróbuj ponownie.",
    "common.tryAgain": "Spróbuj ponownie"
  },
  "en": {
    "offline.title": "Offline — incommon",
    "offline.heading": "You are offline",
    "offline.body": "Check your internet connection, then try again.",
    "common.tryAgain": "Try again"
  },
  "de": {
    "offline.title": "Offline — incommon",
    "offline.heading": "Du bist offline",
    "offline.body": "Prüfe deine Internetverbindung und versuche es erneut.",
    "common.tryAgain": "Erneut versuchen"
  },
  "es": {
    "offline.title": "Sin conexión — incommon",
    "offline.heading": "Estás sin conexión",
    "offline.body": "Comprueba tu conexión a Internet y vuelve a intentarlo.",
    "common.tryAgain": "Inténtalo de nuevo"
  },
  "fr": {
    "offline.title": "Hors ligne — incommon",
    "offline.heading": "Vous êtes hors ligne",
    "offline.body": "Vérifiez votre connexion Internet, puis réessayez.",
    "common.tryAgain": "Réessayer"
  },
  "uk": {
    "offline.title": "Офлайн — incommon",
    "offline.heading": "Ви офлайн",
    "offline.body": "Перевірте з’єднання з інтернетом і спробуйте ще раз.",
    "common.tryAgain": "Спробувати ще раз"
  },
  "it": {
    "offline.title": "Sei offline | incommon",
    "offline.heading": "Sei offline",
    "offline.body": "Controlla la connessione a Internet e riprova.",
    "common.tryAgain": "Riprova"
  },
  "pt-BR": {
    "offline.title": "Você está offline | incommon",
    "offline.heading": "Você está offline",
    "offline.body": "Verifique sua conexão com a internet e tente novamente.",
    "common.tryAgain": "Tentar novamente"
  },
  "nl": {
    "offline.title": "Je bent offline | incommon",
    "offline.heading": "Je bent offline",
    "offline.body": "Controleer je internetverbinding en probeer het opnieuw.",
    "common.tryAgain": "Opnieuw proberen"
  },
  "cs": {
    "offline.title": "Jste offline | incommon",
    "offline.heading": "Jste offline",
    "offline.body": "Zkontrolujte připojení k internetu a zkuste to znovu.",
    "common.tryAgain": "Zkusit znovu"
  },
  "sv": {
    "offline.title": "Du är offline | incommon",
    "offline.heading": "Du är offline",
    "offline.body": "Kontrollera din internetanslutning och försök igen.",
    "common.tryAgain": "Försök igen"
  },
  "tr": {
    "offline.title": "Çevrimdışısın | incommon",
    "offline.heading": "Çevrimdışısın",
    "offline.body": "İnternet bağlantını kontrol edip tekrar dene.",
    "common.tryAgain": "Tekrar dene"
  },
  "ja": {
    "offline.title": "オフラインです | incommon",
    "offline.heading": "オフラインです",
    "offline.body": "インターネット接続を確認して、もう一度お試しください。",
    "common.tryAgain": "再試行"
  },
  "ko": {
    "offline.title": "오프라인 상태입니다 | incommon",
    "offline.heading": "오프라인 상태입니다",
    "offline.body": "인터넷 연결을 확인한 후 다시 시도하세요.",
    "common.tryAgain": "다시 시도"
  },
  "id": {
    "offline.title": "Anda sedang offline | incommon",
    "offline.heading": "Anda sedang offline",
    "offline.body": "Periksa koneksi internet Anda, lalu coba lagi.",
    "common.tryAgain": "Coba lagi"
  },
  "vi": {
    "offline.title": "Bạn đang ngoại tuyến | incommon",
    "offline.heading": "Bạn đang ngoại tuyến",
    "offline.body": "Hãy kiểm tra kết nối Internet rồi thử lại.",
    "common.tryAgain": "Thử lại"
  },
  "th": {
    "offline.title": "คุณออฟไลน์อยู่ | incommon",
    "offline.heading": "คุณออฟไลน์อยู่",
    "offline.body": "ตรวจสอบการเชื่อมต่ออินเทอร์เน็ตแล้วลองอีกครั้ง",
    "common.tryAgain": "ลองอีกครั้ง"
  },
  "hi": {
    "offline.title": "आप ऑफ़लाइन हैं | incommon",
    "offline.heading": "आप ऑफ़लाइन हैं",
    "offline.body": "अपना इंटरनेट कनेक्शन जाँचें और फिर से कोशिश करें।",
    "common.tryAgain": "फिर कोशिश करें"
  },
  "ro": {
    "offline.title": "Nu ai conexiune la internet | incommon",
    "offline.heading": "Nu ai conexiune la internet",
    "offline.body": "Verifică-ți conexiunea la internet și încearcă din nou.",
    "common.tryAgain": "Încearcă din nou"
  },
  "el": {
    "offline.title": "Είσαι εκτός σύνδεσης | incommon",
    "offline.heading": "Είσαι εκτός σύνδεσης",
    "offline.body": "Έλεγξε τη σύνδεσή σου στο διαδίκτυο και δοκίμασε ξανά.",
    "common.tryAgain": "Δοκίμασε ξανά"
  },
  "hu": {
    "offline.title": "Nincs internetkapcsolat | incommon",
    "offline.heading": "Nincs internetkapcsolat",
    "offline.body": "Ellenőrizd az internetkapcsolatot, majd próbáld újra.",
    "common.tryAgain": "Próbáld újra"
  },
  "da": {
    "offline.title": "Du er offline | incommon",
    "offline.heading": "Du er offline",
    "offline.body": "Tjek din internetforbindelse, og prøv igen.",
    "common.tryAgain": "Prøv igen"
  },
  "fi": {
    "offline.title": "Olet offline-tilassa | incommon",
    "offline.heading": "Olet offline-tilassa",
    "offline.body": "Tarkista internetyhteytesi ja yritä uudelleen.",
    "common.tryAgain": "Yritä uudelleen"
  },
  "nb": {
    "offline.title": "Du er frakoblet | incommon",
    "offline.heading": "Du er frakoblet",
    "offline.body": "Sjekk internettilkoblingen og prøv igjen.",
    "common.tryAgain": "Prøv igjen"
  },
  "zh-Hans": {
    "offline.title": "当前处于离线状态 | incommon",
    "offline.heading": "当前处于离线状态",
    "offline.body": "请检查网络连接，然后重试。",
    "common.tryAgain": "重试"
  },
  "zh-Hant": {
    "offline.title": "目前處於離線狀態 | incommon",
    "offline.heading": "目前處於離線狀態",
    "offline.body": "請檢查網路連線，然後再試一次。",
    "common.tryAgain": "再試一次"
  }
};
function matchTag(tag) {
  var parts = String(tag).toLowerCase().split("-");
  if (parts[0] === "pt") return "pt-BR";
  if (parts[0] === "no") return "nb";
  if (parts[0] === "zh") return ["hant", "hk", "mo", "tw"].indexOf(parts[1]) >= 0 ? "zh-Hant" : "zh-Hans";
  return Object.prototype.hasOwnProperty.call(MESSAGES, parts[0]) ? parts[0] : null;
}
function pick() {
  try {
    var stored = localStorage.getItem("incommon:language");
    if (Object.prototype.hasOwnProperty.call(MESSAGES, stored)) return stored;
  } catch (e) {}
  var candidates = navigator.languages || [navigator.language || "en"];
  for (var i = 0; i < candidates.length; i++) {
    var locale = matchTag(candidates[i]);
    if (locale) return locale;
  }
  return "en";
}
try {
  var appearance = localStorage.getItem("vite-ui-theme");
  if (appearance === "light" || appearance === "dark") document.documentElement.dataset.theme = appearance;
} catch (e) {}
var lang = pick();
var messages = MESSAGES[lang];
document.documentElement.lang = lang;
document.title = messages["offline.title"];
document.getElementById("offline-heading").textContent = messages["offline.heading"];
document.getElementById("offline-body").textContent = messages["offline.body"];
document.getElementById("offline-retry").textContent = messages["common.tryAgain"];
document.getElementById("offline-retry").addEventListener("click", function () {
  window.location.reload();
});
