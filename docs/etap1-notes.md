# Etap 1 — dokończenie czatu: notatki wdrożeniowe

Statusy: 🟡 wdrożone i zweryfikowane testami lokalnymi (bez żywej bazy/
bucketa/Redisa) · 🟠 działa po konfiguracji/migracji · 🔵 świadome
ograniczenie.

**Przed deployem (jak poprzednie etapy):** `db:generate` + migracja
`20261215010000_etap1` (lub `db:push`). Bez tego tabele etap1 nie istnieją:
worker loguje błąd ticka i ponawia, odczyt wiadomości degraduje się do
legacy `mediaUrl`, ale wysyłka z `clientMessageId`/`mediaKey` wymaga
tabeli `message_meta`. Prisma CLI w środowisku asystenta nie pobrała
silnika (ECONNRESET), więc schematu nie zwalidowano `prisma validate`
ani nie wygenerowano klienta.

## Decyzja schematu

`schema.prisma`/`auth.prisma` były współdzielone z równoległymi etapami,
więc nowe pola Message (clientMessageId, mediaKey, publishedAt) żyją w
tabeli bocznej `MessageMeta` (`packages/db/prisma/schema/etap1.prisma`),
a id cross-model są plain TEXT bez FK (konwencja admin.prisma). Jedyna
prawdziwa relacja: Sticker → StickerPack.

## Punkty

1. 🟡 **Scheduler** — `apps/server/src/worker.ts` (interval 15 s,
   `WORKER_DISABLED`/`WORKER_INTERVAL_MS`, start/stop, brak nakładania
   ticków) + `packages/api/src/lib/worker.ts`: publikacja zaplanowanych
   wiadomości (atomowy claim `MessageMeta.publishedAt` przez updateMany /
   unique create) i postów kanałów/feedu (`Post.scheduledAt`, claim
   updateMany, `createdAt` bump jak publishNow), SSE `message` /
   `post-published` po publikacji, push do odbiorców. Czysta logika wyboru
   w `lib/jobs.ts` (testy).
2. 🟡 **Kolejka zadań** — model `Job` (type/payload/status/attempts/
   maxAttempts/runAt/dedupeKey/lastError/lockedAt/lockedBy), claim
   updateMany (pending + stale-lock running), retry z backoffem
   30 s→30 min, typy `cleanup-expired`, `s3-delete`, `push-send`,
   `publish-message`, `publish-post`.
3. 🟡 **Czyszczenie wygasłych** — twarde usunięcie wiadomości po
   `expiresAt` (+ meta, komentarze kanału), expired Story/Note, joby
   `s3-delete` tylko dla kluczy `uploads/...` powiązanych z usuniętymi
   wiadomościami; handler sprawdza referencje (meta, legacy mediaUrl,
   naklejki, posty, awatar/banner) i kasuje tylko nieużywane. `lib/s3.ts`:
   `deleteObject`, `isSafeUploadKey`, `extractUploadKey`, batch presigned
   GET (presigned GET istniał).
4. 🟠 **Redis Pub/Sub** — `ioredis` zainstalowany do `@blabber/api`;
   `REDIS_URL` włącza most w `lib/realtime.ts` (kanał `incommon:realtime`,
   koperta {id, origin, userIds, event}, deduplikacja po id, własne echo
   ignorowane). Bez `REDIS_URL` in-memory jak wcześniej. Testy kodeka i
   dedupera; żywego Redisa nie testowano.
5. 🟡 **QR zaproszeń** — zależność `qrcode` (+ `@types/qrcode`) w web,
   `apps/web/src/lib/qr.ts` (byte mode, ECC M, SVG currentColor), UI obok
   linku w ustawieniach grupy/kanału. Testy struktury/finderów.
6. 🟡 **Komentarze kanałów** — model `ChannelComment`, API
   `etap1.channelComments/addChannelComment/deleteChannelComment`
   (subskrybent = aktywny uczestnik może komentować; niesubskrybent
   publicznego kanału musi się najpierw zapisać; usuwanie: autor lub
   moderator), SSE `channel-comment`, UI wątek pod postem kanału.
7. 🟠 **GIF** — proxy Tenor (`TENOR_API_KEY`) / Giphy (`GIPHY_API_KEY`),
   `etap1.gifSearch` zwraca `{configured:false}` bez klucza; przycisk i
   picker w composerze renderują się tylko gdy configured. Wysyłka jako
   `mediaType:"gif"`.
8. 🟡 **Własne naklejki** — `StickerPack`/`Sticker`/`StickerPackInstall`,
   CRUD + upload przez presign `purpose:"sticker"` (obrazy, 2 MiB),
   wysyłka jako `mediaType:"sticker"`, udostępnianie linkiem
   `/messages?stickerPack=<token>` (banner + instalacja), rotacja tokenu.
   Naklejki są publiczne z założenia (udostępnialne) — `imageUrl` trwały,
   `imageKey` do czyszczenia.
9. 🟡 **Prywatne załączniki** — composer wysyła tylko `mediaKey`;
   `Message.mediaUrl=null`, klucz w `MessageMeta`; odczyt (messages/
   search/gallery/fetch DTO) zwraca presigned GET TTL 1 h batchowo.
   Stare `mediaUrl` działają bez zmian. Forward kopiuje klucz (referencja
   chroni obiekt przed s3-delete). 🔵 Bucket nadal może serwować obiekt
   publicznie, jeśli jest publiczny — prywatność daje brak trwałego URL-a
   i niezgadywalny klucz; pełna prywatność wymaga prywatnego bucketa.
10. 🟠 **Web Push** — zależność `web-push` (+ typy), VAPID env
    (`VAPID_PUBLIC_KEY/PRIVATE_KEY/SUBJECT`), `PushSubscription`,
    `etap1.pushPublicKey/pushSubscribe/pushUnsubscribe/pushTest`, wysyłka
    w jobie `push-send` (404/410 usuwa subskrypcję), SW `push`/
    `notificationclick`, UI w ustawieniach prywatności czatu. Bez kluczy:
    `configured:false` + komunikat. Push enqueue'owany przy nowej
    wiadomości (też zaplanowanej po publikacji), dedupe per wiadomość.
11. 🟡 **Klient czatu** — SSE reconnect z exponential backoff + jitter,
    event `resync` po ponownym połączeniu (refetch + markDelivered),
    deduplikacja eventów po id, `clientMessageId` (unique per
    conversation+author, API idempotentne także przy wyścigu),
    optymistyczne wiadomości sending/sent/delivered/read/error + retry,
    wirtualizacja historii (windowing grup >40, `lib/chat-sync.ts` +
    testy zakresu).
12. 🟡 **Synchronizacja urządzeń** — `ParticipantSync`
    (lastDeliveredAt/lastReadAt), `etap1.markDelivered/syncState`, SSE
    `delivered`/`read`/`message-edited`/`message-deleted`, refetch po
    reconnect; statusy z watermarków innych uczestników.

## i18n

44 nowe klucze `etap1.*` × 6 języków (pl/en/de/es/fr/uk), wstawione przed
zamknięciem obiektów słowników; `node scripts/check-i18n.mjs` czysty.

## Env (apps/server/.env.schema, wszystkie opcjonalne)

`REDIS_URL`, `TENOR_API_KEY`, `GIPHY_API_KEY`, `VAPID_PUBLIC_KEY`,
`VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`, `WORKER_DISABLED`,
`WORKER_INTERVAL_MS`.

## Zależności dodane

`@blabber/api`: `ioredis`, `web-push`, dev `@types/web-push`.
`web`: `qrcode`, dev `@types/qrcode`. (pnpm lokalny, `--ignore-scripts`.)

## Dowody

- node:test API: jobs 7 + redis 5 + worker 3 + etap1-libs (gif/push) 5 +
  s3 (w tym 5 nowych) + chat — łącznie 49/49 w jednym przebiegu.
- vitest web: 133/133 (baseline 121 + 12 nowych chat-sync/qr).
- `node scripts/check-i18n.mjs`: clean.
- `vite build` web: OK (routeTree zregenerowany).
- tsc `@blabber/api` i `apps/server`: czysto poza brakującym
  wygenerowanym klientem Prismy (`../prisma/generated/client`) i błędami
  w `routers/live.ts` innego agenta.
- Nie zweryfikowano na żywo: baza/migracja, bucket S3, Redis, Tenor/Giphy,
  prawdziwy push, skan QR telefonem, render w przeglądarce.
