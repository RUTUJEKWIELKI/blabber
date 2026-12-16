import { minute, readHealth, record, serviceIds, timeline, windowSize } from "./status-data.mjs";

const copy = {
  en: {
    title: "Service status", label: "Status", language: "Language", refresh: "Refresh",
    back: "All services", loading: "Checking services…", checked: "Checked",
    unavailable: "No recent report. Try refreshing in a moment.",
    summary: {
      ok: "All configured services are responding",
      degraded: "Some services are experiencing issues",
      outage: "The database is unavailable",
      partial: "Some checks are missing",
      unknown: "Current status unknown",
    },
    states: { ok: "Operational", error: "Unavailable", not_configured: "Not configured", unknown: "Unknown", empty: "No sample", loading: "Checking" },
    services: {
      api: ["Health API", "The public health endpoint responded with a valid report. This does not test sign-in or other API routes."],
      database: ["Database", "Checks whether the database answers a simple query."],
      redis: ["Redis", "Checks whether the server can reach Redis and receive a ping response."],
      storage: ["Media storage", "Checks access to the storage bucket, without uploading a file."],
      jobs: ["Job queue", "Checks whether the queue can be read, not whether workers are processing jobs."],
    },
    apiScope: "Checks for a valid response from the public health endpoint, not sign-in or other API routes.",
    scope: "Last hour in this tab only. Each bar is the last check in a minute, not an uptime percentage.",
    cadence: "Refreshes every minute while this page is visible.",
    start: "1 hour ago", now: "Now", history: "Recent checks", response: "Round trip", result: "Result",
    legend: "Chart key", time: "Time (UTC)", none: "No samples yet.", browse: "Browse checks",
  },
  pl: {
    title: "Stan usług", label: "Status", language: "Język", refresh: "Odśwież",
    back: "Wszystkie usługi", loading: "Sprawdzam usługi…", checked: "Sprawdzono",
    unavailable: "Brak aktualnego raportu. Spróbuj odświeżyć za chwilę.",
    summary: {
      ok: "Wszystkie skonfigurowane usługi odpowiadają",
      degraded: "Część usług ma problemy",
      outage: "Baza danych jest niedostępna",
      partial: "Brakuje części wyników",
      unknown: "Nie znamy aktualnego stanu usług",
    },
    states: { ok: "Działa", error: "Niedostępna", not_configured: "Brak konfiguracji", unknown: "Brak danych", empty: "Bez pomiaru", loading: "Sprawdzanie" },
    services: {
      api: ["API statusu", "Publiczny punkt kontroli zwrócił prawidłowy raport. Ten test nie obejmuje logowania ani pozostałych funkcji API."],
      database: ["Baza danych", "Sprawdzamy, czy baza odpowiada na proste zapytanie."],
      redis: ["Redis", "Sprawdzamy połączenie z Redis i odpowiedź na polecenie ping."],
      storage: ["Magazyn plików", "Sprawdzamy dostęp do magazynu bez przesyłania pliku."],
      jobs: ["Kolejka zadań", "Sprawdzamy, czy można odczytać kolejkę. Nie mierzymy postępów wykonywania zadań."],
    },
    apiScope: "Sprawdzamy odpowiedź publicznego API statusu, a nie logowanie ani pozostałe funkcje API.",
    scope: "Ostatnia godzina tylko w tej karcie. Słupek to ostatni pomiar w danej minucie, nie procent dostępności.",
    cadence: "Odświeżanie co minutę, gdy karta jest widoczna.",
    start: "Godzinę temu", now: "Teraz", history: "Ostatnie pomiary", response: "Czas odpowiedzi", result: "Wynik",
    legend: "Legenda", time: "Czas (UTC)", none: "Nie ma jeszcze pomiarów.", browse: "Przeglądaj pomiary",
  },
};

const $ = id => document.getElementById(id);
const language = $("language");
const refresh = $("refresh");
const history = new Map();
let locale = navigator.language.startsWith("pl") ? "pl" : "en";
let report;
let active = false;
let timer;

function element(tag, value, className) {
  const node = document.createElement(tag);
  if (value) node.textContent = value;
  if (className) node.className = className;
  return node;
}

function clock(ms) {
  return new Date(ms).toISOString().slice(11, 19);
}

function result(sample, id) {
  if (!sample) return "loading";
  return sample.services ? sample.services[id] ?? "unknown" : "empty";
}

function badge(state) {
  return element("span", copy[locale].states[state], "badge " + state);
}

// A native range gives the whole one-minute strip a single keyboard stop,
// with arrow, touch and pointer navigation through the same observations.
function strip(id, points) {
  const t = copy[locale];
  const track = element("div", null, "track");
  const bars = element("div", null, "bars");
  bars.setAttribute("aria-hidden", "true");
  for (const point of points) bars.append(element("span", null, result(point, id)));
  const control = element("input");
  control.type = "range";
  control.min = "0";
  control.max = String(windowSize - 1);
  control.value = control.max;
  control.id = "track-" + id;
  control.setAttribute("aria-label", t.browse + ": " + t.services[id][0]);
  const tip = element("span", null, "tip");
  tip.setAttribute("aria-hidden", "true");

  function select(index) {
    const point = points[index];
    const time = clock(point.time).slice(0, 5) + " UTC";
    tip.textContent = time + " · " + t.states[result(point, id)];
    control.value = String(index);
    control.setAttribute("aria-valuetext", tip.textContent);
    bars.querySelector(".chosen")?.classList.remove("chosen");
    bars.children[index].classList.add("chosen");
  }

  control.addEventListener("input", () => select(control.valueAsNumber));
  control.addEventListener("pointermove", event => {
    if (event.pointerType !== "mouse") return;
    const rect = control.getBoundingClientRect();
    const index = Math.floor(windowSize * (event.clientX - rect.left) / rect.width);
    select(Math.min(windowSize - 1, Math.max(0, index)));
  });
  select(windowSize - 1);
  track.append(bars, control, tip);
  return track;
}

function details(id, points) {
  const t = copy[locale];
  const section = element("section", null, "recent");
  const table = element("table");
  const head = table.createTHead().insertRow();
  for (const title of [t.time, t.result, ...(id === "api" ? [t.response] : [])]) {
    const column = element("th", title);
    column.scope = "col";
    head.append(column);
  }
  const body = table.createTBody();
  for (const sample of points.filter(p => p.services).reverse()) {
    const row = body.insertRow();
    row.insertCell().textContent = clock(sample.time);
    row.insertCell().append(badge(result(sample, id)));
    if (id === "api") {
      const ms = sample.latency;
      const cell = row.insertCell();
      if (ms == null) cell.textContent = "—";
      else {
        const bar = element("progress");
        bar.max = Math.max(1, ...points.map(point => point.latency ?? 0));
        bar.value = ms;
        bar.setAttribute("aria-hidden", "true");
        cell.append(bar, ms + " ms");
      }
    }
  }
  section.append(element("h2", t.history), body.rows.length ? table : element("p", t.none));
  return section;
}

function render(navigate = false) {
  const id = serviceIds.find(key => location.hash === "#" + key);
  const t = copy[locale];
  const state = id ? result(report, id) : report?.state ?? "loading";
  const points = timeline(history, Date.now());
  const focus = document.activeElement?.id;
  document.documentElement.lang = language.value = locale;
  language.setAttribute("aria-label", t.language);
  $("label").textContent = t.label;
  refresh.querySelector("span").textContent = t.refresh;
  const title = id ? t.services[id][0] : t.title;
  document.title = title + " · incommon";
  $("heading").textContent = id ? title : t.summary[state] ?? t.loading;
  $("summary").className = state;
  $("mark").setAttribute("d", state === "ok" ? "M7 12l3 3 7-7"
    : state === "loading" ? "M12 6v6l4 2" : "M12 7v5m0 4h.01");
  $("timestamp").textContent = report?.checked != null
    ? t.checked + " " + clock(report.checked) + " UTC"
    : report ? t.unavailable : "";
  $("scope").textContent = t.scope;
  $("cadence").textContent = t.cadence;

  const content = document.createDocumentFragment();
  if (id) {
    const back = element("a", "← " + t.back, "back");
    back.href = "#";
    content.append(back);
  }
  for (const key of id ? [id] : serviceIds) {
    const [label, explanation] = t.services[key];
    const section = element("section", null, "service");
    const line = element(id ? "div" : "a", null, "line");
    if (id) {
      line.append(badge(state));
      const scope = id === "api" && state !== "ok" ? t.apiScope : explanation;
      line.append(element("p", scope, "description"));
    } else {
      line.href = "#" + key;
      line.id = "open-" + key;
      line.append(element("h2", label), badge(result(report, key)));
      if (key === "api" && report?.latency != null) {
        line.append(element("span", report.latency + " ms", "latency"));
      }
      const arrow = element("span", "›", "arrow");
      arrow.setAttribute("aria-hidden", "true");
      line.append(arrow);
    }
    section.append(line, strip(key, points));
    content.append(section);
  }
  const scale = element("div", null, "scale");
  scale.append(element("span", t.start), element("span", t.now));
  const legend = element("div", null, "legend");
  legend.setAttribute("role", "group");
  legend.setAttribute("aria-label", t.legend);
  const visible = new Set(points.flatMap(point => (id ? [id] : serviceIds).map(key => result(point, key))));
  for (const key of ["ok", "error", "not_configured", "unknown", "empty"]) {
    if (visible.has(key)) legend.append(element("span", t.states[key], key));
  }
  content.append(scale, legend);
  if (id) content.append(details(id, points));
  $("content").replaceChildren(content);
  if (navigate) {
    $("heading").focus({ preventScroll: true });
    window.scrollTo(0, 0);
  } else if (focus?.startsWith("open-") || focus?.startsWith("track-")) {
    $(focus)?.focus({ preventScroll: true });
  }
}

async function check() {
  if (active || document.hidden) return;
  active = true;
  clearTimeout(timer);
  refresh.disabled = true;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000);
  const start = performance.now();
  try {
    const response = await fetch("/health", {
      credentials: "omit", cache: "no-store", redirect: "error", signal: controller.signal,
      headers: { Accept: "application/json" },
    });
    if (!/^application\/json(?:;|$)/i.test(response.headers.get("content-type") ?? "")) throw new Error();
    report = readHealth(response.status, await response.json());
    if (report.checked != null) report.latency = Math.round(performance.now() - start);
  } catch {
    // Network, timeout and parse failures do not prove a service outage.
    report = readHealth(0, null);
  } finally {
    clearTimeout(timeout);
    active = false;
    refresh.disabled = false;
    const sample = { ...report, time: Date.now() };
    record(history, sample);
    if (!document.hidden) timer = setTimeout(check, minute - (sample.time % minute) + 1_000);
    render();
  }
}

language.addEventListener("change", () => { locale = language.value; render(); });
refresh.addEventListener("click", check);
window.addEventListener("hashchange", () => render(true));
document.addEventListener("visibilitychange", () => {
  clearTimeout(timer);
  if (!document.hidden) {
    if (report?.checked && Date.now() - report.checked > 2 * minute) {
      report = undefined;
      render();
    }
    void check();
  }
});
render();
void check();
