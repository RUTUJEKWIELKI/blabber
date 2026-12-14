/**
 * Server-side i18n for the public share/embed/feed surfaces.
 *
 * Language negotiation: an explicit `?lang=` query parameter wins, then
 * the `Accept-Language` header (q-values respected, prefix matching),
 * then English. Only the strings these routes render live here; the web
 * app has its own full dictionary. See docs/i18n.md.
 */

export const SUPPORTED_LANGUAGES = ["pl", "en", "de", "es", "fr", "uk"] as const;
export type SupportedLanguage = (typeof SUPPORTED_LANGUAGES)[number];

const en = {
  "tagline": "Short posts. Real conversations.",
  "description": "A calm microblog: short posts, replies, likes, bookmarks, notifications, hashtags, and follows.",
  "homeBody": "{tagline} Open incommon to read and write short posts.",
  "openIn": "Open in incommon",
  "openPost": "Open post",
  "viewProfile": "View {name}'s profile",
  "profileOf": "{name}'s profile",
  "onIncommon": "{name} on incommon",
  "onIncommonHandle": "{name} ({handle}) on incommon",
  "notFoundTitle": "Not found · incommon",
  "postNotFound": "This post does not exist or was deleted.",
  "profileNotFound": "This profile does not exist.",
  "tagNotFound": "This tag does not exist.",
  "edited": "Edited",
  "poll": "Poll",
  "pollResults": "Poll results",
  "pollEnds": "Ends {date}",
  "pollEnded": "Poll ended {date}",
  "exploreTitle": "Explore · incommon",
  "exploreDescription": "Discover public posts and people on incommon. {tagline}",
  "exploreBody": "Explore public posts and people on incommon.",
  "taggedPosts": "Public posts tagged #{tag} on incommon.",
  "postsBy": "Posts by {name} on incommon.",
  "postBy": "Post by {name}",
  "profileStats": "{name} ({handle}) on incommon — {posts}, {followers}.",
  "embedTitle": "incommon embed",
  "postOnIncommon": "Post on incommon",
  "profileOnIncommon": "Profile on incommon",
  "errorNotFound": "Not found",
  "errorPostNotFound": "Post not found",
  "errorProfileNotFound": "Profile not found",
  "errorOnlyJson": "Only format=json is supported",
  "errorUnknownUrl": "Unknown or unsupported URL",
  "errorMissingUrl": "Missing url",
  "errorUrlNotAllowed": "URL not allowed",
  "errorUpstreamRedirect": "Upstream redirect without Location",
  "errorTooManyRedirects": "Too many redirects",
  "errorUpstreamRedirectInvalid": "Upstream redirect is invalid",
  "errorUpstreamFailed": "Upstream fetch failed",
  "errorUpstreamNotHtml": "Upstream is not HTML",
  "errorUpstreamTimeout": "Upstream fetch timed out",
  "errorAuthInternal": "Internal authentication error",
  "newDeviceSubject": "New sign-in to your incommon account",
  "newDeviceBody": "Hi {name},\n\nYour incommon account was just signed in from a device we have not seen before.\nDevice: {device}\nIP: {ip}\n\nIf this was not you, change your password and revoke other sessions in Settings.",
  "newDeviceUnknown": "unknown",
  "likes.one": "{count} like",
  "likes.few": "{count} likes",
  "likes.many": "{count} likes",
  "likes.other": "{count} likes",
  "replies.one": "{count} reply",
  "replies.few": "{count} replies",
  "replies.many": "{count} replies",
  "replies.other": "{count} replies",
  "posts.one": "{count} post",
  "posts.few": "{count} posts",
  "posts.many": "{count} posts",
  "posts.other": "{count} posts",
  "followers.one": "{count} follower",
  "followers.few": "{count} followers",
  "followers.many": "{count} followers",
  "followers.other": "{count} followers",
  "following.one": "{count} following",
  "following.few": "{count} following",
  "following.many": "{count} following",
  "following.other": "{count} following",
  "votes.one": "{count} vote",
  "votes.few": "{count} votes",
  "votes.many": "{count} votes",
  "votes.other": "{count} votes",
} as const;

export type ServerMessageKey = keyof typeof en;
type PluralKey = {
  [K in ServerMessageKey]: K extends `${infer Base}.one` ? Base : never;
}[ServerMessageKey];
export type ServerTranslateKey = ServerMessageKey | PluralKey;

const dictionaries: Record<SupportedLanguage, Record<ServerMessageKey, string>> = {
  en,
  pl: {
    "tagline": "Krótkie wpisy. Prawdziwe rozmowy.",
    "description": "Spokojny mikroblog: krótkie wpisy, odpowiedzi, polubienia, zakładki, powiadomienia, hashtagi i obserwowanie.",
    "homeBody": "{tagline} Otwórz incommon, aby czytać i pisać krótkie wpisy.",
    "openIn": "Otwórz w incommon",
    "openPost": "Otwórz wpis",
    "viewProfile": "Zobacz profil: {name}",
    "profileOf": "Profil: {name}",
    "onIncommon": "{name} w incommon",
    "onIncommonHandle": "{name} ({handle}) w incommon",
    "notFoundTitle": "Nie znaleziono · incommon",
    "postNotFound": "Ten wpis nie istnieje albo został usunięty.",
    "profileNotFound": "Ten profil nie istnieje.",
    "tagNotFound": "Ten hashtag nie istnieje.",
    "edited": "Edytowano",
    "poll": "Ankieta",
    "pollResults": "Wyniki ankiety",
    "pollEnds": "Kończy się {date}",
    "pollEnded": "Ankieta zakończona {date}",
    "exploreTitle": "Odkrywaj · incommon",
    "exploreDescription": "Odkrywaj publiczne wpisy i ludzi w incommon. {tagline}",
    "exploreBody": "Odkrywaj publiczne wpisy i ludzi w incommon.",
    "taggedPosts": "Publiczne wpisy z hashtagiem #{tag} w incommon.",
    "postsBy": "Wpisy: {name} w incommon.",
    "postBy": "Wpis: {name}",
    "profileStats": "{name} ({handle}) w incommon — {posts}, {followers}.",
    "embedTitle": "Osadzenie incommon",
    "postOnIncommon": "Wpis w incommon",
    "profileOnIncommon": "Profil w incommon",
    "errorNotFound": "Nie znaleziono",
    "errorPostNotFound": "Nie znaleziono wpisu",
    "errorProfileNotFound": "Nie znaleziono profilu",
    "errorOnlyJson": "Obsługiwany jest tylko format=json",
    "errorUnknownUrl": "Nieznany lub nieobsługiwany URL",
    "errorMissingUrl": "Brak parametru url",
    "errorUrlNotAllowed": "URL niedozwolony",
    "errorUpstreamRedirect": "Przekierowanie bez nagłówka Location",
    "errorTooManyRedirects": "Zbyt wiele przekierowań",
    "errorUpstreamRedirectInvalid": "Nieprawidłowe przekierowanie",
    "errorUpstreamFailed": "Nie udało się pobrać strony",
    "errorUpstreamNotHtml": "Odpowiedź nie jest HTML",
    "errorUpstreamTimeout": "Przekroczono czas pobierania",
    "errorAuthInternal": "Wewnętrzny błąd uwierzytelniania",
    "newDeviceSubject": "Nowe logowanie na Twoje konto incommon",
    "newDeviceBody": "Cześć {name},\n\nWłaśnie zalogowano się na Twoje konto incommon z urządzenia, którego wcześniej nie widzieliśmy.\nUrządzenie: {device}\nIP: {ip}\n\nJeśli to nie Ty, zmień hasło i odwołaj pozostałe sesje w Ustawieniach.",
    "newDeviceUnknown": "nieznane",
    "likes.one": "{count} polubienie",
    "likes.few": "{count} polubienia",
    "likes.many": "{count} polubień",
    "likes.other": "{count} polubienia",
    "replies.one": "{count} odpowiedź",
    "replies.few": "{count} odpowiedzi",
    "replies.many": "{count} odpowiedzi",
    "replies.other": "{count} odpowiedzi",
    "posts.one": "{count} wpis",
    "posts.few": "{count} wpisy",
    "posts.many": "{count} wpisów",
    "posts.other": "{count} wpisu",
    "followers.one": "{count} obserwujący",
    "followers.few": "{count} obserwujących",
    "followers.many": "{count} obserwujących",
    "followers.other": "{count} obserwującego",
    "following.one": "{count} obserwowanych",
    "following.few": "{count} obserwowanych",
    "following.many": "{count} obserwowanych",
    "following.other": "{count} obserwowanych",
    "votes.one": "{count} głos",
    "votes.few": "{count} głosy",
    "votes.many": "{count} głosów",
    "votes.other": "{count} głosu",
  },
  de: {
    "tagline": "Kurze Beiträge. Echte Gespräche.",
    "description": "Ein ruhiges Mikroblog: kurze Beiträge, Antworten, Likes, Lesezeichen, Benachrichtigungen, Hashtags und Follows.",
    "homeBody": "{tagline} Öffne incommon, um kurze Beiträge zu lesen und zu schreiben.",
    "openIn": "In incommon öffnen",
    "openPost": "Beitrag öffnen",
    "viewProfile": "Profil von {name} ansehen",
    "profileOf": "Profil von {name}",
    "onIncommon": "{name} auf incommon",
    "onIncommonHandle": "{name} ({handle}) auf incommon",
    "notFoundTitle": "Nicht gefunden · incommon",
    "postNotFound": "Dieser Beitrag existiert nicht oder wurde gelöscht.",
    "profileNotFound": "Dieses Profil existiert nicht.",
    "tagNotFound": "Dieser Hashtag existiert nicht.",
    "edited": "Bearbeitet",
    "poll": "Umfrage",
    "pollResults": "Umfrageergebnisse",
    "pollEnds": "Endet am {date}",
    "pollEnded": "Umfrage beendet am {date}",
    "exploreTitle": "Entdecken · incommon",
    "exploreDescription": "Entdecke öffentliche Beiträge und Personen auf incommon. {tagline}",
    "exploreBody": "Entdecke öffentliche Beiträge und Personen auf incommon.",
    "taggedPosts": "Öffentliche Beiträge mit #{tag} auf incommon.",
    "postsBy": "Beiträge von {name} auf incommon.",
    "postBy": "Beitrag von {name}",
    "profileStats": "{name} ({handle}) auf incommon — {posts}, {followers}.",
    "embedTitle": "incommon-Einbettung",
    "postOnIncommon": "Beitrag auf incommon",
    "profileOnIncommon": "Profil auf incommon",
    "errorNotFound": "Nicht gefunden",
    "errorPostNotFound": "Beitrag nicht gefunden",
    "errorProfileNotFound": "Profil nicht gefunden",
    "errorOnlyJson": "Nur format=json wird unterstützt",
    "errorUnknownUrl": "Unbekannte oder nicht unterstützte URL",
    "errorMissingUrl": "Parameter url fehlt",
    "errorUrlNotAllowed": "URL nicht erlaubt",
    "errorUpstreamRedirect": "Weiterleitung ohne Location-Header",
    "errorTooManyRedirects": "Zu viele Weiterleitungen",
    "errorUpstreamRedirectInvalid": "Ungültige Weiterleitung",
    "errorUpstreamFailed": "Abruf fehlgeschlagen",
    "errorUpstreamNotHtml": "Antwort ist kein HTML",
    "errorUpstreamTimeout": "Zeitüberschreitung beim Abruf",
    "errorAuthInternal": "Interner Authentifizierungsfehler",
    "newDeviceSubject": "Neue Anmeldung bei deinem incommon-Konto",
    "newDeviceBody": "Hallo {name},\n\nBei deinem incommon-Konto wurde sich gerade von einem Gerät angemeldet, das wir noch nicht gesehen haben.\nGerät: {device}\nIP: {ip}\n\nWenn das nicht du warst, ändere dein Passwort und widerrufe andere Sitzungen in den Einstellungen.",
    "newDeviceUnknown": "unbekannt",
    "likes.one": "{count} Like",
    "likes.few": "{count} Likes",
    "likes.many": "{count} Likes",
    "likes.other": "{count} Likes",
    "replies.one": "{count} Antwort",
    "replies.few": "{count} Antworten",
    "replies.many": "{count} Antworten",
    "replies.other": "{count} Antworten",
    "posts.one": "{count} Beitrag",
    "posts.few": "{count} Beiträge",
    "posts.many": "{count} Beiträge",
    "posts.other": "{count} Beiträge",
    "followers.one": "{count} Follower",
    "followers.few": "{count} Follower",
    "followers.many": "{count} Follower",
    "followers.other": "{count} Follower",
    "following.one": "{count} gefolgt",
    "following.few": "{count} gefolgt",
    "following.many": "{count} gefolgt",
    "following.other": "{count} gefolgt",
    "votes.one": "{count} Stimme",
    "votes.few": "{count} Stimmen",
    "votes.many": "{count} Stimmen",
    "votes.other": "{count} Stimmen",
  },
  es: {
    "tagline": "Publicaciones cortas. Conversaciones reales.",
    "description": "Un microblog tranquilo: publicaciones cortas, respuestas, me gusta, marcadores, notificaciones, hashtags y seguidores.",
    "homeBody": "{tagline} Abre incommon para leer y escribir publicaciones cortas.",
    "openIn": "Abrir en incommon",
    "openPost": "Abrir publicación",
    "viewProfile": "Ver el perfil de {name}",
    "profileOf": "Perfil de {name}",
    "onIncommon": "{name} en incommon",
    "onIncommonHandle": "{name} ({handle}) en incommon",
    "notFoundTitle": "No encontrado · incommon",
    "postNotFound": "Esta publicación no existe o fue eliminada.",
    "profileNotFound": "Este perfil no existe.",
    "tagNotFound": "Este hashtag no existe.",
    "edited": "Editado",
    "poll": "Encuesta",
    "pollResults": "Resultados de la encuesta",
    "pollEnds": "Termina el {date}",
    "pollEnded": "Encuesta finalizada el {date}",
    "exploreTitle": "Explorar · incommon",
    "exploreDescription": "Descubre publicaciones públicas y personas en incommon. {tagline}",
    "exploreBody": "Explora publicaciones públicas y personas en incommon.",
    "taggedPosts": "Publicaciones públicas con #{tag} en incommon.",
    "postsBy": "Publicaciones de {name} en incommon.",
    "postBy": "Publicación de {name}",
    "profileStats": "{name} ({handle}) en incommon — {posts}, {followers}.",
    "embedTitle": "Inserción de incommon",
    "postOnIncommon": "Publicación en incommon",
    "profileOnIncommon": "Perfil en incommon",
    "errorNotFound": "No encontrado",
    "errorPostNotFound": "Publicación no encontrada",
    "errorProfileNotFound": "Perfil no encontrado",
    "errorOnlyJson": "Solo se admite format=json",
    "errorUnknownUrl": "URL desconocida o no admitida",
    "errorMissingUrl": "Falta el parámetro url",
    "errorUrlNotAllowed": "URL no permitida",
    "errorUpstreamRedirect": "Redirección sin encabezado Location",
    "errorTooManyRedirects": "Demasiadas redirecciones",
    "errorUpstreamRedirectInvalid": "Redirección no válida",
    "errorUpstreamFailed": "No se pudo obtener la página",
    "errorUpstreamNotHtml": "La respuesta no es HTML",
    "errorUpstreamTimeout": "Tiempo de espera agotado",
    "errorAuthInternal": "Error interno de autenticación",
    "newDeviceSubject": "Nuevo inicio de sesión en tu cuenta de incommon",
    "newDeviceBody": "Hola {name}:\n\nSe acaba de iniciar sesión en tu cuenta de incommon desde un dispositivo que no habíamos visto antes.\nDispositivo: {device}\nIP: {ip}\n\nSi no has sido tú, cambia tu contraseña y revoca las demás sesiones en Ajustes.",
    "newDeviceUnknown": "desconocido",
    "likes.one": "{count} me gusta",
    "likes.few": "{count} me gusta",
    "likes.many": "{count} me gusta",
    "likes.other": "{count} me gusta",
    "replies.one": "{count} respuesta",
    "replies.few": "{count} respuestas",
    "replies.many": "{count} respuestas",
    "replies.other": "{count} respuestas",
    "posts.one": "{count} publicación",
    "posts.few": "{count} publicaciones",
    "posts.many": "{count} publicaciones",
    "posts.other": "{count} publicaciones",
    "followers.one": "{count} seguidor",
    "followers.few": "{count} seguidores",
    "followers.many": "{count} seguidores",
    "followers.other": "{count} seguidores",
    "following.one": "{count} siguiendo",
    "following.few": "{count} siguiendo",
    "following.many": "{count} siguiendo",
    "following.other": "{count} siguiendo",
    "votes.one": "{count} voto",
    "votes.few": "{count} votos",
    "votes.many": "{count} votos",
    "votes.other": "{count} votos",
  },
  fr: {
    "tagline": "Publications courtes. Vraies conversations.",
    "description": "Un microblog calme : publications courtes, réponses, mentions J'aime, favoris, notifications, hashtags et abonnements.",
    "homeBody": "{tagline} Ouvre incommon pour lire et écrire de courtes publications.",
    "openIn": "Ouvrir dans incommon",
    "openPost": "Ouvrir la publication",
    "viewProfile": "Voir le profil de {name}",
    "profileOf": "Profil de {name}",
    "onIncommon": "{name} sur incommon",
    "onIncommonHandle": "{name} ({handle}) sur incommon",
    "notFoundTitle": "Introuvable · incommon",
    "postNotFound": "Cette publication n'existe pas ou a été supprimée.",
    "profileNotFound": "Ce profil n'existe pas.",
    "tagNotFound": "Ce hashtag n'existe pas.",
    "edited": "Modifié",
    "poll": "Sondage",
    "pollResults": "Résultats du sondage",
    "pollEnds": "Se termine le {date}",
    "pollEnded": "Sondage terminé le {date}",
    "exploreTitle": "Explorer · incommon",
    "exploreDescription": "Découvre des publications publiques et des personnes sur incommon. {tagline}",
    "exploreBody": "Explore les publications publiques et les personnes sur incommon.",
    "taggedPosts": "Publications publiques avec #{tag} sur incommon.",
    "postsBy": "Publications de {name} sur incommon.",
    "postBy": "Publication de {name}",
    "profileStats": "{name} ({handle}) sur incommon — {posts}, {followers}.",
    "embedTitle": "Intégration incommon",
    "postOnIncommon": "Publication sur incommon",
    "profileOnIncommon": "Profil sur incommon",
    "errorNotFound": "Introuvable",
    "errorPostNotFound": "Publication introuvable",
    "errorProfileNotFound": "Profil introuvable",
    "errorOnlyJson": "Seul format=json est pris en charge",
    "errorUnknownUrl": "URL inconnue ou non prise en charge",
    "errorMissingUrl": "Paramètre url manquant",
    "errorUrlNotAllowed": "URL non autorisée",
    "errorUpstreamRedirect": "Redirection sans en-tête Location",
    "errorTooManyRedirects": "Trop de redirections",
    "errorUpstreamRedirectInvalid": "Redirection invalide",
    "errorUpstreamFailed": "Échec de la récupération",
    "errorUpstreamNotHtml": "La réponse n'est pas du HTML",
    "errorUpstreamTimeout": "Délai de récupération dépassé",
    "errorAuthInternal": "Erreur d'authentification interne",
    "newDeviceSubject": "Nouvelle connexion à votre compte incommon",
    "newDeviceBody": "Bonjour {name},\n\nUne connexion à votre compte incommon vient d'avoir lieu depuis un appareil que nous n'avions jamais vu.\nAppareil : {device}\nIP : {ip}\n\nSi ce n'était pas vous, changez votre mot de passe et révoquez les autres sessions dans les Paramètres.",
    "newDeviceUnknown": "inconnu",
    "likes.one": "{count} mention J'aime",
    "likes.few": "{count} mentions J'aime",
    "likes.many": "{count} mentions J'aime",
    "likes.other": "{count} mentions J'aime",
    "replies.one": "{count} réponse",
    "replies.few": "{count} réponses",
    "replies.many": "{count} réponses",
    "replies.other": "{count} réponses",
    "posts.one": "{count} publication",
    "posts.few": "{count} publications",
    "posts.many": "{count} publications",
    "posts.other": "{count} publications",
    "followers.one": "{count} abonné",
    "followers.few": "{count} abonnés",
    "followers.many": "{count} abonnés",
    "followers.other": "{count} abonnés",
    "following.one": "{count} abonnements",
    "following.few": "{count} abonnements",
    "following.many": "{count} abonnements",
    "following.other": "{count} abonnements",
    "votes.one": "{count} vote",
    "votes.few": "{count} votes",
    "votes.many": "{count} votes",
    "votes.other": "{count} votes",
  },
  uk: {
    "tagline": "Короткі дописи. Справжні розмови.",
    "description": "Спокійний мікроблог: короткі дописи, відповіді, вподобайки, закладки, сповіщення, хештеги та відстеження.",
    "homeBody": "{tagline} Відкрий incommon, щоб читати й писати короткі дописи.",
    "openIn": "Відкрити в incommon",
    "openPost": "Відкрити допис",
    "viewProfile": "Переглянути профіль: {name}",
    "profileOf": "Профіль: {name}",
    "onIncommon": "{name} в incommon",
    "onIncommonHandle": "{name} ({handle}) в incommon",
    "notFoundTitle": "Не знайдено · incommon",
    "postNotFound": "Цей допис не існує або був видалений.",
    "profileNotFound": "Цей профіль не існує.",
    "tagNotFound": "Цей хештег не існує.",
    "edited": "Відредаговано",
    "poll": "Опитування",
    "pollResults": "Результати опитування",
    "pollEnds": "Завершується {date}",
    "pollEnded": "Опитування завершено {date}",
    "exploreTitle": "Досліджуй · incommon",
    "exploreDescription": "Відкривай публічні дописи й людей в incommon. {tagline}",
    "exploreBody": "Досліджуй публічні дописи й людей в incommon.",
    "taggedPosts": "Публічні дописи з хештегом #{tag} в incommon.",
    "postsBy": "Дописи: {name} в incommon.",
    "postBy": "Допис: {name}",
    "profileStats": "{name} ({handle}) в incommon — {posts}, {followers}.",
    "embedTitle": "Вбудовування incommon",
    "postOnIncommon": "Допис в incommon",
    "profileOnIncommon": "Профіль в incommon",
    "errorNotFound": "Не знайдено",
    "errorPostNotFound": "Допис не знайдено",
    "errorProfileNotFound": "Профіль не знайдено",
    "errorOnlyJson": "Підтримується лише format=json",
    "errorUnknownUrl": "Невідома або непідтримувана URL-адреса",
    "errorMissingUrl": "Немає параметра url",
    "errorUrlNotAllowed": "URL-адреса не дозволена",
    "errorUpstreamRedirect": "Перенаправлення без заголовка Location",
    "errorTooManyRedirects": "Забагато перенаправлень",
    "errorUpstreamRedirectInvalid": "Неприпустиме перенаправлення",
    "errorUpstreamFailed": "Не вдалося отримати сторінку",
    "errorUpstreamNotHtml": "Відповідь не є HTML",
    "errorUpstreamTimeout": "Час очікування отримання вичерпано",
    "errorAuthInternal": "Внутрішня помилка автентифікації",
    "newDeviceSubject": "Новий вхід у ваш обліковий запис incommon",
    "newDeviceBody": "Вітаємо, {name}!\n\nЩойно відбувся вхід у ваш обліковий запис incommon із пристрою, якого ми раніше не бачили.\nПристрій: {device}\nIP: {ip}\n\nЯкщо це були не ви, змініть пароль і скасуйте інші сеанси в Налаштуваннях.",
    "newDeviceUnknown": "невідомо",
    "likes.one": "{count} вподобайка",
    "likes.few": "{count} вподобайки",
    "likes.many": "{count} вподобайок",
    "likes.other": "{count} вподобайки",
    "replies.one": "{count} відповідь",
    "replies.few": "{count} відповіді",
    "replies.many": "{count} відповідей",
    "replies.other": "{count} відповіді",
    "posts.one": "{count} допис",
    "posts.few": "{count} дописи",
    "posts.many": "{count} дописів",
    "posts.other": "{count} дописа",
    "followers.one": "{count} підписник",
    "followers.few": "{count} підписники",
    "followers.many": "{count} підписників",
    "followers.other": "{count} підписника",
    "following.one": "{count} відстежень",
    "following.few": "{count} відстеження",
    "following.many": "{count} відстежень",
    "following.other": "{count} відстеження",
    "votes.one": "{count} голос",
    "votes.few": "{count} голоси",
    "votes.many": "{count} голосів",
    "votes.other": "{count} голосу",
  },
};

export function isSupportedLanguage(value: unknown): value is SupportedLanguage {
  return typeof value === "string" && (SUPPORTED_LANGUAGES as readonly string[]).includes(value);
}

function matchLanguage(tag: string): SupportedLanguage | null {
  const primary = tag.trim().toLowerCase().split("-")[0] ?? "";
  return isSupportedLanguage(primary) ? primary : null;
}

/**
 * Pure negotiation: `?lang=` first, then Accept-Language by descending
 * q-value (stable for ties), prefix-matched; `*` and q=0 are skipped.
 * Falls back to English.
 */
export function negotiateLanguage(input: {
  queryLang?: string | null;
  acceptLanguage?: string | string[] | null;
}): SupportedLanguage {
  const fromQuery = input.queryLang ? matchLanguage(input.queryLang) : null;
  if (fromQuery) return fromQuery;
  const header = Array.isArray(input.acceptLanguage)
    ? input.acceptLanguage.join(",")
    : input.acceptLanguage;
  if (header) {
    const candidates = header
      .split(",")
      .map((part, index) => {
        const [tag = "", ...params] = part.split(";").map((piece) => piece.trim());
        let q = 1;
        for (const param of params) {
          const match = /^q=([0-9.]+)$/.exec(param);
          if (match) q = Number(match[1]);
        }
        return { tag, q: Number.isFinite(q) ? q : 0, index };
      })
      .filter((candidate) => candidate.tag && candidate.tag !== "*" && candidate.q > 0)
      .sort((a, b) => b.q - a.q || a.index - b.index);
    for (const candidate of candidates) {
      const matched = matchLanguage(candidate.tag);
      if (matched) return matched;
    }
  }
  return "en";
}

/** Negotiate from a Fastify-like request (query + headers). */
export function requestLanguage(req: {
  query?: Record<string, string | undefined>;
  headers?: Record<string, string | string[] | undefined>;
}): SupportedLanguage {
  return negotiateLanguage({
    queryLang: req.query?.lang,
    acceptLanguage: req.headers?.["accept-language"],
  });
}

export function translateServer(
  language: SupportedLanguage,
  key: ServerTranslateKey,
  params: Record<string, string | number> = {},
): string {
  const dictionary = dictionaries[language];
  let template: string | undefined;
  if (typeof params.count === "number") {
    const category = new Intl.PluralRules(language).select(params.count);
    template =
      dictionary[`${key}.${category}` as ServerMessageKey] ??
      dictionary[`${key}.other` as ServerMessageKey];
  }
  template ??= dictionary[key as ServerMessageKey] ?? en[key as ServerMessageKey] ?? key;
  const formatted: Record<string, string> = {};
  for (const [name, value] of Object.entries(params)) {
    formatted[name] =
      typeof value === "number" ? new Intl.NumberFormat(language).format(value) : value;
  }
  return template.replace(/\{(\w+)\}/g, (match, name: string) => formatted[name] ?? match);
}

export function formatServerNumber(language: SupportedLanguage, value: number): string {
  return new Intl.NumberFormat(language).format(value);
}

export function formatServerDate(language: SupportedLanguage, date: Date): string {
  return date.toLocaleDateString(language, { day: "numeric", month: "short", year: "numeric" });
}
