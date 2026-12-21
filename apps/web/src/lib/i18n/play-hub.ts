export const PLAY_GAME_NAMES = { "pattern-echo": "Pattern Echo", "merge-blocks": "Merge Blocks", "light-grid": "Light Grid" } as const;

const en = {
  kicker: "incommon arcade",
  description: "Three small games to play between conversations. Pick one, then send a challenge to a friend.",
  all: "All games",
  saved: "Saved games",
  noSaved: "Save a game to keep it here on this device.",
  save: "Save game",
  unsave: "Remove saved game",
  open: "Play",
  back: "Back to games",
  share: "Copy challenge link",
  copied: "Challenge link copied. Paste it into a post or message.",
  manual: "Clipboard unavailable. Copy the selected link.",
  local: "Games run on your device. They don’t post scores or message anyone.",
  developer: "Developer apps",
  daily: "Daily challenge",
  classic: "Classic puzzle",
  descriptions: {
    "pattern-echo": "Watch the tiles light up, then tap them back in order.",
    "merge-blocks": "Slide matching blocks together and keep the board from filling up.",
    "light-grid": "Switch off every light in as few moves as you can.",
  },
};
const pl: typeof en = {
  kicker: "Salon gier incommon",
  description: "Trzy małe gry na chwilę przerwy. Wybierz jedną i podeślij znajomym wyzwanie.",
  all: "Wszystkie gry",
  saved: "Zapisane gry",
  noSaved: "Zapisz grę, a pojawi się tutaj na tym urządzeniu.",
  save: "Zapisz grę",
  unsave: "Usuń z zapisanych gier",
  open: "Zagraj",
  back: "Wróć do gier",
  share: "Kopiuj link do wyzwania",
  copied: "Link skopiowany. Możesz wkleić go do wpisu lub wiadomości.",
  manual: "Schowek jest niedostępny. Skopiuj zaznaczony link.",
  local: "Gry działają na Twoim urządzeniu. Nie publikują wyników ani nie wysyłają wiadomości.",
  developer: "Aplikacje deweloperskie",
  daily: "Wyzwanie dnia",
  classic: "Klasyczna łamigłówka",
  descriptions: {
    "pattern-echo": "Obserwuj zapalające się pola, a potem powtórz ich kolejność.",
    "merge-blocks": "Przesuwaj bloki i łącz pasujące pary, zanim plansza się zapełni.",
    "light-grid": "Zgaś wszystkie światła w jak najmniejszej liczbie ruchów.",
  },
};
export const gamesCopy = (language: string) => language === "pl" ? pl : en;
