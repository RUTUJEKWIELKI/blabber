# incommon Chat — architektura i granice

System komunikacji: DM 1:1, czaty grupowe, kanały nadawcze, Live Rooms,
połączenia WebRTC 1:1 oraz dodatki (Stories, Notes, Events, Spaces,
Boards/Moments, Custom Feeds, Common Ground, Creator Studio, Wrapped,
Local, Music, Collaborations, Bookmarks Pro).
Specyfikacja źródłowa: `docs/chat-spec.md`.

## Warstwy

- **DB** (`packages/db/prisma/schema/`): `Conversation` (dm|group|channel),
  `ConversationParticipant` (rola, status active/request/invited/left/removed,
  pseudonim, folder, archiwum, pin, wyciszenie, tapeta, kolor, lastReadAt),
  `Message` (tekst/media/odpowiedź/przekazanie/ankieta/sticker, edycja,
  tombstone po usunięciu, pin, scheduledAt, expiresAt), `MessageReaction`,
  `FavoriteMessage`, `CallLog` + `CallSignal`, `LiveRoom` + uczestnicy +
  wiadomości pokoju, `Story`/`StoryView`, `Note`, `Event`/`EventRsvp`,
  `Interest`/`UserInterest`, `CustomFeed`, `Board`/`BoardItem`,
  `PostCollaborator`, `Space`. Migracja: `20261214210000_chat`
  (addytywna, niezastosowana — jak poprzednie; przed deployem
  `db:generate` + migracja/`db:push`).
- **API** (`packages/api/src/routers/chat.ts`, `extras.ts`): tRPC,
  wyłącznie `protectedProcedure`. Uprawnienia w czystych helperach
  `lib/chat.ts` / `lib/extras.ts` (testy node:test).
- **Realtime**: SSE `GET /events` (`apps/server/src/realtime.ts`), auth
  cookie sesji, heartbeat 25 s. Bus w pamięci procesu
  (`packages/api/src/lib/realtime.ts`) — **single-instance**: przy kilku
  instancjach serwera eventy nie przechodzą między nimi (docelowo Redis
  pub/sub). UI ma fallback polling (lista, aktywna rozmowa, sygnały połączeń).
- **Media**: istniejący presigned PUT S3, purpose `chat` (obrazy, mp4/webm,
  audio webm/mp3/ogg/m4a, pdf/txt/zip; 25 MiB) i `story` (obrazy, 8 MiB).
  Głosówki: `MediaRecorder` w przeglądarce. Naklejki/GIF: wbudowany zestaw
  emoji, bez zewnętrznego API.

## Połączenia WebRTC

1:1 audio/wideo, udostępnianie ekranu (`replaceTrack`), picture-in-picture,
mute/kamera. Sygnalizacja (offer/answer/ICE/hangup/reject) przez
`chat.signal` + SSE/polling `chat.pollSignals`; historia i nieodebrane
w `CallLog`. ICE: publiczny STUN Google domyślnie; TURN opcjonalnie z env
serwera:

```bash
WEBRTC_TURN_URL=turn:turn.example.com:3478
WEBRTC_TURN_USERNAME=...
WEBRTC_TURN_CREDENTIAL=...
```

Bez TURN połączenia zza symetrycznego NAT mogą się nie zestawiać.
Połączenia grupowe i media Live Rooms wymagają SFU (np. LiveKit/mediasoup)
— **nie są wdrożone**; Live Rooms działają tekstowo (role host/mówca/
słuchacz, ręka, reakcje, czat, planowanie), a UI mówi to wprost.

## Bezpieczeństwo i prywatność

- Prośby o wiadomość: DM do konta prywatnego / przy `chatWhoCanMessage`
  innym niż `everyone` zaczyna jako request (max 1 wiadomość do akceptacji).
  Kontrola kto może pisać/dzwonić, potwierdzenia odczytu i status aktywności
  w ustawieniach prywatności czatu. Blokady działają w DM i połączeniach.
- Antyspam: limit 20 nowych DM / 24 h na użytkownika.
- Zaproszenia grup/kanałów: link z tokenem (bez QR — link + kod do
  skopiowania).
- Znikające wiadomości: `expiresAt` filtrowane przy odczycie; obiekty
  w S3 nie są automatycznie kasowane (brak GC).
- Zaplanowane wiadomości: widoczne po terminie przy pobraniu; nie ma
  schedulera publikacji, więc nie ma eventu realtime o czasie wysyłki.

## E2EE — etap infra, celowo niewdrożone

Wiadomości **nie są** szyfrowane end-to-end i UI tego nie sugeruje.
Poprawne E2EE wymaga sprawdzonego protokołu (Signal Double Ratchet /
MLS), zarządzania kluczami urządzeń, weryfikacji tożsamości i obsługi
multi-device — to osobny projekt infrastrukturalny, a własna kryptografia
byłaby gorsza niż jej brak. Transport chroni HTTPS, dostęp do treści
ograniczają uprawnienia uczestników po stronie API.

## Common Ground

Zainteresowania użytkownika (katalog 24 slugów, nazwy tłumaczone w UI)
dopasowywane do ludzi, publicznych grup/kanałów, wydarzeń i dyskusji
(hashtagów). Każde dopasowanie niesie listę wspólnych zainteresowań
(`shared`) — UI pokazuje „łączy was: …”. Scoring ludzi: pokrycie
zainteresowań + Jaccard (`lib/extras.ts`, testy). Bez zainteresowań
strona prosi o ich wybór, a Discover People pokazuje popularnych.
