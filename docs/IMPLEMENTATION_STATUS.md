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

## Beta 1+2 — zaległości + CI (2026-12-16, docs/beta1-notes.md)
| Funkcja | Status | Dowód / ograniczenie |
|---|---|---|
| Passkeys (@better-auth/passkey, UI ustawień + logowanie) | 🔵 | plugin+klient+UI; ceremonia wymaga HTTPS/localhost, niezweryfikowana na żywo |
| Posty ukryte przez admina filtrowane wszędzie | 🟡 | helper post-visibility, relacje FK PostModeration/ReportReview; feedy/search/RSS/embedy/extras |
| Soft-delete postów + kosz + purge 30d | 🟡 | deletedAt, UI kosza, scheduler trash-purge; purge kasuje odpowiedzi (cascade) |
| Time Capsule scheduler + powiadomienie | 🟡 | worker tick + job capsule-open, lazy-open jako safety net; testy atrapowe |
| Powiadomienie o końcu odliczania Stories | 🟡 | story_interaction.notifiedAt claim, powiadomienie+realtime+push |
| S3 GC: 20 źródeł referencji, dry-run | 🟡 | S3_GC_DRY_RUN, tylko uploads/, błąd źródła = nie kasować |
| Optymalizacja zapytań admina | 🟡 | agregacje/paginacja w SQL, koniec capa 500 zgłoszeń |
| Docker: piny obrazów, Redis requirepass, silo zamiast MinIO | 🟡 | obrazy MinIO usunięte z Docker Huba (2026); boot niezweryfikowany (brak Dockera) |
| Audyt migracji + baseline + verify-migrations.sh | 🟡 | scripts/audit-migrations.mjs 118/118; baseline naprawia deploy od pustej bazy |
| GitHub Actions CI (typecheck/testy/build/migracje/e2e) | 🟡 | .github/workflows/ci.yml; pierwszy przebieg na GitHubie niezweryfikowany |

## Beta 3+4 — audyt i wydajność (docs/audit-beta.md, docs/performance.md)
| Funkcja | Status | Dowód / ograniczenie |
|---|---|---|
| Audyt aplikacji + naprawy (deep-linki returnTo, martwy endpoint, 404 Link, zależności) | 🟡 | lista napraw w audit-beta.md; API bez UI udokumentowane |
| Bundle: entry 1347→296 kB, lazy słowniki de/es/fr/uk, livekit lazy, vendor chunki | 🟡 | vite build liczby w performance.md |
| N+1 chat (listConversations/unread/catalog) | 🟡 | batch/groupBy, kształty odpowiedzi bez zmian, testy chat |
| Indeksy DB + pg_trgm | 🟡 | migracja 20261216040000_perf_indexes, niezastosowana, brak EXPLAIN |
| Kompresja obrazów klienta WebP, React Query staleTime, memo PostCard | 🟡 | testy jednostkowe kompresji |
| Core Web Vitals pomiar | 🟡🔵 | PerformanceObserver; raportowanie tylko z VITE_WEB_VITALS_ENDPOINT |
| Lighthouse | 🔴 | skrypt przygotowany, wyników NIE zmierzono (brak przeglądarki) |

## Beta 5+6 — codzienne i wyróżniające (docs/beta5-6.md)
| Funkcja | Status | Dowód / ograniczenie |
|---|---|---|
| Notification Center 2.0, Search 2.0, Media Center, Personalizacja | 🟡 | backend+UI+i18n 185 kluczy ×6; migracja 20261216050000_beta_daily niezastosowana |
| Common Goals/Polls/Map/Journal/Challenges/Rewind | 🟡 | /common, testy helperów 13/13; mapa = lista regionów świadomie |

## Beta 7 — premiera (docs/beta-readiness.md, docs/deployment.md)
| Funkcja | Status | Dowód / ograniczenie |
|---|---|---|
| Zaproszenia zamkniętej bety, waitlist, invite-only, odznaka Beta Tester | 🟡🔵 | atomowe zużycie kodów, testy 8/8; wymaga migracji 20261216070000_beta_launch |
| Feedback w aplikacji, changelog, help, tour, status usług, PWA update prompt | 🟡 | UI+API, build OK; e2e niezweryfikowane |
| Backup/restore skrypty, rollback plan | 🟡 | scripts/backup.sh, restore.sh; test przywracania wymaga bazy |

## Weryfikacja Beta (2026-12-14)
vitest web **164/164**, API node:test **167/167**, vite build OK,
check-i18n clean, audyt migracji 118/118. Nic ✅ — CI na GitHubie,
migracje na żywej bazie, passkey ceremony i Lighthouse niezweryfikowane.
Nowe migracje Beta: 20261213000000_baseline_initial,
20261216040000_perf_indexes, 20261216050000_beta_daily,
20261216070000_beta_launch, 20261216100000_beta1_passkeys_soft_delete
(łącznie z wcześniejszymi 10 — wszystkie do zastosowania przed betą).

## Beta RC1 (po b752e33 + 6667809)

Raport: `docs/RC1_REPORT.md`. Lokalna weryfikacja bez GitHub Actions
(`pnpm verify:all`, `beta:check`, compose testowy z Mailpit), atomowe
zaproszenia z rezerwacjami, rate limity Redis, kolejka e-maili, S3 doctor,
circuit breakery, scheduler lease + graceful shutdown, seed demo
(50/500/1020, tylko local/test), scenariusze Playwright A–H (204 testy,
niewykonane), statyczny audyt wizualny, deploy jednym poleceniem z Caddy,
monitoring admina, `docs/START-HERE.md`. Testy: web 164/164, API 190/190,
build OK, audyt i18n czysty. Status całości 🟡 — brak weryfikacji e2e
na żywej infrastrukturze; Lighthouse niezmierzony; E2EE 🔴 (osobny projekt).
