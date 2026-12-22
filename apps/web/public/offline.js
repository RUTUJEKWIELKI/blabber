/* Offline page language picker (external so the SPA CSP can keep
   script-src 'self' without inline exceptions). MESSAGES is audited
   by scripts/check-i18n.mjs against the UI dictionaries. */
// Static offline page: pick the stored UI language, else the browser's.
var MESSAGES = {"pl": {"offline.title": "Offline — incommon", "offline.heading": "Jesteś offline", "offline.body": "Incommon nie mógł połączyć się z siecią. Sprawdź połączenie i spróbuj ponownie — szkice i ustawienia są zapisane na tym urządzeniu.", "common.tryAgain": "Spróbuj ponownie"}, "en": {"offline.title": "Offline — incommon", "offline.heading": "You are offline", "offline.body": "incommon could not reach the network. Check your connection, then try again — your drafts and settings are stored on this device.", "common.tryAgain": "Try again"}, "de": {"offline.title": "Offline — incommon", "offline.heading": "Du bist offline", "offline.body": "incommon konnte das Netzwerk nicht erreichen. Prüfe deine Verbindung und versuche es erneut — deine Entwürfe und Einstellungen sind auf diesem Gerät gespeichert.", "common.tryAgain": "Erneut versuchen"}, "es": {"offline.title": "Sin conexión — incommon", "offline.heading": "Estás sin conexión", "offline.body": "incommon no pudo conectarse a la red. Comprueba tu conexión e inténtalo de nuevo: tus borradores y ajustes están guardados en este dispositivo.", "common.tryAgain": "Inténtalo de nuevo"}, "fr": {"offline.title": "Hors ligne — incommon", "offline.heading": "Vous êtes hors ligne", "offline.body": "incommon n'a pas pu joindre le réseau. Vérifiez votre connexion, puis réessayez — vos brouillons et paramètres sont enregistrés sur cet appareil.", "common.tryAgain": "Réessayer"}, "uk": {"offline.title": "Офлайн — incommon", "offline.heading": "Ви офлайн", "offline.body": "incommon не зміг підключитися до мережі. Перевірте з'єднання й спробуйте ще раз — чернетки та налаштування збережено на цьому пристрої.", "common.tryAgain": "Спробувати ще раз"}};
var SUPPORTED = ["pl", "en", "de", "es", "fr", "uk"];
function pick() {
  try {
    var stored = localStorage.getItem("incommon:language");
    if (SUPPORTED.indexOf(stored) !== -1) return stored;
  } catch (e) {}
  var candidates = navigator.languages || [navigator.language || "en"];
  for (var i = 0; i < candidates.length; i++) {
    var primary = String(candidates[i]).toLowerCase().split("-")[0];
    if (SUPPORTED.indexOf(primary) !== -1) return primary;
  }
  return "en";
}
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
