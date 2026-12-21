import type { LanguagePreference } from "@/lib/preferences";

type GameCopy = Readonly<{
  daily: string;
  how: string;
  restart: string;
  attempt: string;
  score: string;
  best: string;
  moves: string;
  echo: readonly [
    title: string, intro: string, instructions: string, study: string, ready: string,
    repeat: string, wrong: string, won: string, round: string, progress: string,
    circle: string, triangle: string, square: string, diamond: string,
  ];
  merge: readonly [
    title: string, intro: string, instructions: string, board: string, empty: string,
    over: string, reached: string, left: string, up: string, down: string, right: string,
  ];
}>;

const words = {
  en: {
    daily: "Daily board", how: "How to play", restart: "Start over",
    attempt: "Attempt", score: "Score", best: "Session best", moves: "Moves",
    echo: [
      "Pattern Echo", "Study a sequence, then tap it back from memory.",
      "Read the shapes in order. When ready, repeat the sequence by tapping the numbered shapes or pressing 1 to 4. Each round adds one shape. There’s no timer.",
      "Read from first to last", "Ready to repeat", "Repeat the sequence.",
      "Not quite. The next shape was {shape}.", "You echoed all seven patterns.", "Round {n} of {total}",
      "{n} of {total} shapes entered", "Circle", "Triangle", "Square", "Diamond",
    ],
    merge: [
      "Merge Blocks", "Combine matching tiles and build a 512 tile.",
      "Use the direction buttons or focus the board and press an arrow key. All tiles slide. Equal tiles merge once per move. Each changed board adds one tile.",
      "Merge Blocks board", "Empty", "No more moves.", "You reached 512! Keep playing if you like.",
      "Slide left", "Slide up", "Slide down", "Slide right",
    ],
  },
  pl: {
    daily: "Plansza dnia", how: "Jak grać", restart: "Od nowa",
    attempt: "Próba", score: "Wynik", best: "Rekord sesji", moves: "Ruchy",
    echo: [
      "Echo wzoru", "Przyjrzyj się sekwencji, a potem odtwórz ją z pamięci.",
      "Przeczytaj kształty po kolei. Gdy zechcesz zacząć, odtwórz sekwencję za pomocą ponumerowanych pól lub klawiszy od 1 do 4. W każdej rundzie dochodzi jeden kształt. Nie ma limitu czasu.",
      "Przeczytaj od pierwszego do ostatniego", "Odtwórz z pamięci", "Odtwórz sekwencję.",
      "Nie tym razem. Następny kształt: {shape}.", "Wszystkie siedem wzorów odtworzone!", "Runda {n} z {total}",
      "Wprowadzone kształty: {n} z {total}", "Koło", "Trójkąt", "Kwadrat", "Romb",
    ],
    merge: [
      "Połącz kafelki", "Łącz jednakowe kafelki, aż powstanie 512.",
      "Użyj przycisków kierunku albo ustaw fokus na planszy i naciśnij strzałkę. Przesuną się wszystkie kafelki. Równe kafelki łączą się raz na ruch. Po skutecznym ruchu pojawi się nowy kafelek.",
      "Plansza gry Połącz kafelki", "Puste pole", "Brak kolejnych ruchów.", "Masz 512! Możesz grać dalej.",
      "Przesuń w lewo", "Przesuń w górę", "Przesuń w dół", "Przesuń w prawo",
    ],
  },
  de: {
    daily: "Tagesbrett", how: "Spielregeln", restart: "Neu starten",
    attempt: "Versuch", score: "Punkte", best: "Sitzungsrekord", moves: "Züge",
    echo: [
      "Musterecho", "Lerne die Abfolge und wiederhole sie aus dem Gedächtnis.",
      "Sieh dir die Formen der Reihe nach an. Tippe dann auf die nummerierten Felder oder drücke 1 bis 4. Jede Runde kommt eine Form dazu. Es gibt kein Zeitlimit.",
      "Von vorne nach hinten lesen", "Jetzt wiederholen", "Wiederhole die Abfolge.",
      "Nicht ganz. Die nächste Form war {shape}.", "Du hast alle sieben Muster wiederholt.", "Runde {n} von {total}",
      "{n} von {total} Formen eingegeben", "Kreis", "Dreieck", "Quadrat", "Raute",
    ],
    merge: [
      "Kacheln verbinden", "Verbinde gleiche Kacheln bis zur 512.",
      "Nutze die Richtungstasten oder fokussiere das Brett und drücke eine Pfeiltaste. Alle Kacheln gleiten. Gleiche Kacheln verschmelzen einmal pro Zug. Nach jedem wirksamen Zug erscheint eine neue Kachel.",
      "Spielbrett", "Leer", "Keine Züge mehr möglich.", "512 erreicht! Du kannst weiterspielen.",
      "Nach links", "Nach oben", "Nach unten", "Nach rechts",
    ],
  },
  es: {
    daily: "Tablero del día", how: "Cómo jugar", restart: "Empezar de nuevo",
    attempt: "Intento", score: "Puntos", best: "Récord de la sesión", moves: "Movimientos",
    echo: [
      "Eco de formas", "Estudia la secuencia y luego repítela de memoria.",
      "Lee las formas en orden. Cuando quieras, repítelas con los botones numerados o las teclas del 1 al 4. Cada ronda añade una forma. No hay límite de tiempo.",
      "Lee de principio a fin", "Repetir de memoria", "Repite la secuencia.",
      "No del todo. La siguiente forma era {shape}.", "Has repetido las siete secuencias.", "Ronda {n} de {total}",
      "{n} de {total} formas introducidas", "Círculo", "Triángulo", "Cuadrado", "Rombo",
    ],
    merge: [
      "Une fichas", "Combina fichas iguales hasta llegar a 512.",
      "Usa los botones de dirección o enfoca el tablero y pulsa una flecha. Todas las fichas se deslizan. Las iguales se unen una vez por jugada. Cada movimiento efectivo añade una ficha.",
      "Tablero de Une fichas", "Vacía", "No quedan movimientos.", "¡Has llegado a 512! Puedes seguir jugando.",
      "Hacia la izquierda", "Hacia arriba", "Hacia abajo", "Hacia la derecha",
    ],
  },
  fr: {
    daily: "Grille du jour", how: "Comment jouer", restart: "Recommencer",
    attempt: "Essai", score: "Score", best: "Record de la session", moves: "Coups",
    echo: [
      "Écho des formes", "Observe la suite, puis reproduis-la de mémoire.",
      "Lis les formes dans l’ordre. Quand tu veux, répète-les avec les boutons numérotés ou les touches 1 à 4. Chaque manche ajoute une forme. Il n’y a pas de chronomètre.",
      "Lire du début à la fin", "Rejouer de mémoire", "Répète la suite.",
      "Pas tout à fait. La forme suivante était : {shape}.", "Tu as reproduit les sept suites.", "Manche {n} sur {total}",
      "{n} formes saisies sur {total}", "Cercle", "Triangle", "Carré", "Losange",
    ],
    merge: [
      "Fusion de tuiles", "Combine les tuiles identiques pour atteindre 512.",
      "Utilise les boutons ou sélectionne la grille et appuie sur une flèche. Toutes les tuiles glissent. Les tuiles identiques fusionnent une fois par coup. Chaque déplacement utile ajoute une tuile.",
      "Grille de fusion", "Vide", "Aucun coup possible.", "Tu as atteint 512 ! Tu peux continuer.",
      "Vers la gauche", "Vers le haut", "Vers le bas", "Vers la droite",
    ],
  },
  uk: {
    daily: "Поле дня", how: "Як грати", restart: "Почати спочатку",
    attempt: "Спроба", score: "Рахунок", best: "Рекорд сесії", moves: "Ходи",
    echo: [
      "Відлуння фігур", "Запам’ятай послідовність і повтори її.",
      "Прочитай фігури по черзі. Коли будеш готовий, повтори послідовність кнопками або клавішами від 1 до 4. Кожен раунд додає одну фігуру. Час не обмежено.",
      "Читай від першої до останньої", "Повторити з пам’яті", "Повтори послідовність.",
      "Не зовсім. Наступна фігура: {shape}.", "Ти повторив усі сім послідовностей.", "Раунд {n} із {total}",
      "Введено {n} із {total} фігур", "Коло", "Трикутник", "Квадрат", "Ромб",
    ],
    merge: [
      "Об’єднай плитки", "Об’єднуй однакові плитки, щоб отримати 512.",
      "Використовуй кнопки напрямків або вибери поле й натисни стрілку. Усі плитки рухаються. Однакові плитки об’єднуються раз за хід. Після кожного зміщення з’являється нова плитка.",
      "Поле для плиток", "Порожньо", "Більше немає ходів.", "Ти отримав 512! Можна грати далі.",
      "Ліворуч", "Угору", "Униз", "Праворуч",
    ],
  },
} satisfies Partial<Record<LanguagePreference, GameCopy>>;

export function playGameCopy(language: LanguagePreference): GameCopy {
  return (words as Partial<Record<LanguagePreference, GameCopy>>)[language] ?? words.en;
}

export function playDate(day: string, language: LanguagePreference) {
  return new Intl.DateTimeFormat(language, { dateStyle: "medium", timeZone: "UTC" })
    .format(new Date(day + "T00:00:00Z"));
}
