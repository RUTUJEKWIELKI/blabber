import { minute, readHealth, serviceIds } from "./status-data.mjs";
import { dailyPoints, dailyState, maxDays, readHistory, totals } from "./status-history.mjs";

const copy = {
  en: {
    title: "Service status", label: "Status", language: "Language", refresh: "Refresh", app: "Open incommon",
    back: "All services", loading: "Checking services…", checked: "Live check",
    unavailable: "No recent live report. Try refreshing in a moment.",
    summary: {
      ok: "All configured services are operational",
      degraded: "Some services are experiencing issues",
      outage: "The database is unavailable",
      partial: "Some checks are missing",
      unknown: "Current status unknown",
    },
    states: { ok: "Operational", error: "Unavailable", not_configured: "Not configured", unknown: "Unknown", empty: "No data", loading: "Checking" },
    dayStates: { ok: "No probe failures", error: "Probe failures", not_configured: "Not configured", unknown: "Inconclusive", empty: "No data" },
    services: {
      api: ["Health API", "Checks for a valid response from the public health endpoint, not sign-in or other API routes."],
      database: ["Database", "Checks whether the database answers a simple query."],
      redis: ["Redis", "Checks whether the server can reach Redis and receive a ping response."],
      storage: ["Media storage", "Checks access to the storage bucket, without uploading a file."],
      jobs: ["Job queue", "Checks whether the queue can be read, not whether workers are processing jobs."],
    },
    components: "Service components", history: "Check history", original: "Raw history (JSON)",
    scope: "90 days of automated checks. Percentages use only checks with a clear pass or fail.",
    explanation: "Missing, inconclusive and not configured checks are excluded. Results are not an uptime guarantee.",
    collected: "Last automated check", stale: "New checks are delayed.",
    noHistory: "No historical checks are available yet.",
    cadence: "The live status refreshes every minute while this page is visible.",
    browse: "Browse checks", start: "90 days", now: "Today", legend: "Chart key",
    measurements: "conclusive checks", passed: "passed",
    observed: "Recent check failures", observedText: "These are automated observations, not confirmed incidents or downtime durations.",
    noFailures: "No failures were recorded by the available checks in this window.",
    failureCount: "failed", stats: "System metrics", latency: "Health API response time",
    latencyExplanation: "Daily average round trip measured by the monitoring runner.",
    noLatency: "No response-time samples are available yet.",
    intervals: "Metrics interval", day7: "7 days", day30: "30 days", day90: "90 days",
  },
  pl: {
    title: "Stan usług", label: "Status", language: "Język", refresh: "Odśwież", app: "Otwórz incommon",
    back: "Wszystkie usługi", loading: "Sprawdzam usługi…", checked: "Pomiar na żywo",
    unavailable: "Brak aktualnego raportu. Spróbuj odświeżyć za chwilę.",
    summary: {
      ok: "Wszystkie skonfigurowane usługi działają",
      degraded: "Część usług ma problemy",
      outage: "Baza danych jest niedostępna",
      partial: "Brakuje części wyników",
      unknown: "Nie znamy aktualnego stanu usług",
    },
    states: { ok: "Działa", error: "Niedostępna", not_configured: "Brak konfiguracji", unknown: "Brak danych", empty: "Brak pomiaru", loading: "Sprawdzanie" },
    dayStates: { ok: "Bez błędów pomiaru", error: "Błędy pomiaru", not_configured: "Brak konfiguracji", unknown: "Brak wyniku", empty: "Brak pomiaru" },
    services: {
      api: ["API statusu", "Sprawdzamy odpowiedź publicznego API statusu, a nie logowanie ani pozostałe funkcje API."],
      database: ["Baza danych", "Sprawdzamy, czy baza odpowiada na proste zapytanie."],
      redis: ["Redis", "Sprawdzamy połączenie z Redis i odpowiedź na polecenie ping."],
      storage: ["Magazyn plików", "Sprawdzamy dostęp do magazynu bez przesyłania pliku."],
      jobs: ["Kolejka zadań", "Sprawdzamy, czy można odczytać kolejkę. Nie mierzymy postępów wykonywania zadań."],
    },
    components: "Komponenty usług", history: "Historia pomiarów", original: "Dane pomiarów (JSON)",
    scope: "90 dni automatycznych pomiarów. Procent uwzględnia tylko pomiary z jednoznacznym wynikiem.",
    explanation: "Brak pomiaru, wyniku lub konfiguracji nie wpływa na procent. Wynik nie jest gwarancją dostępności.",
    collected: "Ostatni automatyczny pomiar", stale: "Nowe pomiary są opóźnione.",
    noHistory: "Nie ma jeszcze historii pomiarów.",
    cadence: "Pomiar na żywo odświeża się co minutę, gdy karta jest widoczna.",
    browse: "Przeglądaj pomiary", start: "90 dni", now: "Dzisiaj", legend: "Legenda",
    measurements: "pomiary z wynikiem", passed: "bez błędu",
    observed: "Ostatnie błędy pomiarów", observedText: "To automatyczne pomiary, nie potwierdzone incydenty ani czas niedostępności.",
    noFailures: "Dostępne pomiary w tym okresie nie wykazały błędów.",
    failureCount: "z błędem", stats: "Metryki systemowe", latency: "Czas odpowiedzi API statusu",
    latencyExplanation: "Średni dzienny czas mierzony przez niezależny monitoring.",
    noLatency: "Nie ma jeszcze pomiarów czasu odpowiedzi.",
    intervals: "Okres pomiarów", day7: "7 dni", day30: "30 dni", day90: "90 dni",
  },
};

const $ = id => document.getElementById(id);
const language = $("language");
const refresh = $("refresh");
const selected = new Map();
let locale = navigator.language.startsWith("pl") ? "pl" : "en";
let report;
let archive;
let archiveFetchFailed = false;
let metricsDays = 30;
let active = false;
let loadingArchive = false;
let timer;

function element(tag, value, className) {
  const node = document.createElement(tag);
  if (value) node.textContent = value;
  if (className) node.className = className;
  return node;
}

const formatter = (options = {}) => new Intl.NumberFormat(locale, options);
const number = n => formatter().format(n);
const percent = n => formatter({ style: "percent", maximumFractionDigits: 2 }).format(n);
function utc(ms, time = true) {
  return new Intl.DateTimeFormat(locale, {
    timeZone: "UTC", month: "short", day: "numeric",
    ...(time ? { hour: "2-digit", minute: "2-digit", hourCycle: "h23" } : {}),
  }).format(ms);
}

function result(snapshot, id) {
  return snapshot?.services[id] ?? (snapshot ? "unknown" : "loading");
}

function badge(state) {
  return element("span", copy[locale].states[state], "badge " + state);
}

function sampleLine(point, id) {
  const t = copy[locale];
  const row = point.services?.[id];
  const status = t.dayStates[dailyState(point, id)];
  if (!row) return utc(point.time, false) + " UTC · " + status;
  return utc(point.time, false) + " UTC · " + status + " · "
    + number(row.ok + row.error) + "/" + number(point.checks) + " " + t.measurements;
}

function strip(id, points, showDetail) {
  const t = copy[locale];
  const wrap = element("div", null, "strip");
  const track = element("div", null, "track");
  const bars = element("div", null, "bars");
  bars.setAttribute("aria-hidden", "true");
  for (const point of points) bars.append(element("span", null, dailyState(point, id)));
  const control = element("input");
  control.type = "range";
  control.min = "0";
  control.max = String(points.length - 1);
  control.value = control.max;
  control.id = "track-" + id;
  control.setAttribute("aria-label", t.browse + ": " + t.services[id][0]);
  const tip = element("span", null, "tip");
  tip.setAttribute("aria-hidden", "true");
  const detail = showDetail ? element("div", null, "day-detail") : null;

  function select(index, interacted = true) {
    const point = points[index];
    if (interacted) selected.set(id, point.date);
    tip.textContent = sampleLine(point, id);
    control.value = String(index);
    control.setAttribute("aria-valuetext", tip.textContent);
    bars.querySelector(".chosen")?.classList.remove("chosen");
    bars.children[index].classList.add("chosen");
    if (detail) {
      const row = point.services?.[id];
      detail.replaceChildren(element("h3", utc(point.time, false) + " UTC"));
      if (!row) detail.append(element("p", t.dayStates.empty));
      else {
        const c = element("dl", null, "day-counts");
        for (const [label, value, tone] of [
          [t.states.ok, row.ok, "ok"], [t.dayStates.error, row.error, "error"],
          [t.dayStates.unknown, row.unknown, "unknown"],
          [t.dayStates.not_configured, row.notConfigured, "not_configured"],
        ]) {
          const pair = element("div", null, tone);
          pair.append(element("dt", label), element("dd", number(value)));
          c.append(pair);
        }
        detail.append(c);
      }
    }
  }

  control.addEventListener("input", () => select(control.valueAsNumber));
  control.addEventListener("pointermove", event => {
    if (event.pointerType !== "mouse") return;
    const rect = control.getBoundingClientRect();
    const index = Math.floor(points.length * (event.clientX - rect.left) / rect.width);
    select(Math.min(points.length - 1, Math.max(0, index)));
  });
  const dateIndex = points.findIndex(d => d.date === selected.get(id));
  select(dateIndex < 0 ? points.length - 1 : dateIndex, false);
  track.append(bars, control, tip);
  wrap.append(track);
  const scale = element("div", null, "scale");
  const total = totals(points, id);
  const measured = total.ok + total.error;
  const coverage = measured
    ? percent(total.ok / measured) + " · " + number(total.ok) + "/" + number(measured) + " " + t.passed
    : t.dayStates.empty;
  scale.append(element("span", t.start), element("span", t.now), element("span", coverage, "coverage"));
  wrap.append(scale);
  if (detail) wrap.append(detail);
  return wrap;
}

function metricPanel() {
  const t = copy[locale];
  const fragment = document.createDocumentFragment();
  const head = element("div", null, "section-heading");
  const range = element("select");
  range.id = "metrics-days";
  range.setAttribute("aria-label", t.intervals);
  for (const days of [7, 30, 90]) {
    const option = element("option", t["day" + days]);
    option.value = String(days);
    range.append(option);
  }
  range.value = String(metricsDays);
  range.addEventListener("change", () => { metricsDays = Number(range.value); render(); });
  head.append(element("h2", t.stats), range);
  const panel = element("section", null, "metrics panel");
  panel.append(element("h3", t.latency));
  const points = dailyPoints(archive, Date.now(), metricsDays);
  const sampled = points.filter(d => d.averageMs != null);
  if (!sampled.length) {
    panel.append(element("p", t.noLatency));
  } else {
    const max = Math.max(1, ...sampled.map(d => d.averageMs));
    const chart = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    chart.setAttribute("viewBox", "-4 -4 608 139");
    chart.setAttribute("role", "img");
    chart.setAttribute("aria-label", t.latency + ": " + utc(sampled.at(-1).time, false) + " · " + number(sampled.at(-1).averageMs) + " ms");
    const shape = (tag, properties) => {
      const node = document.createElementNS(chart.namespaceURI, tag);
      for (const [key, value] of Object.entries(properties)) node.setAttribute(key, value);
      chart.append(node);
    };
    for (const y of [5, 65, 125]) shape("line", { x1: 0, x2: 600, y1: y, y2: y, class: "guide" });
    const trace = [];
    let prior = false;
    for (const [i, point] of points.entries()) {
      if (point.averageMs == null) { prior = false; continue; }
      const x = (600 * i / (points.length - 1)).toFixed(1);
      const y = (125 - 120 * point.averageMs / max).toFixed(1);
      trace.push((prior ? "L" : "M") + x + " " + y);
      shape("circle", { cx: x, cy: y, r: 2.4, class: "point" });
      prior = true;
    }
    shape("path", { d: trace.join(" "), class: "trace" });
    const scale = element("div", null, "metric-label");
    scale.append(element("p", utc(points[0].time, false)), element("p", utc(points.at(-1).time, false)));
    const legend = element("p", t.latencyExplanation + " " + utc(sampled.at(-1).time, false) + " · " + number(sampled.at(-1).averageMs) + " ms");
    panel.append(chart, scale, legend);
  }
  fragment.append(head, panel);
  return fragment;
}

function observations(points, id) {
  const t = copy[locale];
  const section = element("section", null, "incidents");
  section.append(element("h2", t.observed), element("p", t.observedText));
  const issues = points
    .filter(p => p.services && (id ? [id] : serviceIds).some(key => p.services[key].error))
    .slice(-7).reverse();
  if (!issues.length) section.append(element("p", archive?.days.size ? t.noFailures : t.noHistory, "empty-list"));
  else {
    for (const day of issues) {
      const line = element("div", null, "issue-row");
      const date = element("time", utc(day.time, false) + " UTC");
      date.dateTime = day.date;
      const links = element("div", null, "issue-links");
      for (const key of id ? [id] : serviceIds) {
        const count = day.services[key].error;
        if (!count) continue;
        const link = element("a", t.services[key][0] + " · " + number(count) + "/" + number(day.checks) + " " + t.failureCount);
        link.href = "#" + key + "/" + day.date;
        links.append(link);
      }
      line.append(date, links);
      section.append(line);
    }
  }
  return section;
}

function render(navigate = false) {
  const [key, date] = location.hash.slice(1).split("/");
  const id = serviceIds.includes(key) ? key : null;
  if (navigate && id && /^\d{4}-\d{2}-\d{2}$/.test(date ?? "")) selected.set(id, date);
  const t = copy[locale];
  const state = id ? result(report, id) : report?.state ?? "loading";
  const points = dailyPoints(archive);
  const focus = document.activeElement?.id;
  document.documentElement.lang = language.value = locale;
  language.setAttribute("aria-label", t.language);
  $("label").textContent = t.label;
  refresh.querySelector("span").textContent = t.refresh;
  const title = id ? t.services[id][0] : t.title;
  document.title = title + " · incommon";
  $("heading").textContent = id ? title + " · " + t.states[state] : t.summary[state] ?? t.loading;
  $("summary").className = state;
  $("mark").setAttribute("d", state === "ok" ? "M7 12l3 3 7-7"
    : state === "loading" ? "M12 6v6l4 2" : "M12 7v5m0 4h.01");
  $("timestamp").textContent = report?.checked != null
    ? t.checked + ": " + utc(report.checked) + " UTC"
    : report ? t.unavailable : "";
  $("back").hidden = !id;
  $("back").textContent = "← " + t.back;
  $("cadence").textContent = t.cadence;
  $("open-app").textContent = t.app;

  const content = document.createDocumentFragment();
  const head = element("div", null, "section-heading");
  const intro = element("div");
  intro.append(element("h2", id ? t.history : t.components), element("p", id ? t.services[id][1] : t.scope));
  head.append(intro);
  if (archive?.days.size) {
    const link = element("a", t.original, "history-link");
    link.href = "/history.json";
    head.append(link);
  }
  const panel = element("div", null, "panel");
  for (const service of id ? [id] : serviceIds) {
    const label = t.services[service][0];
    const section = element("section", null, "service");
    if (!id) {
      const line = element("a", null, "line");
      line.href = "#" + service;
      line.id = "open-" + service;
      const name = element("div", null, "row-name");
      const arrow = element("span", "›", "arrow");
      arrow.setAttribute("aria-hidden", "true");
      name.append(element("h3", label), arrow);
      line.append(name, badge(result(report, service)));
      section.append(line);
    }
    section.append(strip(service, points, Boolean(id)));
    panel.append(section);
  }

  const legend = element("div", null, "legend");
  legend.setAttribute("role", "group");
  legend.setAttribute("aria-label", t.legend);
  const visible = new Set(points.flatMap(point => (id ? [id] : serviceIds).map(service => dailyState(point, service))));
  for (const key of ["ok", "error", "not_configured", "unknown", "empty"]) {
    if (visible.has(key)) legend.append(element("span", t.dayStates[key], key));
  }

  const notes = element("div", null, "history-notes");
  notes.append(element("p", t.explanation));
  if (archive?.days.size) {
    const stale = archive.stale || archiveFetchFailed || Date.now() - archive.updatedAt > 30 * minute;
    notes.append(element("p", t.collected + ": " + utc(archive.updatedAt) + " UTC" + (stale ? " · " + t.stale : ""), stale ? "delayed" : null));
  } else {
    notes.append(element("p", t.noHistory));
  }

  content.append(head, panel, legend, notes);
  if (!id || id === "api") content.append(metricPanel());
  content.append(observations(points, id));
  $("content").replaceChildren(content);
  if (navigate) {
    $("heading").focus({ preventScroll: true });
    window.scrollTo(0, 0);
  } else if (focus?.startsWith("open-") || focus?.startsWith("track-") || focus === "metrics-days") {
    $(focus)?.focus({ preventScroll: true });
  }
}

async function loadArchive() {
  if (loadingArchive || document.hidden) return;
  loadingArchive = true;
  try {
    const response = await fetch("/history.json", {
      credentials: "omit", cache: "no-cache", redirect: "error", signal: AbortSignal.timeout(8_000),
      headers: { Accept: "application/json, text/plain;q=0.9" },
    });
    if (!response.ok || !/^(?:application\/json|text\/plain)(?:;|$)/i.test(response.headers.get("content-type") ?? "")) throw new Error();
    const text = await response.text();
    if (text.length > 200_000) throw new Error();
    const data = readHistory(JSON.parse(text));
    if (!data) throw new Error();
    archive = data;
    archiveFetchFailed = false;
  } catch {
    archiveFetchFailed = true;
  } finally {
    loadingArchive = false;
    render();
  }
}

async function check() {
  if (active || document.hidden) return;
  active = true;
  clearTimeout(timer);
  refresh.disabled = true;
  void loadArchive();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000);
  try {
    const response = await fetch("/health", {
      credentials: "omit", cache: "no-store", redirect: "error", signal: controller.signal,
      headers: { Accept: "application/json" },
    });
    if (!/^application\/json(?:;|$)/i.test(response.headers.get("content-type") ?? "")) throw new Error();
    report = readHealth(response.status, await response.json());
  } catch {
    // Network, timeout and parse failures do not prove a service outage.
    report = readHealth(0, null);
  } finally {
    clearTimeout(timeout);
    active = false;
    refresh.disabled = false;
    if (!document.hidden) timer = setTimeout(check, minute - (Date.now() % minute) + 1_000);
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
if (location.hash) render(true);
void check();
