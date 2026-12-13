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
zobaczyć treść bez konta. Jeśli kiedyś pojawią się konta prywatne,
te trasy muszą je respektować.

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
