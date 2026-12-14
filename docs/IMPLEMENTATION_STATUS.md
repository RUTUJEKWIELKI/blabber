# Status wdrożenia — etapy 1–8 (po commicie 544f5ed)

Legenda: ✅ zweryfikowane end-to-end · 🟡 kod, niezweryfikowane na żywo ·
🟠 częściowe · 🔵 wymaga konfiguracji zewnętrznej · 🔴 niewdrożone.

**Nic nie ma statusu ✅**: środowisko wykonawcze nie ma Dockera, Postgresa,
Redisa, LiveKita ani bucketa, a silnik Prismy się nie pobiera (ECONNRESET).
Dowody poniżej to testy jednostkowe/integracyjne na atrapach, build i audyt
i18n. Weryfikacja e2e: `docs/verification.md`.

Weryfikacja wykonana 2026-12-14: vitest web **143/143**, node:test API
**136/136**, `vite build` OK, `scripts/check-i18n.mjs` clean,
docker-compose.yml parsuje się (8 usług). Słowniki: ~2000 kluczy × 6 języków.

## Etap 1 — dokończenie czatu
| Funkcja | Status | Dowód / ograniczenie |
|---|---|---|
| Scheduler wiadomości i publikacji | 🟡 | worker 15 s, atomowy claim, testy jobs/worker |
| Czyszczenie wygasłych + S3 GC | 🟡 | tylko klucze uploads/ bez referencji; żywy bucket niezweryfikowany |
| Redis Pub/Sub | 🟡🔵 | ioredis, REDIS_URL; fallback in-memory; żywy Redis niezweryfikowany |
| Kolejka zadań z retry | 🟡 | tabela Job, backoff, testy |
| QR zaproszeń | 🟡 | zależność qrcode, UI przy linku; skan niezweryfikowany |
| Komentarze kanałów | 🟡 | model+API+UI+SSE |
| Wyszukiwarka GIF | 🔵 | Tenor/Giphy przez klucz env; bez klucza brak przycisku |
| Własne zestawy naklejek | 🟡 | CRUD+upload+instalacja linkiem |
| Prywatne załączniki | 🟡 | mediaKey + presigned GET 1 h; pełna prywatność wymaga prywatnego bucketa |
| Sync między urządzeniami | 🟡 | SSE delivered/read/edited/deleted + resync |
| Web Push | 🔵 | VAPID env, SW handler, job; bez kluczy configured:false |
| Reconnect + dedup + optymistyczne + statusy + retry | 🟡 | backoff+jitter, clientMessageId idempotentne, testy klienta |
| Wirtualizacja historii | 🟡 | windowing >40 grup |

## Etap 2 — infrastruktura
| Funkcja | Status | Dowód / ograniczenie |
|---|---|---|
| Docker Compose (PG/Redis/MinIO/coturn/LiveKit) | 🟡 | YAML zwalidowany, nie bootowany (brak Dockera) |
| Grupowe audio/wideo, Live Rooms media, transmisje, ekran w grupie | 🟡🔵 | livekit-client UI + tokeny JWT testy 9/9; SFU niezweryfikowane |
| Wybór urządzeń, jakość, wskaźnik, redukcja szumów | 🟡 | enumerateDevices/constraints w UI |
| Poczekalnia i kontrola uczestników | 🟡 | waiting/approve/role; awans mówcy po rejoin |
| Krótkotrwałe poświadczenia TURN | 🟡 | coturn REST HMAC, testy wektora |
| Konfiguracja produkcyjna | 🟡 | docs/production.md, do potwierdzenia na hoście |
| E2EE | 🔴 | osobny projekt, docs/e2ee-plan.md; zero deklaracji |

## Etap 3 — społeczność
| Funkcja | Status | Dowód / ograniczenie |
|---|---|---|
| Przyjaciele, najbliżsi, listy, rocznice, urodziny, wspomnienia | 🟡 | social.* API+UI /friends, testy 19/19 |
| Posty tylko dla znajomych | 🟡 | widoczność egzekwowana w feedach, extras i embedach |
| Stories 2.0 (edytor, ankiety/quizy/pytania, odliczanie, DM reakcje, wyróżnione, archiwum, bliscy, współtworzone, wideo, odbiorcy) | 🟡 | canvas editor, audience serwerowo; odliczanie bez powiadomienia |
| Profile 3.0 (układ, About, muzyka, wyróżnione, motyw, księga gości, zainteresowania, zaimki, odznaki, QR, podgląd jako inny) | 🟡 | ProfileMeta + UI |
| Weryfikacja domeny | 🔵 | DNS TXT/metatag z ochroną SSRF; wymaga domeny użytkownika |
| Edytor (wątki, artykuły, galerie, spoilery, ostrzeżenia, autosave, czas czytania, podgląd, polityki odpowiedzi/cytowania, zamykanie, pin odpowiedzi, diff) | 🟡 | markdown-lite własny renderer, escape testy |
| Tłumaczenie posta | 🔵 | LibreTranslate env; bez klucza przycisk ukryty |

## Etap 4 — unikalne
| Funkcja | Status | Dowód / ograniczenie |
|---|---|---|
| Daily Question | 🟡 | odpowiedzi, archiwum, propozycje, moderacja staff, podobni (scoring testy) |
| Common Ground 2.0 | 🟡 | katalog+24, własne zainteresowania, wyjaśnienia, startery rozmowy, cele, ukrycie/widoczność |
| Common Projects | 🟡 | role, zgłoszenia, tablica zadań, czat projektu, pliki, aktualizacje |
| Time Capsule | 🟠 | treść zapieczętowana w API do terminu; otwieranie lazy przy odczycie, media publiczne URL-e |
| Quiet Mode | 🟡 | statystyki/trendy/chronologia/infinite scroll/harmonogram/limit |
| Ask Me | 🟡 | anonimowe z limitami i block-check, moderacja, publiczne odpowiedzi |

## Etap 5 — konto
| Funkcja | Status | Dowód / ograniczenie |
|---|---|---|
| Weryfikacja e-mail, reset hasła | 🔵 | better-auth + własny klient SMTP (smoke na fake SMTP); bez SMTP link w logu |
| OAuth Google/GitHub/Apple | 🔵 | providery tylko z kluczami env |
| 2FA TOTP + kody odzyskiwania | 🟡 | plugin better-auth, krok logowania w UI |
| Passkeys | 🔴 | brak w better-auth core 1.7.30; wymaga @better-auth/passkey |
| Urządzenia, alerty logowań, multi-account | 🟡 | LoginEvent, multiSession plugin |
| Dezaktywacja, usuwanie z grace 30 dni | 🟡 | job account-delete + sweep; posty dezaktywowanego nadal w feedach 🟠 |
| Centrum prywatności, widoczność pól, eksport z mediami | 🟡 | egzekwowane w DTO i embedach |

## Etap 6 — admin
| Funkcja | Status | Dowód / ograniczenie |
|---|---|---|
| Dashboard DAU/WAU/MAU/retencja, użytkownicy, posty, społeczności | 🟡 | prawdziwe zapytania DB, testy uprawnień 16/16 |
| Zgłoszenia, ostrzeżenia, zawieszenia, odwołania | 🟡 | zawieszenie egzekwowane w protectedProcedure |
| Role/uprawnienia, audit log, odznaki, weryfikacja, ogłoszenia, pytania dnia, flagi, konserwacja, błędy, stan usług, storage, wersje | 🟡 | 40 procedur admin.* |
| Ukrywanie postów przez moderację | 🟠 | decyzja zapisana, feedy nie filtrują ukrytych (usuwanie działa) |

## Etap 7 — Design v3
| Funkcja | Status | Dowód / ograniczenie |
|---|---|---|
| Tokeny, typografia, onboarding, tablet, dolna nawigacja, gesty | 🟡 | testy logiki swipe/onboardingu |
| Command palette Ctrl/Cmd+K, hover card, interaktywne powiadomienia, skeletony, undo, empty states, ilustracje SVG | 🟡 | undo usuwania odroczone (brak soft-delete) |
| WCAG 2.2 AA | 🟠 | focus/cele/aria w kodzie; brak audytu na żywo, nie deklarujemy AA |

## Etap 8 — weryfikacja
| Funkcja | Status | Dowód / ograniczenie |
|---|---|---|
| Testy jednostkowe/API/build/audyt i18n | 🟡 | 143/143 + 136/136 + build + audyt clean |
| E2E Playwright (auth, post, chat 2 konta, upload, offline, języki, viewporty) | 🟠 | scenariusze w e2e/, wymagają compose + @playwright/test |
| Migracje na czystej bazie, WebRTC 2 przeglądarki, multi-instance, wydajność/a11y na żywo | 🔴 | scripts/verify-migrations.sh przygotowany; wymaga środowiska z Dockerem |

## Migracje do zastosowania (kolejność)
20261213120000_mega_update, 20261214010000_sixty_seven,
20261214160000_banner_url, 20261214210000_chat, 20261215010000_etap1,
20261215020000_live, 20261215030000_admin, 20261215040000_unique,
20261215050000_social, 20261215060000_account.
Przed deployem: `pnpm install`, `pnpm run db:generate`, migracje.
