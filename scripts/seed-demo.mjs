#!/usr/bin/env node
/**
 * Demo seed for local / test environments ONLY (RC1,
 * docs/rc1-seed-monitoring.md). Creates a realistic, deterministic
 * dataset: 50 users (PL/EN), 500 posts, 1000+ interactions, chats,
 * spaces, stories, events, projects, polls, notifications and Common
 * Ground interests — so the beta can be clicked through without an
 * empty database.
 *
 * Safety rails (all enforced before any DB connection):
 *   - SEED_DEMO=true is required for a real run;
 *   - NODE_ENV=production is refused outright;
 *   - a DATABASE_URL containing "prod"/"production" is refused outright;
 *   - a non-local DATABASE_URL host requires SEED_ALLOW_REMOTE=true
 *     (e.g. a Neon dev branch) and is still refused when it looks prod.
 *
 * Usage:
 *   node scripts/seed-demo.mjs --dry-run          # plan only, no DB
 *   SEED_DEMO=true DATABASE_URL=postgresql://…@localhost:5432/blabber \
 *     node scripts/seed-demo.mjs                  # clean demo data + seed
 *   SEED_DEMO=true DATABASE_URL=… node scripts/seed-demo.mjs --reset
 *                                                 # delete demo data only
 *   … --seed=42                                   # different dataset
 *
 * Idempotent: every demo row is reachable from users whose email ends
 * with @demo.incommon.local (plus a few marker rows: Job.dedupeKey
 * "demo:…", ErrorLog messages "[demo] …"). A normal run deletes the
 * previous demo dataset first, then inserts a fresh one with the same
 * deterministic ids. The shared Interest catalog rows are kept.
 *
 * Demo accounts (password: SEED_DEMO_PASSWORD, default "Demo1234!"):
 *   admin@demo.incommon.local      role=admin
 *   moderator@demo.incommon.local  role=moderator
 *   user@demo.incommon.local       role=user
 * Passwords are hashed with better-auth's own hashPassword
 * (better-auth/crypto) and stored as credential accounts exactly like
 * sign-up does, so login works immediately. NEVER seed these accounts
 * anywhere reachable from the internet.
 *
 * Requires the generated Prisma client: pnpm run db:generate first.
 * The client is loaded from packages/db/prisma/generated; the adapter
 * is @prisma/adapter-pg when installed, otherwise the repo default
 * PrismaNeon (works against Neon, not a plain local Postgres — see
 * docs/rc1-seed-monitoring.md).
 */
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const DEMO_EMAIL_DOMAIN = "demo.incommon.local";
const DEFAULT_SEED = 20261214;
const DEFAULT_PASSWORD = "Demo1234!";

// ---------------------------------------------------------------------------
// Guards
// ---------------------------------------------------------------------------

const LOCAL_HOSTS = new Set([
  "localhost",
  "127.0.0.1",
  "::1",
  "[::1]",
  "postgres",
  "db",
  "host.docker.internal",
]);

/**
 * Evaluate the safety rails. Returns { ok, problems[], host } — pure, so
 * --dry-run can report the verdict without touching a database.
 */
export function evaluateGuards(env) {
  const problems = [];
  if (env.NODE_ENV === "production") {
    problems.push("NODE_ENV=production — demo seed is local/test only");
  }
  if (env.SEED_DEMO !== "true") {
    problems.push("SEED_DEMO=true is required");
  }
  const url = env.DATABASE_URL?.trim();
  let host = null;
  if (!url) {
    problems.push("DATABASE_URL is not set");
  } else {
    if (/prod(uction)?/i.test(url)) {
      problems.push("DATABASE_URL contains 'prod'/'production' — refusing");
    }
    try {
      host = new URL(url).hostname.toLowerCase();
    } catch {
      problems.push("DATABASE_URL is not a valid URL");
    }
    if (host && !LOCAL_HOSTS.has(host) && env.SEED_ALLOW_REMOTE !== "true") {
      problems.push(
        `DATABASE_URL host "${host}" is not local — set SEED_ALLOW_REMOTE=true only for a disposable dev database`,
      );
    }
  }
  return { ok: problems.length === 0, problems, host };
}

// ---------------------------------------------------------------------------
// Deterministic PRNG (mulberry32) + sampling helpers. No faker dependency.
// ---------------------------------------------------------------------------

export function mulberry32(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeRng(seed) {
  const next = mulberry32(seed);
  return {
    next,
    int: (min, max) => min + Math.floor(next() * (max - min + 1)),
    pick: (list) => list[Math.floor(next() * list.length)],
    chance: (p) => next() < p,
    shuffle(list) {
      const copy = [...list];
      for (let i = copy.length - 1; i > 0; i--) {
        const j = Math.floor(next() * (i + 1));
        [copy[i], copy[j]] = [copy[j], copy[i]];
      }
      return copy;
    },
    sample(list, count) {
      return this.shuffle(list).slice(0, Math.min(count, list.length));
    },
    /** Collect `count` unique items from a generator (keyed by `keyOf`). */
    unique(count, generate, keyOf) {
      const seen = new Set();
      const out = [];
      let guard = count * 60 + 100;
      while (out.length < count && guard-- > 0) {
        const item = generate();
        if (!item) continue;
        const key = keyOf(item);
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(item);
      }
      return out;
    },
  };
}

// ---------------------------------------------------------------------------
// Content pools (PL/EN). Combinatorial templates keep 500 posts varied
// without a faker dependency or lorem ipsum.
// ---------------------------------------------------------------------------

const PL_FIRST = [
  "Anna", "Piotr", "Katarzyna", "Michał", "Magdalena", "Tomasz", "Agnieszka",
  "Paweł", "Natalia", "Marcin", "Ewa", "Krzysztof", "Joanna", "Łukasz",
  "Monika", "Adam", "Karolina", "Rafał", "Aleksandra", "Mateusz", "Zofia",
  "Jakub", "Wiktoria", "Bartosz", "Julia", "Dawid", "Hanna", "Szymon",
  "Maja", "Filip",
];
// [masculine, feminine] forms; PL_FEMALE_FIRST decides which one is used.
const PL_LAST = [
  ["Kowalski", "Kowalska"], ["Nowak", "Nowak"], ["Wiśniewski", "Wiśniewska"],
  ["Wójcik", "Wójcik"], ["Kowalczyk", "Kowalczyk"], ["Lewandowski", "Lewandowska"],
  ["Zieliński", "Zielińska"], ["Szymański", "Szymańska"], ["Woźniak", "Woźniak"],
  ["Dąbrowski", "Dąbrowska"], ["Kozłowski", "Kozłowska"], ["Jankowski", "Jankowska"],
  ["Mazur", "Mazur"], ["Krawczyk", "Krawczyk"], ["Piotrowski", "Piotrowska"],
  ["Grabowski", "Grabowska"], ["Pawlak", "Pawlak"], ["Michalak", "Michalak"],
  ["Adamczyk", "Adamczyk"], ["Wieczorek", "Wieczorek"],
];
const PL_FEMALE_FIRST = new Set([
  "Anna", "Katarzyna", "Magdalena", "Agnieszka", "Natalia", "Ewa", "Joanna",
  "Monika", "Karolina", "Aleksandra", "Zofia", "Wiktoria", "Julia", "Hanna", "Maja",
]);
const EN_FIRST = [
  "Emma", "Liam", "Olivia", "Noah", "Ava", "James", "Sophia", "Lucas",
  "Mia", "Ethan", "Isabella", "Mason", "Harper", "Logan", "Ella", "Jack",
  "Grace", "Henry", "Chloe", "Owen",
];
const EN_LAST = [
  "Smith", "Johnson", "Brown", "Taylor", "Miller", "Davies", "Wilson",
  "Evans", "Thomas", "Roberts", "Walker", "Wright", "Thompson", "White",
  "Hughes", "Edwards", "Green", "Hall", "Wood", "Harris",
];
const PL_PLACES = [
  ["Warszawa", "mazowieckie"], ["Kraków", "małopolskie"], ["Gdańsk", "pomorskie"],
  ["Wrocław", "dolnośląskie"], ["Poznań", "wielkopolskie"], ["Łódź", "łódzkie"],
  ["Szczecin", "zachodniopomorskie"], ["Lublin", "lubelskie"],
  ["Katowice", "śląskie"], ["Białystok", "podlaskie"], ["Toruń", "kujawsko-pomorskie"],
  ["Rzeszów", "podkarpackie"], ["Olsztyn", "warmińsko-mazurskie"],
  ["Opole", "opolskie"], ["Kielce", "świętokrzyskie"], ["Gorzów Wielkopolski", "lubuskie"],
];
const EN_PLACES = [
  ["London", "England", "GB"], ["Manchester", "England", "GB"],
  ["Edinburgh", "Scotland", "GB"], ["Dublin", "Leinster", "IE"],
  ["Toronto", "Ontario", "CA"], ["Vancouver", "British Columbia", "CA"],
  ["Austin", "Texas", "US"], ["Chicago", "Illinois", "US"],
  ["Seattle", "Washington", "US"], ["Sydney", "New South Wales", "AU"],
  ["Melbourne", "Victoria", "AU"], ["Berlin", "Berlin", "DE"],
];

// Mirrors packages/api/src/lib/extras.ts INTEREST_SLUGS (base catalog,
// stored in Interest/UserInterest) and lib/unique.ts
// EXTRA_INTEREST_SLUGS (stored in UserInterestExt).
const BASE_INTERESTS = [
  "music", "film", "books", "gaming", "tech", "sport", "cooking", "travel",
  "photography", "art", "science", "history", "nature", "fitness", "fashion",
  "cars", "anime", "coding", "design", "business", "education", "pets",
  "gardening", "podcasts",
];
const EXTRA_INTERESTS = [
  "hiking", "cycling", "running", "swimming", "climbing", "yoga",
  "boardgames", "chess", "comics", "theatre", "dance", "crafts", "writing",
  "poetry", "astronomy", "philosophy", "psychology", "languages", "finance",
  "startups", "ecology", "camping", "fishing", "esports",
];

const PL_BIOS = [
  "Piszę o {topic} i życiu w {city}.",
  "{topic} to moja pasja od lat. {city}.",
  "Zawodowo {topic}, po godzinach kawa i długie spacery.",
  "Miłośnik {topic}. Szukam ludzi do rozmów, nie zasięgów.",
  "Tu głównie {topic} i czasem coś zupełnie innego.",
  "Z {city} do świata. {topic}, książki, cisza.",
];
const EN_BIOS = [
  "Writing about {topic} from {city}.",
  "{topic} enthusiast. Here for conversations, not clout.",
  "By day {topic}, by night long walks and tea.",
  "Mostly {topic}, occasionally something completely different.",
  "Based in {city}. Into {topic} and slow mornings.",
];
const PL_TOPICS = [
  "programowaniu", "fotografii", "bieganiu", "gotowaniu", "muzyce",
  "książkach", "podróżach", "grach", "filmach", "ogrodnictwie", "historii",
  "nauce", "projektowaniu", "sporcie", "przyrodzie",
];
const EN_TOPICS = [
  "coding", "photography", "running", "cooking", "music", "books", "travel",
  "games", "film", "gardening", "history", "science", "design", "sport",
  "nature",
];
const PL_STATUS = [
  "na kawie", "w drodze", "czytam", "trenuję", "pracuję nad czymś nowym",
  "offline do wieczora", "słucham podcastów", "w górach",
];
const EN_STATUS = [
  "on coffee", "commuting", "reading", "training", "building something",
  "offline till evening", "listening to podcasts", "out hiking",
];

const PL_POSTS = [
  "Dziś rano {place} wyglądał jak z pocztówki. Czasem warto wstać wcześniej.",
  "Skończyłem {thing}. Mały krok, ale w dobrą stronę.",
  "Czy tylko ja uważam, że {opinion}? Dajcie znać, jak u was.",
  "Polecam {thing} każdemu, kto lubi {topic}. Sprawdzone na własnej skórze.",
  "Po tygodniu prób wreszcie działa: {thing}. Nie pytajcie, ile to trwało.",
  "Weekendowy plan: {thing} i zero powiadomień. Kto dołącza?",
  "Znalazłem dziś {thing} w miejscu, w którym bym się tego nie spodziewał.",
  "Mała rzecz, a cieszy: {thing}.",
  "Rozmowa o {topic} przy kawie > większość spotkań w kalendarzu.",
  "Testuję {thing} od miesiąca. Werdykt: zostaje ze mną na dłużej.",
  "Gdyby ktoś szukał motywacji do {topic} — to jest ten post.",
  "W {place} znów pada, więc plan B: {thing} w domu.",
  "Notatka dla siebie z przyszłości: {opinion}.",
  "Zaczynam przygodę z {topic}. Jakieś rady na start?",
  "Dzisiejszy zachód słońca nad {place} zasługiwał na osobny post.",
];
const EN_POSTS = [
  "Morning in {place} looked like a postcard today. Worth waking up early.",
  "Finally finished {thing}. Small step, right direction.",
  "Is it just me, or {opinion}? Curious how it is for you.",
  "Recommend {thing} to anyone into {topic}. Tested personally.",
  "After a week of trying, {thing} finally works. Do not ask how long it took.",
  "Weekend plan: {thing} and zero notifications. Who is in?",
  "Found {thing} today where I least expected it.",
  "Small thing, big joy: {thing}.",
  "A coffee chat about {topic} beats most calendar meetings.",
  "Been testing {thing} for a month. Verdict: it stays.",
  "If anyone needed motivation for {topic} — this is the post.",
  "Raining in {place} again, so plan B: {thing} at home.",
  "Note to future me: {opinion}.",
  "Starting with {topic}. Any advice for a beginner?",
  "Today's sunset over {place} deserved its own post.",
];
const PL_THINGS = [
  "nowy projekt poboczny", "książkę, którą odkładałem od roku",
  "trening o świcie", "domowy makaron", "porządek na biurku",
  "album ze zdjęciami z wakacji", "kurs, który ciągnął się od wiosny",
  "rower po zimie", "playlistę na długie wieczory", "rozdział powieści",
];
const EN_THINGS = [
  "a new side project", "the book I postponed for a year", "a dawn workout",
  "homemade pasta", "a clean desk", "the holiday photo album",
  "the course that dragged on since spring", "the bike after winter",
  "a playlist for long evenings", "a chapter of the novel",
];
const PL_OPINIONS = [
  "najlepsze pomysły przychodzą pod prysznicem",
  "poniedziałki powinny zaczynać się o dziesiątej",
  "herbata smakuje lepiej z ulubionego kubka",
  "spacer bez telefonu to najlepszy reset",
  "dobra rozmowa jest lepsza niż dziesięć powiadomień",
];
const EN_OPINIONS = [
  "the best ideas arrive in the shower",
  "Mondays should start at ten",
  "tea tastes better from a favourite mug",
  "a walk without a phone is the best reset",
  "one good conversation beats ten notifications",
];
const PL_REPLIES = [
  "Dokładnie tak! U mnie to samo.", "Świetny punkt, nie pomyślałem o tym.",
  "Zgadzam się w stu procentach.", "A próbowałeś podejść do tego odwrotnie?",
  "To zasługuje na osobny wątek.", "Dzięki za polecenie, sprawdzę w weekend.",
  "Mam dokładnie odwrotne doświadczenie, ciekawe.", "Klasyk. Zawsze działa.",
];
const EN_REPLIES = [
  "Exactly this. Same here.", "Great point, had not thought of that.",
  "Agree one hundred percent.", "Have you tried approaching it backwards?",
  "This deserves its own thread.", "Thanks for the tip, trying it this weekend.",
  "My experience is the opposite, interesting.", "A classic. Always works.",
];
const HASHTAGS = [
  "codzienność", "weekend", "inspiracja", "społeczność", "beta", "poranek",
  "daily", "weekendvibes", "community", "morning", "slowlife", "poznajmySie",
];
const PL_MESSAGES = [
  "Hej! Widziałeś ostatni post?", "Jasne, właśnie o tym myślałem.",
  "Spotykamy się w sobotę?", "Daj znać, jak będziesz wolny.",
  "To jest świetne, dzięki!", "Haha, dokładnie tak było.",
  "Wyślę Ci link wieczorem.", "Brzmi jak plan.",
  "A co u Ciebie słychać?", "U mnie spokojnie, a u Ciebie?",
  "Musimy to powtórzyć.", "Zgadzam się, zdecydowanie.",
];
const EN_MESSAGES = [
  "Hey! Did you see the latest post?", "Yes, was just thinking about it.",
  "Are we meeting on Saturday?", "Let me know when you are free.",
  "This is great, thanks!", "Haha, exactly how it went.",
  "I will send you the link tonight.", "Sounds like a plan.",
  "How have you been?", "All calm here, and you?",
  "We have to repeat this.", "Agreed, definitely.",
];
const GROUP_NAMES = [
  ["Biegacze o świcie", "Poranne treningi i wspólne starty."],
  ["Klub książki", "Jedna książka w miesiącu, dyskusja bez spoilerów."],
  ["Foto spacery", "Wychodzimy z aparatami, wracamy ze zdjęciami."],
  ["Weekend Coders", "Side projects, code review and coffee."],
  ["Gotowanie bez stresu", "Przepisy, które zawsze wychodzą."],
  ["Board Game Nights", "Weekly tabletop sessions, beginners welcome."],
];
const CHANNEL_NAMES = [
  ["incommon — ogłoszenia", "Nowości i zmiany w becie."],
  ["Ciekawe linki", "Jeden dobry link dziennie."],
  ["Photo of the Day", "A daily photo from the community."],
  ["Muzyka na dziś", "Polecenia płyt i playlist."],
];
const SPACE_NAMES = [
  ["Sport i ruch", "Bieganie, rower, treningi."],
  ["Kultura", "Książki, film, muzyka, teatr."],
  ["Tech Corner", "Coding, gadgets and open source."],
  ["Miasto", "Życie lokalne i wydarzenia."],
  ["Outdoors", "Hiking, camping and nature."],
  ["Kuchnia", "Przepisy i wspólne gotowanie."],
];
const EVENT_TITLES = [
  ["Poranny bieg nad rzeką", "5 km spokojnym tempem, potem kawa."],
  ["Spotkanie klubu książki", "Omawiamy książkę miesiąca."],
  ["Foto spacer po starym mieście", "Aparaty i telefony mile widziane."],
  ["Community picnic", "Bring a blanket and something to share."],
  ["Warsztaty: fotografia mobilna", "Kompozycja i światło w praktyce."],
  ["Board game evening", "We bring the games, you bring the snacks."],
  ["Wspólne gotowanie: makarony", "Robimy makaron od zera."],
  ["Sunrise hike", "Early start, headlamps required."],
  ["Wieczór filmowy", "Klasyka kina i dyskusja po seansie."],
  ["Coding dojo", "Pair programming on small katas."],
  ["Sprzątanie parku", "Rękawice i worki zapewniamy."],
  ["Language exchange", "Polish-English conversation practice."],
];
const PROJECT_TITLES = [
  ["Mapa lokalnych kawiarni", "Wspólnie zbieramy miejsca warte polecenia."],
  ["Open-source habit tracker", "A tiny tracker with no accounts and no ads."],
  ["Książka kucharska społeczności", "Przepisy od członków, wydanie PDF."],
  ["Photo walk archive", "Collecting the best shots from our walks."],
  ["Nauka hiszpańskiego w 90 dni", "Codzienne mini-lekcje i rozmowy."],
  ["Community garden planner", "Planning beds, seeds and watering rota."],
  ["Podcast o małych miastach", "Rozmowy z mieszkańcami, co dwa tygodnie."],
  ["Retro game jam", "One weekend, one tiny game, lots of fun."],
];
const POLL_QUESTIONS = [
  ["Kawa czy herbata?", ["Kawa", "Herbata", "Zależy od dnia"]],
  ["Najlepsza pora na trening?", ["Rano", "Po południu", "Wieczorem"]],
  ["Paper book or ebook?", ["Paper", "Ebook", "Audiobook"]],
  ["Weekend w górach czy nad morzem?", ["Góry", "Morze", "Zostaję w mieście"]],
  ["Tabs or spaces?", ["Tabs", "Spaces", "Whatever the formatter says"]],
  ["Czytać rano czy wieczorem?", ["Rano", "Wieczorem", "W drodze"]],
];
const COMMON_POLL_QUESTIONS = [
  ["Jak często zaglądasz do incommon?", ["Codziennie", "Kilka razy w tygodniu", "Raz w tygodniu"]],
  ["What should the community do next?", ["A meetup", "A photo contest", "A reading club"]],
  ["Ulubiony format postów?", ["Krótkie myśli", "Dłuższe wpisy", "Zdjęcia", "Ankiety"]],
  ["Best time for a community call?", ["Weekday evening", "Saturday morning", "Sunday evening"]],
  ["Czy robimy wyzwanie 30 dni?", ["Tak, wchodzę", "Może", "Nie tym razem"]],
  ["Favourite season for events?", ["Spring", "Summer", "Autumn", "Winter"]],
];
const GOAL_TITLES = [
  ["30 dni biegania", "running"], ["Przeczytać 12 książek", "books"],
  ["100 zdjęć z miasta", "photography"], ["Learn to bake bread", "cooking"],
  ["Codziennie 15 minut języka", "languages"],
];
const STORY_TEXTS = [
  "Dzień dobry!", "Kawa i plan na dziś", "Zachód słońca", "Trening zaliczony",
  "Good morning!", "Coffee first", "Sunset walk", "Workout done",
  "Czytam w parku", "Reading in the park",
];
const STORY_BG = ["#1d3b2a", "#7a3b1d", "#22304a", "#4a2240", "#14532d", "#713f12"];
const NOTE_TEXTS = [
  "na kawie ☕", "czytam 📚", "w drodze 🚲", "offline", "nowy projekt!",
  "coffee first", "reading", "out running", "back soon", "building…",
];
const DAILY_QUESTIONS = [
  "Jaka mała rzecz poprawiła Ci dziś humor?",
  "What is one thing you learned this week?",
  "Gdzie najchętniej spędzasz wolny poranek?",
  "Which book would you recommend to a stranger?",
  "Co ostatnio ugotowałeś po raz pierwszy?",
  "What does a perfect Sunday look like for you?",
  "Jaką umiejętność chciałbyś opanować w tym roku?",
];
const REACTION_EMOJI = ["❤️", "😂", "👍", "🔥", "🎉", "👏"];

function slugify(value) {
  return value
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/ł/g, "l")
    .replace(/Ł/g, "L")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ".")
    .replace(/^\.+|\.+$/g, "");
}

function fill(template, slots) {
  return template.replace(/\{(\w+)\}/g, (_, key) => slots[key] ?? "");
}

// ---------------------------------------------------------------------------
// Plan builder (pure): every row the seed will insert, deterministic for a
// given seed + "now". --dry-run prints this plan without a database.
// ---------------------------------------------------------------------------

export function buildPlan(seed = DEFAULT_SEED, now = new Date()) {
  const rng = makeRng(seed);
  const nowMs = now.getTime();
  const daysAgo = (days, jitterHours = 12) =>
    new Date(nowMs - days * 86400_000 - rng.int(0, jitterHours * 3600_000));
  const hoursAgo = (hours) => new Date(nowMs - hours * 3600_000 - rng.int(0, 1800_000));
  const daysAhead = (days) => new Date(nowMs + days * 86400_000 + rng.int(0, 43200_000));

  // --- users: admin, moderator, user + 47 generated (PL ~60%) ---
  const users = [];
  const staff = [
    { username: "admin", name: "Demo Admin", role: "admin", lang: "pl" },
    { username: "moderator", name: "Demo Moderator", role: "moderator", lang: "pl" },
    { username: "user", name: "Demo User", role: "user", lang: "en" },
  ];
  const usedUsernames = new Set(staff.map((s) => s.username));
  for (let i = 0; i < 50; i++) {
    const isStaff = i < staff.length;
    const lang = isStaff ? staff[i].lang : rng.chance(0.6) ? "pl" : "en";
    let name;
    let username;
    if (isStaff) {
      name = staff[i].name;
      username = staff[i].username;
    } else {
      const first = rng.pick(lang === "pl" ? PL_FIRST : EN_FIRST);
      const last =
        lang === "pl"
          ? rng.pick(PL_LAST)[PL_FEMALE_FIRST.has(first) ? 1 : 0]
          : rng.pick(EN_LAST);
      name = `${first} ${last}`;
      username = slugify(`${first}.${last}`);
      let suffix = 2;
      while (usedUsernames.has(username)) username = `${slugify(`${first}.${last}`)}${suffix++}`;
      usedUsernames.add(username);
    }
    const place =
      lang === "pl"
        ? (() => { const [city, region] = rng.pick(PL_PLACES); return { city, region, country: "PL" }; })()
        : (() => { const [city, region, country] = rng.pick(EN_PLACES); return { city, region, country }; })();
    const topic = rng.pick(lang === "pl" ? PL_TOPICS : EN_TOPICS);
    const createdAt = daysAgo(rng.int(5, 90));
    users.push({
      id: `demo-user-${String(i + 1).padStart(3, "0")}`,
      name,
      username,
      email: `${username}@${DEMO_EMAIL_DOMAIN}`,
      emailVerified: true,
      role: isStaff ? staff[i].role : "user",
      verified: isStaff || rng.chance(0.15),
      isPrivate: !isStaff && rng.chance(0.08),
      bio: fill(rng.pick(lang === "pl" ? PL_BIOS : EN_BIOS), { topic, city: place.city }),
      city: place.city,
      region: place.region,
      country: place.country,
      statusText: rng.chance(0.5) ? rng.pick(lang === "pl" ? PL_STATUS : EN_STATUS) : null,
      birthdayDay: rng.chance(0.6) ? rng.int(1, 28) : null,
      birthdayMonth: rng.chance(0.6) ? rng.int(1, 12) : null,
      showBirthday: rng.chance(0.4),
      createdAt,
      updatedAt: createdAt,
      lang,
    });
  }
  const userIds = users.map((u) => u.id);
  const byId = new Map(users.map((u) => [u.id, u]));
  const randomUser = () => rng.pick(users);
  const otherUser = (id) => {
    let candidate = randomUser();
    while (candidate.id === id) candidate = randomUser();
    return candidate;
  };

  // --- Common Ground interests ---
  const interests = BASE_INTERESTS.map((slug, i) => ({
    id: `demo-interest-${slug}`,
    slug,
    labelKey: null,
    createdAt: daysAgo(120),
    position: i,
  }));
  const userInterests = [];
  const userInterestsExt = [];
  for (const user of users) {
    for (const slug of rng.sample(BASE_INTERESTS, rng.int(3, 8))) {
      userInterests.push({ userId: user.id, slug, createdAt: user.createdAt });
    }
    for (const slug of rng.sample(EXTRA_INTERESTS, rng.int(0, 4))) {
      userInterestsExt.push({ userId: user.id, slug, createdAt: user.createdAt });
    }
  }

  // --- posts: 380 top-level + 120 replies, 20 polls, 30 quotes ---
  const posts = [];
  const pollOptions = [];
  const pollVotes = [];
  const postText = (user) => {
    const pl = user.lang === "pl";
    const text = fill(rng.pick(pl ? PL_POSTS : EN_POSTS), {
      place: user.city,
      thing: rng.pick(pl ? PL_THINGS : EN_THINGS),
      topic: rng.pick(pl ? PL_TOPICS : EN_TOPICS),
      opinion: rng.pick(pl ? PL_OPINIONS : EN_OPINIONS),
    });
    return rng.chance(0.35) ? `${text} #${rng.pick(HASHTAGS)}` : text;
  };
  // A few prolific authors make feeds feel real.
  const authorPool = [...users, ...rng.sample(users, 15), ...rng.sample(users, 5)];
  const topPosts = [];
  for (let i = 0; i < 380; i++) {
    const author = rng.pick(authorPool);
    const createdAt = daysAgo(rng.int(0, 60), 23);
    const post = {
      id: `demo-post-${String(i + 1).padStart(4, "0")}`,
      content: postText(author),
      authorId: author.id,
      parentId: null,
      quotedPostId: null,
      viewCount: rng.int(3, 900),
      pinnedAt: null,
      createdAt,
      updatedAt: createdAt,
    };
    posts.push(post);
    topPosts.push(post);
  }
  for (const post of rng.sample(topPosts, 30)) {
    const quoted = rng.pick(topPosts);
    if (quoted.id !== post.id && quoted.createdAt < post.createdAt) {
      post.quotedPostId = quoted.id;
    }
  }
  for (const post of rng.sample(topPosts, 5)) post.pinnedAt = post.createdAt;
  const pollPosts = rng.sample(topPosts, 20);
  pollPosts.forEach((post, pollIndex) => {
    const [question, options] = POLL_QUESTIONS[pollIndex % POLL_QUESTIONS.length];
    post.content = question;
    post.pollEndsAt = daysAhead(rng.int(1, 6));
    const optionRows = options.map((label, position) => ({
      id: `demo-pollopt-${pollIndex + 1}-${position + 1}`,
      postId: post.id,
      label,
      position,
    }));
    pollOptions.push(...optionRows);
    for (const voter of rng.sample(users, rng.int(5, 25))) {
      pollVotes.push({
        userId: voter.id,
        postId: post.id,
        optionId: rng.pick(optionRows).id,
        createdAt: hoursAgo(rng.int(1, 48)),
      });
    }
  });
  const replyPosts = [];
  for (let i = 0; i < 120; i++) {
    const parent = rng.pick(topPosts);
    const author = otherUser(parent.authorId);
    const createdAt = new Date(
      Math.min(nowMs - 3600_000, parent.createdAt.getTime() + rng.int(1, 72) * 3600_000),
    );
    const post = {
      id: `demo-post-${String(381 + i).padStart(4, "0")}`,
      content: rng.pick(author.lang === "pl" ? PL_REPLIES : EN_REPLIES),
      authorId: author.id,
      parentId: parent.id,
      quotedPostId: null,
      viewCount: rng.int(1, 200),
      pinnedAt: null,
      createdAt,
      updatedAt: createdAt,
    };
    posts.push(post);
    replyPosts.push(post);
  }

  // --- interactions: likes 400, follows 250, reposts 100, bookmarks 150 ---
  const pairKey = (a, b) => `${a}|${b}`;
  const likes = rng.unique(400, () => {
    const user = randomUser();
    const post = rng.pick(posts);
    return post.authorId === user.id ? null : { userId: user.id, postId: post.id, createdAt: hoursAgo(rng.int(1, 24 * 30)) };
  }, (r) => pairKey(r.userId, r.postId));
  const follows = rng.unique(250, () => {
    const follower = rng.chance(0.25) ? randomUser() : rng.pick(users);
    const following = rng.chance(0.3) ? rng.pick(users.slice(0, 8)) : otherUser(follower.id);
    return follower.id === following.id
      ? null
      : { followerId: follower.id, followingId: following.id, createdAt: daysAgo(rng.int(0, 60)) };
  }, (r) => pairKey(r.followerId, r.followingId));
  const reposts = rng.unique(100, () => {
    const user = randomUser();
    const post = rng.pick(topPosts);
    return post.authorId === user.id ? null : { userId: user.id, postId: post.id, createdAt: hoursAgo(rng.int(1, 24 * 20)) };
  }, (r) => pairKey(r.userId, r.postId));
  const bookmarks = rng.unique(150, () => {
    const user = randomUser();
    const post = rng.pick(posts);
    return { userId: user.id, postId: post.id, createdAt: hoursAgo(rng.int(1, 24 * 30)) };
  }, (r) => pairKey(r.userId, r.postId));

  // --- notifications derived from the interactions above ---
  const notifications = [];
  let notifSeq = 0;
  const notify = (recipientId, actorId, type, postId, createdAt) => {
    if (recipientId === actorId) return;
    notifications.push({
      id: `demo-notif-${++notifSeq}`,
      recipientId,
      actorId,
      type,
      postId: postId ?? null,
      readAt: rng.chance(0.6) ? new Date(createdAt.getTime() + 3600_000) : null,
      createdAt,
    });
  };
  const postById = new Map(posts.map((p) => [p.id, p]));
  for (const like of rng.sample(likes, 150)) {
    notify(postById.get(like.postId).authorId, like.userId, "LIKE", like.postId, like.createdAt);
  }
  for (const follow of follows) {
    notify(follow.followingId, follow.followerId, "FOLLOW", null, follow.createdAt);
  }
  for (const reply of rng.sample(replyPosts, 80)) {
    notify(postById.get(reply.parentId).authorId, reply.authorId, "REPLY", reply.id, reply.createdAt);
  }
  for (const repost of rng.sample(reposts, 40)) {
    notify(postById.get(repost.postId).authorId, repost.userId, "REPOST", repost.postId, repost.createdAt);
  }

  // --- spaces, conversations (DM/group/channel), messages, reactions ---
  const spaces = SPACE_NAMES.map(([name, description], i) => ({
    id: `demo-space-${i + 1}`,
    name,
    description,
    ownerId: users[i % users.length].id,
    createdAt: daysAgo(rng.int(20, 80)),
  }));
  const conversations = [];
  const participants = [];
  const messages = [];
  const messageReactions = [];
  const channelComments = [];
  let convSeq = 0;
  let msgSeq = 0;
  const addConversation = ({ type, name, description, memberIds, ownerId, messageCount, isPublic, spaceId }) => {
    const id = `demo-conv-${++convSeq}`;
    const createdAt = daysAgo(rng.int(5, 70));
    const memberSet = [...new Set([ownerId, ...memberIds])];
    for (const userId of memberSet) {
      participants.push({
        conversationId: id,
        userId,
        role: userId === ownerId ? "owner" : type === "channel" ? "subscriber" : "member",
        status: "active",
        lastReadAt: hoursAgo(rng.int(0, 72)),
        joinedAt: createdAt,
      });
    }
    let lastMessageAt = createdAt;
    const convMessages = [];
    for (let i = 0; i < messageCount; i++) {
      const sender = byId.get(rng.pick(memberSet));
      const created = new Date(createdAt.getTime() + (i + 1) * rng.int(1, 10) * 3600_000);
      if (created.getTime() > nowMs - 600_000) break;
      lastMessageAt = created;
      const message = {
        id: `demo-msg-${++msgSeq}`,
        conversationId: id,
        senderId: sender.id,
        content: rng.pick(sender.lang === "pl" ? PL_MESSAGES : EN_MESSAGES),
        pinnedAt: null,
        createdAt: created,
      };
      messages.push(message);
      convMessages.push(message);
    }
    if (convMessages.length && rng.chance(0.5)) {
      rng.pick(convMessages).pinnedAt = lastMessageAt;
    }
    conversations.push({
      id,
      type,
      name: name ?? null,
      description: description ?? null,
      isPublic: Boolean(isPublic),
      spaceId: spaceId ?? null,
      createdById: ownerId,
      createdAt,
      updatedAt: lastMessageAt,
      lastMessageAt,
    });
    return { id, memberSet, convMessages };
  };
  const dmPairs = rng.unique(15, () => {
    const a = randomUser();
    const b = otherUser(a.id);
    return { a: a.id, b: b.id };
  }, (p) => [p.a, p.b].sort().join("|"));
  for (const pair of dmPairs) {
    addConversation({
      type: "dm", ownerId: pair.a, memberIds: [pair.b],
      messageCount: rng.int(12, 28), isPublic: false,
    });
  }
  GROUP_NAMES.forEach(([name, description], i) => {
    const owner = users[(i * 7 + 3) % users.length];
    addConversation({
      type: "group", name, description, ownerId: owner.id,
      memberIds: rng.sample(userIds, rng.int(5, 12)),
      messageCount: rng.int(20, 45), isPublic: i % 2 === 0,
      spaceId: i < 3 ? spaces[i].id : null,
    });
  });
  CHANNEL_NAMES.forEach(([name, description], i) => {
    const owner = users[(i * 11 + 1) % users.length];
    const { id, memberSet, convMessages } = addConversation({
      type: "channel", name, description, ownerId: owner.id,
      memberIds: rng.sample(userIds, rng.int(10, 30)),
      messageCount: rng.int(10, 22), isPublic: true,
      spaceId: i < 2 ? spaces[3 + i].id : null,
    });
    for (const message of rng.sample(convMessages, Math.min(8, convMessages.length))) {
      const author = byId.get(rng.pick(memberSet));
      channelComments.push({
        id: `demo-chcomment-${channelComments.length + 1}`,
        messageId: message.id,
        conversationId: id,
        authorId: author.id,
        content: rng.pick(author.lang === "pl" ? PL_REPLIES : EN_REPLIES),
        createdAt: new Date(message.createdAt.getTime() + rng.int(1, 24) * 3600_000),
        updatedAt: message.createdAt,
      });
    }
  });
  const reactions = rng.unique(150, () => {
    const message = rng.pick(messages);
    const user = randomUser();
    return {
      messageId: message.id,
      userId: user.id,
      emoji: rng.pick(REACTION_EMOJI),
      createdAt: hoursAgo(rng.int(0, 24 * 14)),
    };
  }, (r) => `${r.messageId}|${r.userId}|${r.emoji}`);
  messageReactions.push(...reactions);

  // --- stories + notes ---
  const stories = [];
  const storyViews = [];
  for (let i = 0; i < 40; i++) {
    const author = rng.pick(users);
    const createdAt = hoursAgo(rng.int(0, 20));
    const story = {
      id: `demo-story-${i + 1}`,
      userId: author.id,
      mediaUrl: null,
      text: rng.pick(STORY_TEXTS),
      background: rng.pick(STORY_BG),
      expiresAt: new Date(createdAt.getTime() + 24 * 3600_000),
      createdAt,
    };
    stories.push(story);
    for (const viewer of rng.sample(users, rng.int(2, 8))) {
      if (viewer.id !== author.id) {
        storyViews.push({ storyId: story.id, userId: viewer.id, createdAt: hoursAgo(rng.int(0, 10)) });
      }
    }
  }
  const notes = rng.sample(users, 15).map((user, i) => ({
    id: `demo-note-${i + 1}`,
    userId: user.id,
    text: rng.pick(NOTE_TEXTS),
    expiresAt: new Date(nowMs + rng.int(2, 20) * 3600_000),
    updatedAt: hoursAgo(rng.int(0, 10)),
  }));

  // --- events + RSVPs ---
  const events = [];
  const eventRsvps = [];
  EVENT_TITLES.forEach(([title, description], i) => {
    const organizer = rng.pick(users);
    const startsAt = daysAhead(rng.int(2, 45));
    const event = {
      id: `demo-event-${i + 1}`,
      organizerId: organizer.id,
      title,
      description,
      location: organizer.city,
      startsAt,
      endsAt: new Date(startsAt.getTime() + rng.int(1, 4) * 3600_000),
      createdAt: daysAgo(rng.int(1, 20)),
    };
    events.push(event);
    for (const user of rng.sample(users, rng.int(5, 16))) {
      eventRsvps.push({
        eventId: event.id,
        userId: user.id,
        status: rng.pick(["going", "going", "interested", "interested", "declined"]),
        createdAt: daysAgo(rng.int(0, 10)),
      });
    }
  });

  // --- projects + task boards, boards/moments ---
  const projects = [];
  const projectMembers = [];
  const projectTasks = [];
  const projectUpdates = [];
  const projectApplications = [];
  const taskTitles = [
    "Ustalić zakres", "Pierwszy szkic", "Zebrać materiały", "Review",
    "Kickoff notes", "Draft the outline", "Collect feedback", "Ship v1",
    "Podzielić zadania", "Test z użytkownikami",
  ];
  PROJECT_TITLES.forEach(([title, description], i) => {
    const owner = users[(i * 5 + 2) % users.length];
    const project = {
      id: `demo-project-${i + 1}`,
      ownerId: owner.id,
      title,
      description,
      skills: rng.sample(BASE_INTERESTS, rng.int(2, 4)),
      status: rng.pick(["open", "active", "active", "done"]),
      isPublic: true,
      lookingFor: rng.chance(0.6),
      createdAt: daysAgo(rng.int(10, 60)),
      updatedAt: daysAgo(rng.int(0, 10)),
    };
    projects.push(project);
    const members = [...new Set([owner.id, ...rng.sample(userIds, rng.int(3, 8))])];
    for (const userId of members) {
      projectMembers.push({
        projectId: project.id,
        userId,
        role: userId === owner.id ? "owner" : "member",
        joinedAt: project.createdAt,
      });
    }
    const columns = ["todo", "doing", "done"];
    for (let t = 0; t < rng.int(6, 10); t++) {
      projectTasks.push({
        id: `demo-task-${projectTasks.length + 1}`,
        projectId: project.id,
        title: rng.pick(taskTitles),
        description: null,
        column: columns[t % columns.length],
        assigneeId: rng.pick(members),
        createdById: owner.id,
        position: t,
        dueAt: rng.chance(0.5) ? daysAhead(rng.int(1, 30)) : null,
        createdAt: project.createdAt,
        updatedAt: project.updatedAt,
      });
    }
    for (let u = 0; u < rng.int(2, 4); u++) {
      projectUpdates.push({
        id: `demo-projupdate-${projectUpdates.length + 1}`,
        projectId: project.id,
        authorId: rng.pick(members),
        title: null,
        body: rng.pick(byId.get(owner.id).lang === "pl" ? PL_POSTS : EN_POSTS)
          .replace(/\{(\w+)\}/g, "projekt"),
        isPublic: true,
        createdAt: daysAgo(rng.int(0, 20)),
      });
    }
    for (const applicant of rng.sample(users, rng.int(2, 5))) {
      if (members.includes(applicant.id)) continue;
      projectApplications.push({
        id: `demo-projapp-${projectApplications.length + 1}`,
        projectId: project.id,
        userId: applicant.id,
        message: applicant.lang === "pl"
          ? "Chętnie dołączę, mam doświadczenie w tym temacie."
          : "Happy to join, I have experience with this.",
        skills: rng.sample(BASE_INTERESTS, 2),
        status: rng.pick(["pending", "pending", "accepted", "rejected"]),
        createdAt: daysAgo(rng.int(0, 15)),
        updatedAt: daysAgo(rng.int(0, 5)),
      });
    }
  });
  const boards = [];
  const boardItems = [];
  for (let i = 0; i < 10; i++) {
    const owner = rng.pick(users);
    const board = {
      id: `demo-board-${i + 1}`,
      userId: owner.id,
      name: owner.lang === "pl" ? `Inspiracje ${i + 1}` : `Inspiration ${i + 1}`,
      description: null,
      kind: i % 3 === 0 ? "moment" : "board",
      createdAt: daysAgo(rng.int(5, 50)),
    };
    boards.push(board);
    for (const post of rng.sample(topPosts, rng.int(5, 9))) {
      boardItems.push({
        id: `demo-boarditem-${boardItems.length + 1}`,
        boardId: board.id,
        postId: post.id,
        imageUrl: null,
        note: null,
        createdAt: daysAgo(rng.int(0, 20)),
      });
    }
  }

  // --- Common Polls, Common Goals, daily question, announcement, badge ---
  const commonPolls = [];
  const commonPollOptions = [];
  const commonPollVotes = [];
  COMMON_POLL_QUESTIONS.forEach(([question, options], i) => {
    const poll = {
      id: `demo-cpoll-${i + 1}`,
      authorId: rng.pick(users).id,
      question,
      mode: "single",
      anonymous: i % 2 === 0,
      closesAt: daysAhead(rng.int(2, 10)),
      createdAt: daysAgo(rng.int(0, 7)),
    };
    commonPolls.push(poll);
    const optionRows = options.map((label, position) => ({
      id: `demo-cpollopt-${i + 1}-${position + 1}`,
      pollId: poll.id,
      label,
      position,
    }));
    commonPollOptions.push(...optionRows);
    for (const voter of rng.sample(users, rng.int(8, 30))) {
      commonPollVotes.push({
        id: `demo-cpollvote-${commonPollVotes.length + 1}`,
        pollId: poll.id,
        optionId: rng.pick(optionRows).id,
        userId: voter.id,
        rank: null,
        createdAt: hoursAgo(rng.int(1, 72)),
      });
    }
  });
  const commonGoals = [];
  const commonGoalMembers = [];
  const goalCheckins = [];
  GOAL_TITLES.forEach(([title, interestSlug], i) => {
    const creator = rng.pick(users);
    const goal = {
      id: `demo-goal-${i + 1}`,
      creatorId: creator.id,
      title,
      description: null,
      interestSlug,
      targetDate: daysAhead(rng.int(20, 90)),
      isPublic: true,
      createdAt: daysAgo(rng.int(5, 40)),
      updatedAt: daysAgo(rng.int(0, 5)),
    };
    commonGoals.push(goal);
    for (const member of rng.sample(users, rng.int(4, 12))) {
      commonGoalMembers.push({ goalId: goal.id, userId: member.id, joinedAt: goal.createdAt });
      if (rng.chance(0.7)) {
        goalCheckins.push({
          id: `demo-checkin-${goalCheckins.length + 1}`,
          goalId: goal.id,
          userId: member.id,
          note: null,
          progress: rng.int(5, 95),
          createdAt: daysAgo(rng.int(0, 7)),
        });
      }
    }
  });
  const utcMidnight = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const dailyQuestions = DAILY_QUESTIONS.map((text, i) => ({
    id: `demo-dq-${i + 1}`,
    text,
    scheduledFor: new Date(utcMidnight.getTime() + i * 86400_000),
    isActive: true,
    createdById: users[0].id,
    createdAt: daysAgo(3),
    updatedAt: daysAgo(3),
  }));
  const dailyAnswers = rng.sample(users, 35).map((user, i) => ({
    id: `demo-dqa-${i + 1}`,
    questionId: dailyQuestions[0].id,
    userId: user.id,
    content: rng.pick(user.lang === "pl" ? PL_REPLIES : EN_REPLIES),
    createdAt: hoursAgo(rng.int(0, 12)),
    updatedAt: hoursAgo(rng.int(0, 6)),
  }));
  const announcements = [{
    id: "demo-announcement-1",
    title: "Witaj w becie incommon",
    body: "To są dane demonstracyjne utworzone przez scripts/seed-demo.mjs. Konta demo mają adresy @demo.incommon.local.",
    level: "info",
    isActive: true,
    startsAt: daysAgo(1),
    endsAt: daysAhead(30),
    createdById: users[0].id,
    createdAt: daysAgo(1),
    updatedAt: daysAgo(1),
  }];
  const badges = [{
    id: "demo-badge-tester",
    slug: "demo-tester",
    name: "Demo Tester",
    description: "Seeded demo account",
    icon: "◆",
    color: "#1d3b2a",
    createdAt: daysAgo(30),
    updatedAt: daysAgo(30),
  }];
  const userBadges = rng.sample(users, 12).map((user) => ({
    userId: user.id,
    badgeId: badges[0].id,
    awardedById: users[0].id,
    note: null,
    createdAt: daysAgo(rng.int(1, 20)),
  }));

  // --- live rooms (scheduled) ---
  const liveRooms = [0, 1, 2].map((i) => {
    const host = users[(i * 13 + 4) % users.length];
    return {
      id: `demo-live-${i + 1}`,
      title: ["Poranna kawa i rozmowy", "Community hangout", "Wieczór z książką"][i],
      hostId: host.id,
      isPublic: true,
      scheduledAt: daysAhead(i + 1),
      createdAt: daysAgo(rng.int(1, 10)),
    };
  });
  const liveRoomParticipants = liveRooms.flatMap((room) =>
    rng.sample(users, rng.int(3, 8)).map((user) => ({
      roomId: room.id,
      userId: user.id,
      role: user.id === room.hostId ? "host" : "listener",
      handRaised: false,
      joinedAt: room.createdAt,
    })),
  );

  // --- ops demo rows for the monitoring tab (marker-tagged) ---
  const jobTypes = ["cleanup-expired", "publish-post", "push-send", "weekly-digest", "search-alerts", "trash-purge"];
  const jobs = [];
  for (let i = 0; i < 12; i++) {
    const createdAt = hoursAgo(rng.int(1, 72));
    jobs.push({
      id: `demo-job-${i + 1}`,
      type: rng.pick(jobTypes),
      payload: { demo: true },
      status: "done",
      attempts: 1,
      maxAttempts: 5,
      runAt: createdAt,
      dedupeKey: `demo:job:${i + 1}`,
      lastError: null,
      createdAt,
      updatedAt: createdAt,
      finishedAt: new Date(createdAt.getTime() + 5000),
    });
  }
  for (let i = 0; i < 4; i++) {
    const createdAt = hoursAgo(rng.int(1, 48));
    jobs.push({
      id: `demo-job-failed-${i + 1}`,
      type: rng.pick(jobTypes),
      payload: { demo: true },
      status: "failed",
      attempts: 5,
      maxAttempts: 5,
      runAt: createdAt,
      dedupeKey: `demo:job:failed:${i + 1}`,
      lastError: "[demo] simulated failure for the monitoring tab",
      createdAt,
      updatedAt: createdAt,
      finishedAt: new Date(createdAt.getTime() + 60000),
    });
  }
  for (let i = 0; i < 3; i++) {
    // Pending but scheduled far ahead: the worker will not claim these.
    jobs.push({
      id: `demo-job-pending-${i + 1}`,
      type: "weekly-digest",
      payload: { demo: true },
      status: "pending",
      attempts: 0,
      maxAttempts: 5,
      runAt: daysAhead(30),
      dedupeKey: `demo:job:pending:${i + 1}`,
      lastError: null,
      createdAt: hoursAgo(2),
      updatedAt: hoursAgo(2),
      finishedAt: null,
    });
  }
  const errorLogs = Array.from({ length: 15 }, (_, i) => ({
    id: `demo-error-${i + 1}`,
    source: rng.pick(["trpc", "http", "server"]),
    message: `[demo] simulated error ${i + 1} for the monitoring tab`,
    stack: null,
    path: rng.pick(["post.feed", "chat.list", "user.me", null]),
    userId: rng.chance(0.5) ? rng.pick(users).id : null,
    createdAt: hoursAgo(rng.int(0, 24 * 6)),
  }));

  return {
    users, interests, userInterests, userInterestsExt,
    posts, pollOptions, pollVotes,
    likes, follows, reposts, bookmarks, notifications,
    spaces, conversations, participants, messages, messageReactions, channelComments,
    stories, storyViews, notes,
    events, eventRsvps,
    projects, projectMembers, projectTasks, projectUpdates, projectApplications,
    boards, boardItems,
    commonPolls, commonPollOptions, commonPollVotes,
    commonGoals, commonGoalMembers, goalCheckins,
    dailyQuestions, dailyAnswers, announcements, badges, userBadges,
    liveRooms, liveRoomParticipants,
    jobs, errorLogs,
  };
}

export function planCounts(plan) {
  const interactions =
    plan.likes.length + plan.follows.length + plan.reposts.length +
    plan.bookmarks.length + plan.posts.filter((p) => p.parentId).length;
  return {
    users: plan.users.length,
    posts: plan.posts.length,
    replies: plan.posts.filter((p) => p.parentId).length,
    interactions,
    likes: plan.likes.length,
    follows: plan.follows.length,
    reposts: plan.reposts.length,
    bookmarks: plan.bookmarks.length,
    notifications: plan.notifications.length,
    conversations: plan.conversations.length,
    messages: plan.messages.length,
    messageReactions: plan.messageReactions.length,
    spaces: plan.spaces.length,
    stories: plan.stories.length,
    events: plan.events.length,
    eventRsvps: plan.eventRsvps.length,
    projects: plan.projects.length,
    projectTasks: plan.projectTasks.length,
    boards: plan.boards.length,
    postPolls: new Set(plan.pollOptions.map((o) => o.postId)).size,
    pollVotes: plan.pollVotes.length,
    commonPolls: plan.commonPolls.length,
    commonPollVotes: plan.commonPollVotes.length,
    commonGoals: plan.commonGoals.length,
    userInterests: plan.userInterests.length + plan.userInterestsExt.length,
    jobs: plan.jobs.length,
    errorLogs: plan.errorLogs.length,
  };
}

// ---------------------------------------------------------------------------
// Database layer. Loaded lazily so --dry-run never needs a client or a DB.
// ---------------------------------------------------------------------------

async function loadHasher() {
  // better-auth is a dependency of packages/auth (and apps/server), not of
  // the repo root, so resolve it from there.
  for (const base of ["packages/auth/package.json", "apps/server/package.json"]) {
    try {
      const requireFrom = createRequire(join(ROOT, base));
      const resolved = requireFrom.resolve("better-auth/crypto");
      const mod = await import(pathToFileURL(resolved).href);
      if (typeof mod.hashPassword === "function") return mod.hashPassword;
    } catch {
      // try next base
    }
  }
  throw new Error(
    "Could not load better-auth/crypto (hashPassword). Run `pnpm install` first; " +
      "demo accounts must use the real better-auth hash so login works.",
  );
}

async function loadPrismaClient(databaseUrl) {
  const generatedDir = join(ROOT, "packages/db/prisma/generated");
  const entry = ["client.js", "client.mjs", "client.ts"]
    .map((name) => join(generatedDir, name))
    .find((path) => existsSync(path));
  if (!entry) {
    throw new Error(
      "Generated Prisma client not found in packages/db/prisma/generated. " +
        "Run `pnpm run db:generate` (and apply migrations) before seeding.",
    );
  }
  let PrismaClient;
  try {
    ({ PrismaClient } = await import(pathToFileURL(entry).href));
  } catch (error) {
    throw new Error(
      `Could not import the generated Prisma client (${entry}): ${error.message}. ` +
        "If it is TypeScript your Node cannot strip, run the seed via tsx: " +
        "`pnpm --filter @blabber/api exec tsx ../../scripts/seed-demo.mjs`.",
    );
  }
  const requireFromDb = createRequire(join(ROOT, "packages/db/package.json"));
  // Plain local Postgres needs the pg adapter; the repo default Neon
  // adapter only talks to Neon endpoints. Prefer pg when installed.
  try {
    const pgPath = requireFromDb.resolve("@prisma/adapter-pg");
    const { PrismaPg } = await import(pathToFileURL(pgPath).href);
    return { client: new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseUrl }) }), adapter: "@prisma/adapter-pg" };
  } catch {
    const neonPath = requireFromDb.resolve("@prisma/adapter-neon");
    const { PrismaNeon } = await import(pathToFileURL(neonPath).href);
    return { client: new PrismaClient({ adapter: new PrismaNeon({ connectionString: databaseUrl }) }), adapter: "@prisma/adapter-neon" };
  }
}

const chunk = (rows, size = 500) => {
  const out = [];
  for (let i = 0; i < rows.length; i += size) out.push(rows.slice(i, i + size));
  return out;
};

async function createMany(db, model, rows) {
  let inserted = 0;
  for (const part of chunk(rows)) {
    const result = await db[model].createMany({ data: part, skipDuplicates: true });
    inserted += result.count;
  }
  return inserted;
}

/**
 * Delete every demo row. Users are the anchor (email marker); plain-text
 * id side tables (no FK to User) are cleaned explicitly first, then the
 * user delete cascades the rest. Missing tables (migration not applied)
 * are reported as skipped instead of aborting the cleanup.
 */
async function cleanupDemo(db) {
  const demoUsers = await db.user.findMany({
    where: { email: { endsWith: `@${DEMO_EMAIL_DOMAIN}` } },
    select: { id: true },
  });
  const ids = demoUsers.map((u) => u.id);
  const report = { demoUsers: ids.length, skipped: [] };
  if (!ids.length) {
    // Still sweep marker rows that outlive users.
    await sweepMarkers(db, report);
    return report;
  }
  const demoGoals = await safeFindIds(db, "commonGoal", { creatorId: { in: ids } }, report);
  const demoQuestions = await safeFindIds(db, "dailyQuestion", { createdById: { in: ids } }, report);
  const sideTables = [
    ["dailyAnswer", { OR: [{ userId: { in: ids } }, { questionId: { in: demoQuestions } }] }],
    ["dailyQuestion", { createdById: { in: ids } }],
    ["dailyQuestionProposal", { authorId: { in: ids } }],
    ["announcement", { createdById: { in: ids } }],
    ["goalCheckin", { OR: [{ userId: { in: ids } }, { goalId: { in: demoGoals } }] }],
    ["commonGoalMember", { userId: { in: ids } }],
    ["commonGoal", { creatorId: { in: ids } }],
    ["commonPollVote", { userId: { in: ids } }],
    ["commonPoll", { authorId: { in: ids } }],
    ["projectMember", { userId: { in: ids } }],
    ["projectApplication", { userId: { in: ids } }],
    ["project", { ownerId: { in: ids } }],
    ["userInterestExt", { userId: { in: ids } }],
    ["customInterest", { ownerId: { in: ids } }],
    ["userUniquePrefs", { userId: { in: ids } }],
    ["channelComment", { authorId: { in: ids } }],
    ["messageMeta", { senderId: { in: ids } }],
    ["participantSync", { userId: { in: ids } }],
    ["stickerPackInstall", { userId: { in: ids } }],
    ["stickerPack", { ownerId: { in: ids } }],
    ["pushSubscription", { userId: { in: ids } }],
    ["notificationPref", { userId: { in: ids } }],
    ["notificationSnooze", { userId: { in: ids } }],
    ["threadMute", { userId: { in: ids } }],
    ["searchHistory", { userId: { in: ids } }],
    ["savedSearch", { userId: { in: ids } }],
    ["searchAlert", { userId: { in: ids } }],
    ["mediaPref", { userId: { in: ids } }],
    ["userPersonalization", { userId: { in: ids } }],
    ["mapOptIn", { userId: { in: ids } }],
    ["journalEntry", { userId: { in: ids } }],
    ["challengeParticipant", { userId: { in: ids } }],
    ["challenge", { creatorId: { in: ids } }],
    ["uniqueNotification", { userId: { in: ids } }],
    ["askQuestion", { OR: [{ askerId: { in: ids } }, { recipientId: { in: ids } }] }],
    ["capsuleRecipient", { userId: { in: ids } }],
    ["timeCapsule", { authorId: { in: ids } }],
  ];
  for (const [model, where] of sideTables) {
    await safeDelete(db, model, where, report);
  }
  await sweepMarkers(db, report);
  const deleted = await db.user.deleteMany({
    where: { email: { endsWith: `@${DEMO_EMAIL_DOMAIN}` } },
  });
  report.deletedUsers = deleted.count;
  return report;
}

async function safeFindIds(db, model, where, report) {
  try {
    const rows = await db[model].findMany({ where, select: { id: true } });
    return rows.map((r) => r.id);
  } catch {
    report.skipped.push(model);
    return [];
  }
}

async function safeDelete(db, model, where, report) {
  try {
    await db[model].deleteMany({ where });
  } catch {
    if (!report.skipped.includes(model)) report.skipped.push(model);
  }
}

async function sweepMarkers(db, report) {
  await safeDelete(db, "job", { dedupeKey: { startsWith: "demo:" } }, report);
  await safeDelete(db, "errorLog", { message: { startsWith: "[demo] " } }, report);
}

async function insertPlan(db, plan, password) {
  const hashPassword = await loadHasher();
  // Distinct hashes for the three named accounts; generated users share
  // one hash of the same demo password (scrypt is deliberately slow).
  const sharedHash = await hashPassword(password);
  const accounts = [];
  for (const [index, user] of plan.users.entries()) {
    accounts.push({
      id: `demo-account-${String(index + 1).padStart(3, "0")}`,
      accountId: user.id,
      providerId: "credential",
      userId: user.id,
      password: index < 3 ? await hashPassword(password) : sharedHash,
      createdAt: user.createdAt,
      updatedAt: user.createdAt,
    });
  }
  const strip = (rows, ...keys) =>
    rows.map((row) => {
      const copy = { ...row };
      for (const key of keys) delete copy[key];
      return copy;
    });
  const inserted = {};
  const put = async (label, model, rows) => {
    inserted[label] = await createMany(db, model, rows);
  };

  await put("users", "user", strip(plan.users, "lang"));
  await put("accounts", "account", accounts);
  await put("interests", "interest", strip(plan.interests, "position"));
  await put("userInterests", "userInterest", plan.userInterests);
  await put("userInterestsExt", "userInterestExt", plan.userInterestsExt);
  await put("spaces", "space", plan.spaces);
  // Parents/quoted posts first so self-referencing FKs resolve in-order.
  const sortedPosts = [...plan.posts].sort(
    (a, b) => a.createdAt - b.createdAt || (a.parentId ? 1 : -1),
  );
  await put("posts", "post", sortedPosts);
  await put("pollOptions", "pollOption", plan.pollOptions);
  await put("pollVotes", "pollVote", plan.pollVotes);
  await put("likes", "like", plan.likes);
  await put("follows", "follow", plan.follows);
  await put("reposts", "repost", plan.reposts);
  await put("bookmarks", "bookmark", plan.bookmarks);
  await put("notifications", "notification", plan.notifications);
  await put("conversations", "conversation", plan.conversations);
  await put("participants", "conversationParticipant", plan.participants);
  await put("messages", "message", plan.messages);
  await put("messageReactions", "messageReaction", plan.messageReactions);
  await put("channelComments", "channelComment", plan.channelComments);
  await put("stories", "story", plan.stories);
  await put("storyViews", "storyView", plan.storyViews);
  await put("notes", "note", plan.notes);
  await put("events", "event", plan.events);
  await put("eventRsvps", "eventRsvp", plan.eventRsvps);
  await put("projects", "project", plan.projects);
  await put("projectMembers", "projectMember", plan.projectMembers);
  await put("projectTasks", "projectTask", plan.projectTasks);
  await put("projectUpdates", "projectUpdate", plan.projectUpdates);
  await put("projectApplications", "projectApplication", plan.projectApplications);
  await put("boards", "board", plan.boards);
  await put("boardItems", "boardItem", plan.boardItems);
  await put("commonPolls", "commonPoll", plan.commonPolls);
  await put("commonPollOptions", "commonPollOption", plan.commonPollOptions);
  await put("commonPollVotes", "commonPollVote", plan.commonPollVotes);
  await put("commonGoals", "commonGoal", plan.commonGoals);
  await put("commonGoalMembers", "commonGoalMember", plan.commonGoalMembers);
  await put("goalCheckins", "goalCheckin", plan.goalCheckins);
  await put("dailyQuestions", "dailyQuestion", plan.dailyQuestions);
  await put("dailyAnswers", "dailyAnswer", plan.dailyAnswers);
  await put("announcements", "announcement", plan.announcements);
  await put("badges", "badge", plan.badges);
  await put("userBadges", "userBadge", plan.userBadges);
  await put("liveRooms", "liveRoom", plan.liveRooms);
  await put("liveRoomParticipants", "liveRoomParticipant", plan.liveRoomParticipants);
  await put("jobs", "job", plan.jobs);
  await put("errorLogs", "errorLog", plan.errorLogs);
  return inserted;
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

function parseArgs(argv) {
  const args = { dryRun: false, reset: false, seed: DEFAULT_SEED, help: false };
  for (const arg of argv) {
    if (arg === "--dry-run") args.dryRun = true;
    else if (arg === "--reset") args.reset = true;
    else if (arg === "--help" || arg === "-h") args.help = true;
    else if (arg.startsWith("--seed=")) args.seed = Number(arg.slice("--seed=".length)) || DEFAULT_SEED;
    else throw new Error(`Unknown argument: ${arg} (try --help)`);
  }
  return args;
}

const HELP = `Demo seed (local/test only). See docs/rc1-seed-monitoring.md.

  node scripts/seed-demo.mjs --dry-run     print the plan, touch nothing
  SEED_DEMO=true DATABASE_URL=postgresql://user:pass@localhost:5432/blabber \\
    node scripts/seed-demo.mjs             delete previous demo data, seed fresh
  … node scripts/seed-demo.mjs --reset     delete demo data only
  … node scripts/seed-demo.mjs --seed=42   different deterministic dataset

Env: SEED_DEMO=true (required), SEED_ALLOW_REMOTE=true (non-local host),
     SEED_DEMO_PASSWORD (default ${DEFAULT_PASSWORD}).
Accounts: admin@ / moderator@ / user@${DEMO_EMAIL_DOMAIN}`;

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(HELP);
    return;
  }
  const plan = buildPlan(args.seed, new Date());
  const counts = planCounts(plan);
  const guards = evaluateGuards(process.env);

  if (args.dryRun) {
    console.log("seed-demo --dry-run: plan only, no database touched.\n");
    console.log(`seed: ${args.seed}`);
    console.log("counts:", JSON.stringify(counts, null, 2));
    console.log("\nsample users:");
    for (const user of plan.users.slice(0, 5)) {
      console.log(`  ${user.email}  role=${user.role}  ${user.name} (${user.city}, ${user.region})`);
    }
    console.log("\nsample posts:");
    for (const post of plan.posts.slice(0, 3)) console.log(`  ${post.content}`);
    console.log("\nguard check for a real run with the current env:");
    if (guards.ok) console.log(`  OK (host: ${guards.host})`);
    else for (const problem of guards.problems) console.log(`  REFUSED: ${problem}`);
    const generated = join(ROOT, "packages/db/prisma/generated");
    console.log(
      `\ngenerated Prisma client: ${existsSync(generated) ? "present" : "MISSING — run pnpm run db:generate"}`,
    );
    try {
      await loadHasher();
      console.log("better-auth hashPassword: available");
    } catch (error) {
      console.log(`better-auth hashPassword: UNAVAILABLE (${error.message})`);
    }
    return;
  }

  if (!guards.ok) {
    console.error("seed-demo refused:");
    for (const problem of guards.problems) console.error(`  - ${problem}`);
    process.exit(2);
  }

  const { client: db, adapter } = await loadPrismaClient(process.env.DATABASE_URL.trim());
  console.log(`seed-demo: host=${guards.host} adapter=${adapter} seed=${args.seed}`);
  try {
    const cleanup = await cleanupDemo(db);
    console.log(
      `cleanup: ${cleanup.deletedUsers ?? 0} demo users deleted` +
        (cleanup.skipped.length ? ` (skipped missing tables: ${cleanup.skipped.join(", ")})` : ""),
    );
    if (args.reset) {
      console.log("reset done; no new data seeded.");
      return;
    }
    const password = process.env.SEED_DEMO_PASSWORD?.trim() || DEFAULT_PASSWORD;
    const inserted = await insertPlan(db, plan, password);
    const demoUserCount = await db.user.count({
      where: { email: { endsWith: `@${DEMO_EMAIL_DOMAIN}` } },
    });
    console.log("inserted:", JSON.stringify(inserted, null, 2));
    console.log("plan counts:", JSON.stringify(counts, null, 2));
    console.log(`verified demo users in DB: ${demoUserCount}`);
    console.log(
      `\nlogin: admin@${DEMO_EMAIL_DOMAIN} / moderator@${DEMO_EMAIL_DOMAIN} / ` +
        `user@${DEMO_EMAIL_DOMAIN} — password: ${password === DEFAULT_PASSWORD ? DEFAULT_PASSWORD : "(SEED_DEMO_PASSWORD)"}`,
    );
  } finally {
    await db.$disconnect().catch(() => {});
  }
}

const invokedDirectly =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invokedDirectly) {
  main().catch((error) => {
    console.error(`seed-demo failed: ${error.message}`);
    process.exit(1);
  });
}
