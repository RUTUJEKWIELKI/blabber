# Weryfikacja produkcyjna (Etap 8)

Wymaga maszyny z Dockerem. Nic z tego nie zostało wykonane w środowisku
wykonawczym asystenta (brak Dockera/Postgresa) — statusy w
`docs/IMPLEMENTATION_STATUS.md`.

## 1. Infrastruktura i migracje na czystej bazie
```bash
cp .env.example .env   # uzupełnij sekrety dev
docker compose up -d postgres redis minio livekit coturn
pnpm install
./scripts/verify-migrations.sh   # UWAGA: reset bazy wskazanej DATABASE_URL
pnpm run db:generate
```
Sprawdź: wszystkie migracje `applied`, bucket `assets` istnieje (minio-init),
LiveKit odpowiada na porcie 7880, coturn nasłuchuje 3478/udp.

## 2. Aplikacja
```bash
pnpm dev   # web + server
```
Albo profil compose: `docker compose --profile app up -d --build`.

## 3. E2E Playwright
```bash
pnpm add -Dw @playwright/test   # jednorazowo
pnpm exec playwright install chromium
pnpm exec playwright test -c e2e/playwright.config.ts
```
Scenariusze: rejestracja+post, języki, chat między dwoma kontami, upload
zdjęcia (MinIO), offline. Projekty: desktop/tablet/mobile.

## 4. Ręczne checklisty
- WebRTC 1:1 i LiveKit grupowy między dwiema przeglądarkami/sieciami
  (UDP/TURN spoza LAN), poczekalnia, transmisja nadawca/widz.
- Dwie instancje serwera + REDIS_URL: wiadomość z instancji A dociera
  przez SSE instancji B; scheduler publikuje raz (claim).
- Uprawnienia: konto prywatne, posty friends-only (feed/extras/embed),
  kanał subscriber nie pisze, admin/moderator/user, zawieszenie+odwołanie,
  tryb konserwacji, widoczność pól profilu.
- 6 języków: przełącz każdy, audyt `node scripts/check-i18n.mjs`.
- Offline/reconnect: wyłącz sieć w trakcie czatu, wiadomość wysyła się
  po powrocie bez duplikatu.
- Wydajność/a11y: Lighthouse na home/messages/admin, nawigacja klawiaturą,
  czytnik ekranu na czacie i palecie komend.
