# Upload zdjęć (S3, presigned PUT)

Zdjęcia (posty, awatar, banner profilu) trafiają bezpośrednio z przeglądarki
do bucketu S3 lub kompatybilnego (MinIO, Cloudflare R2, Supabase Storage).
Serwer nie przyjmuje bajtów pliku — tylko wystawia krótkotrwały, podpisany
URL do zapisu. Implementacja: `packages/api/src/lib/s3.ts` +
`packages/api/src/routers/upload.ts`.

Upload jest **opcjonalny**: bez konfiguracji S3 aplikacja działa normalnie,
a procedura uploadu zwraca błąd `Image uploads are not configured`
(`PRECONDITION_FAILED`).

## Flow

1. Klient (zalogowany) woła tRPC `upload.createPresignedUpload`:
   ```ts
   { contentType: "image/png", size: 123456, purpose: "post" | "avatar" | "banner" }
   ```
2. Serwer waliduje typ i rozmiar, sprawdza limit zapytań, generuje klucz
   `uploads/<userId>/<uuid>.<ext>` i zwraca:
   ```ts
   { uploadUrl, publicUrl, key, expiresIn: 300 }
   ```
3. Klient robi `PUT uploadUrl` z bajtami pliku w ciągu 300 s. **Musi wysłać
   dokładnie te nagłówki** (są częścią podpisu; inny nagłówek = `403`):
   - `Content-Type: <ten sam typ co w kroku 1>`
   - `Cache-Control: public, max-age=31536000, immutable`
   - `Content-Length` ustawia przeglądarka — musi równać się `size` z kroku 1
     (podpis wymusza dokładny rozmiar, więc nie da się wgrać większego pliku
     niż zadeklarowany).
4. Po udanym PUT klient zapisuje `publicUrl` tam, gdzie zdjęcie ma się
   pojawić: `imageUrl` posta, `image` (awatar) albo `bannerUrl` profilu
   (`user.updateProfile`, `null` usuwa banner).

Błędy procedury (komunikaty są kontraktem z UI, który mapuje je na i18n):

| Kod tRPC | Komunikat | Kiedy |
| --- | --- | --- |
| `PRECONDITION_FAILED` | `Image uploads are not configured` | brak konfiguracji S3 |
| `BAD_REQUEST` | `Unsupported image type` | typ spoza allowlisty |
| `PAYLOAD_TOO_LARGE` | `Image is too large` | rozmiar ponad limit |
| `TOO_MANY_REQUESTS` | `Too many uploads, try again later` | ponad 30 presignów / 10 min na użytkownika |

Dozwolone typy: `image/jpeg`, `image/png`, `image/webp`, `image/gif`,
`image/avif`. SVG jest celowo niedozwolony (wektor XSS przy publicznym
odczycie z tej samej domeny co bucket/CDN).

## Konfiguracja (env)

Zmienne czyta `@blabber/api` bezpośrednio z `process.env` (nie przez
wygenerowane varlock `ENV`), zadeklarowane jako `@optional`
w `apps/server/.env.schema`. Serwer ładuje też zwykły `.env` przez
`dotenv/config` (nie nadpisuje istniejących wartości; walidacja varlock
działa jak wcześniej).

| Zmienna | Domyślnie | Opis |
| --- | --- | --- |
| `S3_BUCKET` | `assets` | nazwa bucketu |
| `S3_ENDPOINT` | — | endpoint dla storage kompatybilnego z S3 (MinIO/R2/Supabase); brak = AWS S3 |
| `S3_REGION` | — | region; ma pierwszeństwo przed `AWS_REGION` |
| `AWS_REGION` | — | region (fallback) |
| `AWS_ACCESS_KEY_ID` | — | klucz dostępu; bez niego działa domyślny łańcuch SDK (np. rola IAM) |
| `AWS_SECRET_ACCESS_KEY` | — | sekret |
| `S3_PUBLIC_URL` | — | publiczny base URL odczytu (CDN / publiczny URL providera); `publicUrl = <base>/<key>` |
| `S3_UPLOAD_MAX_MB` | `8` | maksymalny rozmiar zdjęcia w MiB |
| `S3_UPLOADS_ENABLED` | — | `true` jawnie włącza uploady bez kluczy w env (czysty AWS + rola IAM) |

Uploady uznawane są za skonfigurowane, gdy ustawione są **oba** klucze
(`AWS_ACCESS_KEY_ID` + `AWS_SECRET_ACCESS_KEY`), **albo** `S3_ENDPOINT`,
**albo** `S3_UPLOADS_ENABLED=true`. Sam region nie wystarcza.

Klient S3 tworzony jest leniwie (`forcePathStyle: true`), więc adresowanie
jest path-style: `<endpoint>/<bucket>/<key>`. Gdy jest endpoint, a nie ma
regionu, do podpisywania używany jest `us-east-1` (MinIO akceptuje dowolny
region; dla R2 ustaw `S3_REGION=auto`).

`publicUrl` budowany jest w kolejności: `S3_PUBLIC_URL` → path-style na
endpoincie → AWS `https://<bucket>.s3.<region>.amazonaws.com/<key>`
(region domyślnie `us-east-1` — na AWS ustaw prawdziwy region bucketu,
inaczej URL odczytu będzie zły).

### Przykłady

AWS S3 (klucze w env):

```bash
S3_BUCKET=assets
S3_REGION=eu-central-1
AWS_ACCESS_KEY_ID=...
AWS_SECRET_ACCESS_KEY=...
# opcjonalnie CDN przed bucketem:
# S3_PUBLIC_URL=https://cdn.example.com
```

AWS S3 z rolą IAM (bez kluczy):

```bash
S3_BUCKET=assets
S3_REGION=eu-central-1
S3_UPLOADS_ENABLED=true
```

MinIO (lokalnie / self-hosted):

```bash
S3_BUCKET=assets
S3_ENDPOINT=http://localhost:9000
AWS_ACCESS_KEY_ID=...
AWS_SECRET_ACCESS_KEY=...
```

Cloudflare R2:

```bash
S3_BUCKET=assets
S3_ENDPOINT=https://<account-id>.r2.cloudflarestorage.com
S3_REGION=auto
AWS_ACCESS_KEY_ID=...
AWS_SECRET_ACCESS_KEY=...
# publiczny odczyt przez domenę R2 / custom domain:
S3_PUBLIC_URL=https://images.example.com
```

Supabase Storage (S3 protocol):

```bash
S3_BUCKET=assets
S3_ENDPOINT=https://<project-ref>.supabase.co/storage/v1/s3
S3_REGION=<region projektu>
AWS_ACCESS_KEY_ID=...        # S3 access key z ustawień Storage
AWS_SECRET_ACCESS_KEY=...
S3_PUBLIC_URL=https://<project-ref>.supabase.co/storage/v1/object/public/assets
```

## Bucket: CORS i publiczny odczyt

Przeglądarka robi PUT bezpośrednio do bucketu, więc bucket musi pozwalać na
CORS z originu aplikacji. Przykładowa konfiguracja CORS (AWS S3 / MinIO;
podmień origin na produkcyjny, nie używaj `*` z credentialami — tu
credentiali nie ma, podpis jest w URL-u, ale i tak ogranicz origin):

```json
[
  {
    "AllowedOrigins": ["https://app.example.com"],
    "AllowedMethods": ["PUT"],
    "AllowedHeaders": ["content-type", "cache-control"],
    "ExposeHeaders": ["ETag"],
    "MaxAgeSeconds": 3600
  }
]
```

Odczyt jest publiczny przez `publicUrl`, więc bucket (albo prefiks
`uploads/`) musi pozwalać na publiczny `GET`, ewentualnie odczyt idzie
przez CDN ustawiony w `S3_PUBLIC_URL`. Przykładowa polityka AWS ograniczona
do prefiksu uploadów:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Principal": "*",
      "Action": "s3:GetObject",
      "Resource": "arn:aws:s3:::assets/uploads/*"
    }
  ]
}
```

Na R2 publiczny odczyt włącza się osobno (r2.dev / custom domain) i wtedy
konieczne jest `S3_PUBLIC_URL`. W MinIO: `mc anonymous set download
local/assets` albo polityka na prefiks. W Supabase bucket musi być publiczny.

Dla przyszłego bucketu prywatnego jest helper
`createPresignedDownloadUrl` (GET, 3600 s) w `lib/s3.ts` — celowo nie jest
wystawiony przez tRPC.

## Limity i bezpieczeństwo

- Rozmiar: domyślnie 8 MiB (`S3_UPLOAD_MAX_MB`), wymuszony podpisem
  (`ContentLength` jest podpisany) — bucket odrzuci inny rozmiar.
- Typ: allowlista 5 typów rastrowych, `Content-Type` też jest podpisany,
  więc obiekt ląduje z zadeklarowanym typem. Treść pliku nie jest
  weryfikowana (brak sniffingu/antywirusa) — publiczny odczyt z osobnej
  domeny/CDN ogranicza skutki ewentualnego nadużycia.
- Klucz: `uploads/<userId>/<uuid>.<ext>`, userId sanityzowany do
  `[A-Za-z0-9_-]` (brak `../`), uuid czyni klucze niezgadywalnymi i
  niezmiennymi (stąd `immutable` cache na rok).
- URL uploadu żyje 300 s i działa tylko dla zalogowanego użytkownika
  (`protectedProcedure`); rate limit 30 presignów / 10 min / użytkownik.
  Limiter jest **in-memory i per instancja serwera** — przy kilku
  instancjach efektywny limit się mnoży, a restart go zeruje.
- Presign nie tworzy obiektu: porzucone uploady nie zostawiają śmieci
  w buckecie, ale wgrane i nigdy niepodpięte zdjęcia zostają (brak GC).
  Usuwanie zdjęć/bannera nie kasuje obiektu z bucketu.
- Klucze S3 powinny mieć uprawnienia tylko do tego bucketu
  (`s3:PutObject` na `uploads/*`; `GetObject` tylko jeśli bucket prywatny).

## Baza danych

Banner profilu jako obraz: kolumna `User.bannerUrl` (nullable, obok
istniejącego `bannerStyle`), migracja
`20261214160000_banner_url` (`ALTER TABLE "user" ADD COLUMN "bannerUrl" TEXT`).
Jak pozostałe migracje: zastosować przed deployem (`db:generate` +
migracja/`db:push`).

## Testy

Czyste helpery i flow presignu (fake signer + prawdziwe podpisywanie
offline, bez kontaktu z S3):

```bash
cd packages/api
../../apps/server/node_modules/.bin/tsx --test src/lib/s3.test.ts
```
