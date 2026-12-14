# Embedy i udostępnianie (Discord, Facebook, X, strony WWW)

incommon ma publiczne powierzchnie share/embed serwowane przez serwer
(`apps/server/src/embed.ts`). Dzięki nim link do posta lub profilu
wklejony na Discordzie, Facebooku, X, Telegramie itd. renderuje się jako
karta z treścią, a post lub profil można osadzić na dowolnej stronie.

W aplikacji: przycisk **Share** przy poście i na profilu otwiera dialog
z podglądem karty, kopiowaniem linku, przyciskami Facebook / X /
Telegram / WhatsApp / LinkedIn / Email oraz kodem embeda (iframe albo
script) z wyborem motywu light / dark / auto. Discord nie ma przycisku
share — dialog kopiuje link i podpowiada wklejenie go na kanale; embed
renderuje wtedy sam Discord na podstawie meta Open Graph.

## Linki share (Open Graph + Twitter Card)

| URL | Co pokazuje |
| --- | --- |
| `GET /s/posts/:id` | Karta posta: `og:type=article`, treść jako opis, autor, data, obraz OG, link oEmbed. Człowiek jest przekierowany na `/posts/:id` w aplikacji. |
| `GET /s/users/:username` | Karta profilu: `og:type=profile`, bio jako opis, avatar albo obraz OG. Przekierowanie na profil w aplikacji. |
| `GET /s/` (też `/s`, `/s/home`) | Karta strony głównej. |

To te linki (`/s/...`, na originie serwera) należy wklejać na Discordzie
i Facebooku — nie linki do SPA, która wymaga logowania i nie ma meta
dla crawlerów. Nieistniejący post/profil zwraca 404 z `noindex`.

Obraz OG: jeśli autor ma avatar (raster pod URL), jest używany jako
`og:image`. W przeciwnym razie serwer generuje kartę SVG 1200×630:
`/og/posts/:id.svg`, `/og/users/:username.svg`, `/og/default.svg`.
**Ograniczenie:** Facebook słabo obsługuje SVG w `og:image` i może
pokazać kartę bez obrazu (tytuł i opis działają normalnie). Discord i X
radzą sobie z tym lepiej, ale też nie jest to gwarantowane. Rasterowy
PNG wymagałby zależności graficznej albo pliku binarnego w repo —
świadomie odłożone; avatar użytkownika ma pierwszeństwo, gdy istnieje.

## oEmbed

```
GET /oembed?url=<share-url>&format=json[&maxwidth=560]
```

Zwraca oEmbed 1.0 `type: "rich"` z `provider_name`, `author_name`,
`author_url` oraz `html` zawierającym iframe embeda. Akceptowane są
tylko własne ścieżki `/s/posts/:id` i `/s/users/:username` (host może
być originem weba albo serwera). Inny format niż `json` → 501.
Strony share deklarują endpoint przez
`<link rel="alternate" type="application/json+oembed">`, więc narzędzia
obsługujące oEmbed discovery (np. WordPress) znajdą go same.

## Embed na stronę (iframe)

```html
<iframe
  src="https://api.twoja-domena.pl/embed/posts/POST_ID?theme=auto"
  title="Post on incommon"
  width="560" height="240"
  style="border:0;max-width:100%"
  loading="lazy" allowfullscreen></iframe>

<iframe
  src="https://api.twoja-domena.pl/embed/users/NAZWA?theme=dark"
  title="Profile on incommon"
  width="560" height="220"
  style="border:0;max-width:100%"
  loading="lazy" allowfullscreen></iframe>
```

Parametr `theme`: `light`, `dark` albo `auto` (domyślnie, podąża za
`prefers-color-scheme`). Widget to samodzielny HTML z inline CSS
(design v2), bez wymaganego JS do renderu; wysyła do rodzica
`postMessage` `{type: "incommon:embed-resize", height}`. Odpowiedzi
mają `Content-Security-Policy: frame-ancestors *`, krótki publiczny
cache i `noindex`.

## Embed przez script (auto-resize)

```html
<blockquote class="incommon-embed" data-post-id="POST_ID" data-theme="auto">
  <a href="https://api.twoja-domena.pl/s/posts/POST_ID">Post on incommon</a>
</blockquote>
<script async src="https://api.twoja-domena.pl/embed.js"></script>
```

Dla profilu: `data-username="NAZWA"` zamiast `data-post-id`.
`embed.js` podmienia takie blockquote (oraz elementy z
`data-incommon-post` / `data-incommon-user`) na iframe i dopasowuje
wysokość na podstawie `postMessage`, walidując origin nadawcy.

## Model prywatności — ważne

Posty i profile są w aplikacji za logowaniem, ale powierzchnie
share/embed są **publiczne i read-only**, bo crawler Discorda ani obca
strona nie mają sesji. Udostępniane są wyłącznie dane już widoczne
zalogowanym użytkownikom:

- post: treść, autor (nazwa, @username, avatar), data, liczniki
  polubień i odpowiedzi;
- profil: nazwa, @username, avatar, bio, strona WWW, miasto/kraj,
  liczniki postów/obserwujących/obserwowanych.

**Nigdy** nie są wystawiane: e-mail, data urodzenia, płeć ani numer
telefonu (zapytania w `embed.ts` wybierają tylko publiczne pola).
Konsekwencja: kto zna link `/s/posts/:id` albo nazwę użytkownika, może
zobaczyć treść bez konta. Konta prywatne (`User.isPrivate`) są z tych
powierzchni wykluczone: ich posty i profile zwracają 404, nie ma ich
w sitemapie ani feedach, a cytat z prywatnego konta jest pomijany
w widgecie. Posty zaplanowane na przyszłość (`Post.scheduledAt`)
też są ukryte do czasu publikacji.

## Wymagania produkcyjne (env)

Bez nowych zmiennych. Serwer używa istniejących:

- `CORS_ORIGIN` — publiczny origin aplikacji web (przekierowania,
  linki w widgetach, `provider_url`);
- `BETTER_AUTH_URL` — publiczny origin serwera (linki `/s/...`,
  `/embed/...`, `/oembed`, obrazy OG);
- web: `VITE_SERVER_URL` — ten sam origin serwera, z niego budowane są
  linki share w dialogu.

W produkcji wszystkie trzy muszą być publicznymi adresami HTTPS,
inaczej crawlery nie pobiorą meta ani obrazów.

## Cytaty i ankiety w widgecie

Widget `/embed/posts/:id` pokazuje też — read-only, bez możliwości
głosowania — cytowany post (autor + treść, link do posta) oraz ankietę:
opcje z paskiem, procentem i liczbą głosów, łączną liczbą głosów i datą
zakończenia („Ends …” / „Poll ended …”). Cytat z konta prywatnego albo
post zaplanowany na przyszłość nie jest pokazywany.

## Explore i tagi (share)

| URL | Co pokazuje |
| --- | --- |
| `GET /s/explore` | Karta OG strony Explore; człowiek trafia na `/explore` w aplikacji. |
| `GET /s/tags/:tag` | Karta OG `#tag`; człowiek trafia na `/tags/:tag`. Nieprawidłowy tag → 404 z `noindex`. |

## Sitemap i robots

- `GET /sitemap.xml` — strona główna aplikacji web, `/s/explore`,
  publiczne profile (`/s/users/:username`, bez kont prywatnych, limit
  5000) i ostatnie 500 publicznych postów najwyższego poziomu
  (`/s/posts/:id`) z `lastmod`.
- `GET /robots.txt` — `Allow: /`, `Disallow: /embed/` i `/oembed`
  (widgety i endpoint oEmbed nie mają być indeksowane) oraz link
  `Sitemap:` do sitemapy na originie serwera.

## Feed RSS i JSON

| URL | Format |
| --- | --- |
| `GET /rss/users/:username.xml` | RSS 2.0, ostatnie 50 publicznych postów użytkownika (najwyższy poziom). |
| `GET /rss/tags/:tag.xml` | RSS 2.0, ostatnie 50 publicznych postów z dokładnym hashtagiem `#tag` (nie `#taggy`). |
| `GET /feed/users/:username.json` | JSON Feed 1.1, te same posty co RSS użytkownika. |

Kanał RSS ma `atom:link rel="self"`, każdy wpis `guid` (link share),
`pubDate` i autora; link wpisu prowadzi do posta w aplikacji.
Prywatny albo nieistniejący użytkownik → 404. Hashtagi są wyliczane
z treści posta (nie ma osobnej tabeli hashtagów).

## Podgląd linków (`/link-preview`)

```
GET /link-preview?url=<https://…>
→ { "url": "<finalny URL>", "title": …, "description": …, "image": …, "siteName": … }
```

Serwer pobiera stronę i zwraca metadane Open Graph (z fallbackami
Twitter Card / `<title>` / meta description); pola mogą być `null`.
CORS: tylko origin aplikacji web (`CORS_ORIGIN`), nigdy `*`.

Ochrona SSRF: tylko `http`/`https`, URL z danymi logowania odrzucany,
blokowane są `localhost`, `*.localhost`, `*.local`, nazwy jednopoziomowe
(intranet) oraz literały IP prywatne/loopback/link-local/zastrzeżone —
IPv4 (`0/8`, `10/8`, `127/8`, `169.254/16`, `172.16/12`, `192.168/16`,
CGNAT `100.64/10`, multicast/zastrzeżone) i IPv6 (`::1`, `::`,
`fc00::/7`, `fe80::/10`, multicast, adresy IPv4-mapped). Maksymalnie
3 przekierowania, każde ponownie walidowane; timeout 4 s; tylko
`text/html`; odpowiedź czytana strumieniowo do 512 KB. Błędy: 400
(niedozwolony/brakujący URL), 502 (upstream), 504 (timeout).

**Ograniczenie:** nazwy hostów nie są rozwiązywane przez DNS przed
pobraniem, więc publiczna nazwa wskazująca na adres prywatny
(DNS rebinding) nie jest wykrywana — blokowane są literały IP i nazwy
lokalne, nie wyniki DNS.

## Health

```
GET /health
→ { "status": "ok", "version": "0.1.0", "uptime": <sekundy>, "db": "ok", "timestamp": "<ISO>" }
```

`db` jest sprawdzane zapytaniem `SELECT 1` z timeoutem 2 s; przy błędzie
bazy odpowiedź to 503 ze `status: "degraded"` i `db: "error"`. Endpoint
nie ujawnia zmiennych środowiskowych ani sekretów. Wersja jest stałą
`SERVER_VERSION` w `apps/server/src/platform.ts` (`package.json` serwera
nie ma pola `version`).
