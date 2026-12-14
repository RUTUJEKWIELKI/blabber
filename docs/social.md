# Social layer (Etap 3)

Status: 🟡 wdrożone w kodzie i zweryfikowane testami lokalnymi (bez żywej
bazy/przeglądarki). Migracja `20261215050000_social` **niezastosowana** na
żadnej bazie — przed deployem `db:generate` + migracja/`db:push`. Do tego
czasu feed działa jak wcześniej (brak tabeli meta = posty publiczne),
a procedury `social.*` zwracają błąd braku tabeli.

## Zakres

### 1. Przyjaciele (`/friends`, `social.*`)
- `Friendship`: jeden wiersz na parę (kanoniczna kolejność id),
  `pending|accepted`, `requestedById`, flagi najbliższych **per strona**
  (`closeByA/closeByB`), `since` = moment akceptacji. Zaproszenie zwrotne
  akceptuje. Niezależne od follow; blokada wyklucza zaproszenie.
- `FriendList`/`FriendListMember`: prywatne listy właściciela (max 20),
  członkowie tylko spośród zaakceptowanych znajomych; usunięcie znajomego
  usuwa go też z list.
- Rocznice: `since` + lata i dni do rocznicy w UI (lista i sekcja
  nadchodzących ≤30 dni).
- Urodziny: opt-in odbiorcy (`SocialPrefs.birthdayReminders`, domyślnie
  off) + tylko znajomi z `showBirthday=true` (opt-in właściciela);
  nadchodzące 30 dni.
- Wspólne wspomnienia: starsze niż 7 dni posty obu stron ze zdjęciem albo
  wzmianką `@username` drugiej strony, filtrowane widocznością.
- Widoczność postów: `PostMetaSocial.visibility`
  (`public|friends|closeFriends|list|onlyMe`) + `friendsListId`.
  Egzekwowana w `post.list`, `post.byId`, `post.topWeek` przez
  `lib/social.ts: filterPostsByVisibility` (defensywnie: brak tabeli =
  publiczne; inny błąd = wyjątek, bez wycieku). Filtrowanie po `take`
  może skrócić stronę feedu.

### 2. Stories 2.0
- `StoryMeta`: audience `everyone|closeFriends|custom` (+ lista id),
  `highlightId`, `archived`, współautorzy JSON (`invited|accepted|declined`),
  elementy JSON, `mediaType`. Legacy story bez meta = everyone.
- Edytor canvas (`components/social/story-editor.tsx`): tła z palety
  jednolitych kolorów (bez gradientów), zdjęcie/wideo, tekst i naklejki
  emoji z pozycją %, rysowanie odręczne (punkty % + kolor z palety),
  ankieta/quiz/pytanie/odliczanie jako elementy, wybór audience
  (custom = checkboxy znajomych), zaproszenie współautorów.
- Wideo: presign `purpose=story` przyjmuje teraz `video/mp4|webm`
  (`lib/s3.ts: ALLOWED_STORY_TYPES`); limit rozmiaru story bez zmian
  (8 MiB — dłuższe wideo wymaga podniesienia capu i testu s3).
- Interakcje (`StoryInteraction`, unikalne per użytkownik/element/rodzaj):
  głosy ankiety z wynikami %, quiz z poprawną odpowiedzią, odpowiedź na
  pytanie, przypomnienie odliczania. Autor widzi odpowiedzi i listę
  odbiorców (`storyViewers` + `storyInteractions`).
- Reakcje i odpowiedzi tekstowe idą przez DM: tworzy/znajduje rozmowę
  1:1 i wysyła wiadomość w chat DB (blokady i request dla kont
  prywatnych jak w `chat.createDm`).
- Wyróżnione (`StoryHighlight`) na profilu — działają też po wygaśnięciu
  story; archiwum prywatne (zarchiwizowane + wygasłe, przywracanie tylko
  przed wygaśnięciem); kontrola odbiorców po publikacji
  (`setStoryAudience`).
- Pasek stories używa `social.listStories2` (following + znajomi +
  współtworzone; audience filtrowane serwerowo). Stare endpointy
  `extras.*Story` bez zmian.

### 3. Profile 3.0
- `ProfileMeta`: layout `classic|compact|gallery`, aboutMe, favoriteMusic,
  featuredMedia (JSON URL-i), colorTheme (jednolicie), pronouns,
  interestsSection, guestbookEnabled, domena + token + verifiedAt.
- Księga gości (`GuestbookEntry`): wpisywanie (limit 3/h na profil,
  blokady respektowane), moderacja właściciela hide/show/delete;
  ukryte widzi tylko właściciel.
- Odznaki: `Badge`/`UserBadge` z Etapu 6 wyświetlane na profilu
  (brak tabel = brak odznak).
- Weryfikacja domeny: token, rekord TXT `incommon-verify=<token>` na
  domenie lub `_incommon-verify.<domena>`, alternatywnie metatag
  `<meta name="incommon-verify">` pobierany po HTTPS z ochroną SSRF
  (wszystkie rozwiązane adresy muszą być publiczne, bez redirectów,
  limit rozmiaru). Bez domeny profil działa normalnie, bez znaczka.
- QR profilu z `lib/qr.ts` (Etap 1), podgląd „jako inna osoba"
  (ukrywa kontrolki właściciela i ukryte wpisy księgi).
- Ustawienia: blok Profile 3.0 wewnątrz sekcji profilu
  (`Profile3Settings` w `settings-sections.tsx`) + weryfikacja domeny
  i przypomnienia urodzin.

### 4. Edytor publikacji
- Wątki: composer dzieli długi tekst na części ≤280 (granice akapitów/
  zdań/słów), seria top-level postów z `threadId/threadPosition/
  threadTotal` (odpowiedzi do odpowiedzi są w modelu zabronione, więc
  wątek to seria, nie łańcuch reply). Max 20 części.
- Artykuły: markdown-lite (nagłówki, **bold**, *italic*, `kod`, bloki
  kodu, listy, cytaty, linki tylko http/https), escape HTML w
  `lib/social.ts: renderMarkdownLite` (testy), render web jako węzły
  React bez `dangerouslySetInnerHTML`. Tytuł, czas czytania, zwijanie.
- Galerie: wiele obrazów (max 8) w `PostMetaSocial.gallery`, pierwszy
  jest też `Post.imageUrl`.
- Spoilery i ostrzeżenia treści: bramka do kliknięcia w post-card.
- Autosave szkiców: istniejący localStorage zapisuje przy każdej zmianie;
  dopięto znacznik czasu zapisu w composerze.
- Podgląd: artykuł (markdown), wątek (części), post.
- Kontrola odpowiedzi/cytowania: `replyPolicy`
  (`everyone|following|friends|nobody`), `quotePolicy`
  (`everyone|nobody`), zamykanie dyskusji — egzekwowane w `post.create`
  przez `checkPostPolicy` (brak meta = dozwolone).
- Przypinanie najlepszej odpowiedzi (`bestReplyId`), sortowana na górze
  w `post.byId`, odznaka na karcie.
- Diff wersji edycji: `social.editHistoryDiff` (diff słowny LCS) +
  dialog w post-card obok historii.
- Tłumaczenie posta: LibreTranslate przez env `LIBRETRANSLATE_URL`
  (+ opcjonalnie `LIBRETRANSLATE_API_KEY`). Bez env przycisk jest ukryty
  (`translationStatus.configured=false`); oryginał zawsze dostępny
  przełącznikiem.

## Pliki

- Backend: `packages/api/src/routers/social.ts`,
  `packages/api/src/lib/social.ts` (+ `social.test.ts`),
  wpis w `routers/index.ts`, minimalne edycje `routers/post.ts`
  (widoczność/polityki/best reply) i `lib/s3.ts` (wideo story).
- Baza: `packages/db/prisma/schema/social.prisma`,
  migracja `20261215050000_social`. Id wskazujące User/Post/Story to
  plain TEXT bez FK (konwencja admin.prisma) — osierocone wiersze boczne
  są nieszkodliwe, bo odczyty łączą przez żywy wiersz docelowy.
- Web: `routes/_auth/friends.tsx`, `components/social/*`
  (friend-button, profile3, story-editor, story-elements, markdown,
  edit-diff, types), edycje `components/extras/stories-bar.tsx`,
  `profile-header.tsx`, `post-composer.tsx`, `post-card.tsx`,
  blok w `settings-sections.tsx`.
- i18n: klucze `social.*` ×6 języków (221 kluczy, bez duplikatów),
  audyt `scripts/check-i18n.mjs` czysty.

## Ograniczenia / świadome cięcia

- Widoczność egzekwowana w `post.list/byId/topWeek` i endpointach
  social. Feed z `routers/extras.ts` (custom feeds, discover, local,
  boards) **nie filtruje** widoczności — plik poza zakresem tego etapu;
  post tylko dla znajomych może tam wypłynąć. Do domknięcia osobną edycją
  extras (użyć `filterPostsByVisibility` w `postPage`).
- Embedy/share (`/s/posts/:id`, oEmbed) nie znają widoczności — jak wyżej.
- Wątek to seria postów top-level (model zabrania zagnieżdżonych reply);
  w feedzie części pokazują się osobno z oznaczeniem pozycji.
- Odliczanie: przypomnienie zapisywane jako interakcja, bez wysyłki
  powiadomienia o czasie (brak schedulera w tym etapie).
- Wideo story limit 8 MiB (cap purpose story).
- Artykuły/wątki nie mają planowania ani ankiet (tylko tryb post).
- Szkice nadal lokalne (localStorage), bez synchronizacji serwerowej.
- `prisma validate` lokalnie niedostępne (silnik Prismy się nie pobiera);
  schemat zgodny z konwencjami admin/etap1, migracja napisana ręcznie.
- Żywej bazy, bucketa S3, DNS i renderu w przeglądarce nie zweryfikowano.
