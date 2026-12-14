# Roadmap incommon

Stan szczegółowy: `docs/IMPLEMENTATION_STATUS.md`.

## Zrobione w kodzie (niezweryfikowane e2e)
Etapy 1–7: niezawodność czatu (scheduler/jobs/Redis/QR/komentarze/GIF/
naklejki/prywatne załączniki/push), infra compose+LiveKit, społeczność
(przyjaciele/Stories 2.0/Profile 3.0/edytor), unikalne (Daily Question,
Common Ground 2.0, Projects, Time Capsule, Quiet Mode, Ask Me), konto
(e-mail/OAuth/2FA/multi-account/prywatność), panel /admin, Design v3.

## Następne kroki (kolejność)
1. **Weryfikacja produkcyjna (Etap 8)**: docker compose, migracje na czystej
   bazie (`scripts/verify-migrations.sh`), E2E Playwright, WebRTC/LiveKit
   między przeglądarkami, multi-instance z Redisem. Instrukcja:
   `docs/verification.md`.
2. Passkeys (`@better-auth/passkey`), filtrowanie ukrytych postów w feedach,
   job otwierania kapsuł czasu, powiadomienia odliczania Stories,
   soft-delete postów dla pełnego undo.
3. E2EE jako osobny projekt bezpieczeństwa (`docs/e2ee-plan.md`) — bez
   deklaracji przed wdrożeniem i audytem.
4. Skalowanie: agregaty SQL dla admina, GC obiektów S3, przypięcie wersji
   obrazów compose, hasło Redisa.
