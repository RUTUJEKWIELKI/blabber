import type { LanguagePreference } from "../preferences";

const en = {
  title: "Community games", intro: "Discover games made by members. These run on the creator’s website, not inside incommon.",
  directory: "Discover games", manage: "My submissions", submit: "Submit a game", empty: "No community games have been published yet.", mineEmpty: "You haven’t submitted a game yet.",
  guide: "Submit your own publicly playable HTTPS link. Use a permanent address without query parameters or a fragment. A moderator reviews each game before it appears here.",
  name: "Game title", description: "How do you play?", url: "Public game URL", send: "Send for review", success: "Submitted for review. You can follow its status here.",
  invalid: "Check the title (2–80 characters), description (5–320) and public HTTPS game link.", failed: "Couldn't complete this request. Please try again.",
  conflict: "This listing already exists or its status has changed. Refresh your submissions.", limit: "You can submit up to three games in 24 hours and have up to three awaiting review.",
  more: "Load more", withdraw: "Withdraw", confirmWithdraw: "Withdraw this game? It will no longer be listed.", withdrawnNotice: "Game withdrawn.",
  pending: "Awaiting review", approved: "Published", rejected: "Not approved", removed: "Removed", withdrawn: "Withdrawn",
  visit: "Open game", leave: "You’re leaving incommon", warning: "This game is run by a third party. We don’t send your incommon login, tokens or profile. Never enter your incommon password or paste a token there.",
  continue: "Open in a new tab", blocked: "This game address is unavailable.",
  checkAvailability: "Check availability", checkExpired: "The link expired. Check availability again to continue.", checkLimited: "Too many checks. Wait a moment and try again.",
};
type Copy = typeof en;
const pl: Copy = {
  title: "Gry społeczności", intro: "Odkryj gry stworzone przez społeczność. Działają na stronach twórców, poza incommon.",
  directory: "Odkryj gry", manage: "Moje zgłoszenia", submit: "Zgłoś grę", empty: "Nie opublikowano jeszcze żadnej gry społeczności.", mineEmpty: "Nie masz jeszcze żadnych zgłoszeń.",
  guide: "Podaj publiczny link HTTPS do własnej gry. Użyj stałego adresu bez parametrów i fragmentu po #. Każdą grę przed publikacją sprawdza moderator.",
  name: "Tytuł gry", description: "Jak się w nią gra?", url: "Publiczny adres gry", send: "Wyślij do sprawdzenia", success: "Gra czeka na sprawdzenie. Tutaj zobaczysz status zgłoszenia.",
  invalid: "Sprawdź tytuł (2–80 znaków), opis (5–320) i publiczny link HTTPS.", failed: "Nie udało się wykonać tej czynności. Spróbuj ponownie.",
  conflict: "Takie zgłoszenie już istnieje lub zmienił się jego status. Odśwież listę.", limit: "Możesz zgłosić trzy gry w ciągu 24 godzin. Jednocześnie na sprawdzenie mogą czekać trzy gry.",
  more: "Wczytaj więcej", withdraw: "Wycofaj", confirmWithdraw: "Wycofać grę? Nie będzie już widoczna w katalogu.", withdrawnNotice: "Wycofano grę.",
  pending: "Czeka na sprawdzenie", approved: "Opublikowana", rejected: "Odrzucona", removed: "Usunięta", withdrawn: "Wycofana",
  visit: "Otwórz grę", leave: "Opuszczasz incommon", warning: "Ta gra działa na cudzej stronie. Nie przekazujemy jej Twoich danych logowania, tokenów ani profilu. Nigdy nie wpisuj tam hasła do incommon ani nie wklejaj tokenu.",
  continue: "Otwórz w nowej karcie", blocked: "Ten adres gry jest niedostępny.",
  checkAvailability: "Sprawdź dostępność", checkExpired: "Link wygasł. Sprawdź dostępność ponownie, żeby przejść dalej.", checkLimited: "Za dużo prób. Odczekaj chwilę i spróbuj ponownie.",
};
const de: Copy = {
  title: "Spiele der Community", intro: "Entdecke Spiele von Mitgliedern. Sie laufen auf den Websites ihrer Entwickler, nicht auf incommon.",
  directory: "Spiele entdecken", manage: "Meine Einreichungen", submit: "Spiel einreichen", empty: "Noch keine Spiele der Community veröffentlicht.", mineEmpty: "Du hast noch kein Spiel eingereicht.",
  guide: "Reiche einen öffentlichen HTTPS-Link zu deinem eigenen Spiel ein. Nutze eine feste Adresse ohne Abfrageparameter oder Fragment. Vor der Veröffentlichung prüft die Moderation jedes Spiel.",
  name: "Spieltitel", description: "Wie spielt man?", url: "Öffentliche Spieladresse", send: "Zur Prüfung senden", success: "Zur Prüfung eingereicht. Den Status siehst du hier.",
  invalid: "Prüfe Titel (2–80 Zeichen), Beschreibung (5–320) und öffentlichen HTTPS-Link.", failed: "Die Anfrage ist fehlgeschlagen. Bitte versuche es erneut.",
  conflict: "Der Eintrag existiert schon oder sein Status hat sich geändert. Aktualisiere deine Einreichungen.", limit: "Du kannst in 24 Stunden drei Spiele einreichen. Höchstens drei können gleichzeitig auf Prüfung warten.",
  more: "Mehr laden", withdraw: "Zurückziehen", confirmWithdraw: "Spiel zurückziehen? Es wird dann nicht mehr angezeigt.", withdrawnNotice: "Spiel zurückgezogen.",
  pending: "Wird geprüft", approved: "Veröffentlicht", rejected: "Abgelehnt", removed: "Entfernt", withdrawn: "Zurückgezogen",
  visit: "Spiel öffnen", leave: "Du verlässt incommon", warning: "Ein Drittanbieter betreibt dieses Spiel. Wir senden weder deine Anmeldedaten noch deine Tokens oder dein Profil. Gib dort niemals dein incommon-Passwort oder ein Token ein.",
  continue: "In neuem Tab öffnen", blocked: "Diese Spieladresse ist nicht verfügbar.",
  checkAvailability: "Verfügbarkeit prüfen", checkExpired: "Der Link ist abgelaufen. Prüfe die Verfügbarkeit erneut, um fortzufahren.", checkLimited: "Zu viele Prüfungen. Warte kurz und versuche es erneut.",
};
const fr: Copy = {
  title: "Jeux de la communauté", intro: "Découvrez les jeux des membres. Ils fonctionnent sur le site de leur créateur, en dehors d’incommon.",
  directory: "Découvrir les jeux", manage: "Mes propositions", submit: "Proposer un jeu", empty: "Aucun jeu de la communauté n’est publié pour le moment.", mineEmpty: "Vous n’avez pas encore proposé de jeu.",
  guide: "Proposez un lien HTTPS public vers votre propre jeu. Utilisez une adresse stable, sans paramètres ni fragment. La modération examine chaque jeu avant sa publication.",
  name: "Titre du jeu", description: "Comment joue-t-on ?", url: "Adresse publique du jeu", send: "Envoyer pour examen", success: "Jeu envoyé pour examen. Vous pouvez suivre son statut ici.",
  invalid: "Vérifiez le titre (2 à 80 caractères), la description (5 à 320) et le lien HTTPS public.", failed: "La demande a échoué. Veuillez réessayer.",
  conflict: "Cette proposition existe déjà ou son statut a changé. Actualisez vos propositions.", limit: "Vous pouvez proposer trois jeux par période de 24 heures et avoir trois propositions en attente.",
  more: "Voir plus", withdraw: "Retirer", confirmWithdraw: "Retirer ce jeu ? Il ne figurera plus dans le catalogue.", withdrawnNotice: "Jeu retiré.",
  pending: "En attente", approved: "Publié", rejected: "Refusé", removed: "Supprimé", withdrawn: "Retiré",
  visit: "Ouvrir le jeu", leave: "Vous quittez incommon", warning: "Ce jeu est géré par un tiers. Nous ne lui transmettons ni vos identifiants, ni vos jetons, ni votre profil incommon. N’y saisissez jamais votre mot de passe incommon ni de jeton.",
  continue: "Ouvrir dans un nouvel onglet", blocked: "Cette adresse de jeu est indisponible.",
  checkAvailability: "Vérifier la disponibilité", checkExpired: "Le lien a expiré. Vérifiez à nouveau la disponibilité pour continuer.", checkLimited: "Trop de vérifications. Patientez un instant avant de réessayer.",
};
const es: Copy = {
  title: "Juegos de la comunidad", intro: "Descubre juegos creados por la comunidad. Se ejecutan en el sitio de su creador, fuera de incommon.",
  directory: "Descubrir juegos", manage: "Mis envíos", submit: "Enviar un juego", empty: "Todavía no se ha publicado ningún juego de la comunidad.", mineEmpty: "Aún no has enviado ningún juego.",
  guide: "Envía un enlace HTTPS público a tu propio juego. Usa una dirección permanente sin parámetros ni fragmentos. El equipo de moderación revisa cada juego antes de publicarlo.",
  name: "Título del juego", description: "¿Cómo se juega?", url: "URL pública del juego", send: "Enviar a revisión", success: "Enviado a revisión. Puedes consultar su estado aquí.",
  invalid: "Comprueba el título (2–80 caracteres), la descripción (5–320) y el enlace HTTPS público.", failed: "No se pudo completar la solicitud. Inténtalo de nuevo.",
  conflict: "El juego ya está registrado o ha cambiado de estado. Actualiza tus envíos.", limit: "Puedes enviar tres juegos en 24 horas y tener hasta tres pendientes de revisión.",
  more: "Cargar más", withdraw: "Retirar", confirmWithdraw: "¿Retirar este juego? Dejará de aparecer en el catálogo.", withdrawnNotice: "Juego retirado.",
  pending: "Pendiente de revisión", approved: "Publicado", rejected: "No aprobado", removed: "Eliminado", withdrawn: "Retirado",
  visit: "Abrir juego", leave: "Vas a salir de incommon", warning: "Este juego lo gestiona un tercero. No enviamos tus datos de acceso, tus tokens ni tu perfil. Nunca introduzcas tu contraseña de incommon ni pegues un token allí.",
  continue: "Abrir en una pestaña nueva", blocked: "Esta dirección no está disponible.",
  checkAvailability: "Comprobar disponibilidad", checkExpired: "El enlace ha caducado. Vuelve a comprobar la disponibilidad para continuar.", checkLimited: "Demasiadas comprobaciones. Espera un momento y vuelve a intentarlo.",
};
const uk: Copy = {
  title: "Ігри спільноти", intro: "Відкривай ігри від учасників спільноти. Вони працюють на сайтах авторів, поза incommon.",
  directory: "Знайти ігри", manage: "Мої заявки", submit: "Запропонувати гру", empty: "Ще немає опублікованих ігор спільноти.", mineEmpty: "У тебе ще немає заявок.",
  guide: "Надішли публічне HTTPS-посилання на власну гру. Використовуй постійну адресу без параметрів і фрагмента. Перед публікацією кожну гру перевіряє модератор.",
  name: "Назва гри", description: "Як грати?", url: "Публічна адреса гри", send: "Надіслати на перевірку", success: "Гру надіслано на перевірку. Тут можна стежити за її статусом.",
  invalid: "Перевір назву (2–80 символів), опис (5–320) і публічне HTTPS-посилання.", failed: "Не вдалося виконати запит. Спробуй ще раз.",
  conflict: "Гра вже є в каталозі або статус заявки змінився. Онови список.", limit: "Можна подати до трьох ігор за 24 години. На перевірку одночасно можуть чекати до трьох ігор.",
  more: "Показати ще", withdraw: "Відкликати", confirmWithdraw: "Відкликати гру? Вона зникне з каталогу.", withdrawnNotice: "Гру відкликано.",
  pending: "Очікує перевірки", approved: "Опубліковано", rejected: "Відхилено", removed: "Видалено", withdrawn: "Відкликано",
  visit: "Відкрити гру", leave: "Ти залишаєш incommon", warning: "Ця гра працює на сторонньому сайті. Ми не передаємо твої дані для входу, токени чи профіль. Ніколи не вводь там пароль від incommon і не вставляй токени.",
  continue: "Відкрити в новій вкладці", blocked: "Ця адреса гри недоступна.",
  checkAvailability: "Перевірити доступність", checkExpired: "Термін дії посилання минув. Перевір доступність гри ще раз, щоб продовжити.", checkLimited: "Забагато перевірок. Зачекай трохи та спробуй ще раз.",
};
const languages: Partial<Record<LanguagePreference, Copy>> = {en, pl, de, fr, es, uk};

export const communityGamesCopy = (language: LanguagePreference): Copy => languages[language] ?? en;
