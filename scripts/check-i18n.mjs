#!/usr/bin/env node
/**
 * i18n audit: dictionary parity, used keys and hardcoded user copy.
 *
 * Fails (exit 1) when any of these is true:
 *  1. A web dictionary (pl/en/de/es/fr/uk) or the server dictionary is
 *     missing a key, has an extra/duplicate/empty key, or its {params}
 *     differ from the English base. Public-entry dictionaries must pass
 *     the same checks against their smaller English subset.
 *  2. Code uses a key that does not exist in the base dictionary:
 *     t("…") / translate(…, "…") / label-style properties / Record values /
 *     return-or-ternary key literals, and translateServer(…, "…") plus
 *     `error: "errorX"` codes on the server. Dynamic keys
 *     t(`prefix.${value}`) must be registered in DYNAMIC_KEYS below with
 *     every expansion the UI can produce; each expansion must exist.
 *     Interest slugs are read from packages/api so a new slug without
 *     interest.<slug> translations fails here, not in the UI as a raw key.
 *  3. Hardcoded user-visible text outside the dictionaries: multi-word
 *     string literals (double, single or template, incl. text around
 *     ${…} and inside HTML templates), JSX text (also single words and
 *     multilingual, conditional and interpolated JSX), raw error messages,
 *     literal placeholder/title/aria-label/
 *     alt/label attributes and label-style object properties, literal
 *     toast/alert/confirm copy, `?? "Word"` fallbacks and ternary copy in
 *     .tsx, and raw enum fields rendered as JSX children
 *     ({item.type}, {appeal.status}, …) or inside aria-label templates.
 *  4. Static surfaces drift: offline.js must carry the same keys in all
 *     six languages; index.html / manifest.webmanifest English defaults
 *     must match the en dictionary meta strings they mirror.
 *
 * The only exceptions are the documented allowlists below (brand/proper
 * names, API enum values whose labels are translated, technical values,
 * format examples, developer log lines). Keep them short and justified.
 *
 * Usage: node scripts/check-i18n.mjs [--root <dir>]   (--root is for tests)
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

import { auditSource } from "./i18n-source.mjs";

const args = process.argv.slice(2);
const rootFlag = args.indexOf("--root");
const root =
  rootFlag >= 0 && args[rootFlag + 1]
    ? args[rootFlag + 1]
    : fileURLToPath(new URL("..", import.meta.url));

const LANGUAGES = ["pl", "en", "de", "es", "fr", "uk"];
const ROOTS = ["apps/web/src", "packages/ui/src", "apps/server/src"];
const findings = [];
const fail = (where, message) => {
  const finding = `${where}: ${message}`;
  if (!findings.includes(finding)) findings.push(finding);
};

/** Exact string values that are not user copy, with the reason. */
const DISPLAY_VALUES = new Map([
  ["IS NULL AND d.", "SQL clause in the public post count, not display text"],
  ["incommon", "brand name"],
  ["DejaVu Sans", "Pango font family for PNG share cards"],
  ["DejaVu Sans Bold", "Pango font face for PNG invite cards"],
  ["Neon Auth", "authentication provider name"],
  ["Facebook", "service name in share dialog"],
  ["Telegram", "service name in share dialog"],
  ["WhatsApp", "service name in share dialog"],
  ["LinkedIn", "service name in share dialog"],
  ["Discord", "service name in share dialog"],
  ["X", "service name in share dialog"],
  ["Ola", "demo author name on the landing page"],
  ["Jan", "demo author name on the landing page"],
  ["Polski", "language name in its own language"],
  ["English", "language name in its own language"],
  ["Deutsch", "language name in its own language"],
  ["Español", "language name in its own language"],
  ["Français", "language name in its own language"],
  ["Українська", "language name in its own language"],
  ["Bahasa Indonesia", "language name in its own language"],
  ["Tiếng Việt", "language name in its own language"],
  ["Norsk bokmål", "language name in its own language"],
  ["Edge", "browser name"],
  ["Opera", "browser name"],
  ["Firefox", "browser name"],
  ["Chrome", "browser name"],
  ["Safari", "browser name"],
  ["Android", "OS name"],
  ["Windows", "OS name"],
  ["Linux", "OS name"],
  ["macOS", "OS name"],
  ["iOS", "OS name"],
  ["Esc", "keyboard key name"],
  ["Ctrl K", "keyboard shortcut"],
  ["Ctrl + Enter", "keyboard shortcut"],
  ["Ctrl + K", "keyboard shortcut"],
  // Format examples shown as placeholders; syntax, not copy.
  ["https://…", "URL format example"],
  ["https://…/captions.vtt", "URL format example"],
  ["https://example.com", "URL format example"],
  ["https://example.com/photo.jpg", "URL format example"],
  ["example.com", "domain format example"],
  ["you@example.com", "email format example"],
  ["+48 123 456 789", "phone format example"],
  ["#149BF3", "hex colour format example"],
  ["#F7F8FA", "hex colour format example"],
  ["BETA-XXXXX-XXXXX", "invite-code format example"],
]);

const ALLOWLIST = new Map([
  ...DISPLAY_VALUES,
  ["select 1 from pg_advisory_xact_lock(hashtext( ), hashtext( ))", "parameterized PostgreSQL transaction lock on one secure inbox owner, not display text"],
  ["SELECT incommon_native_existing_frozen_locked( ) AS frozen", "parameterized PostgreSQL existing-encryption admission fence query, not display text"],
  ["SELECT incommon_native_v3_owner_limit( ) AS capacity", "parameterized PostgreSQL group-capacity policy lookup; not rendered copy"],
  ["SELECT public.incommon_native_production_account_live( ) AS live", "parameterized PostgreSQL account eligibility check; not rendered copy"],
  ["SELECT * FROM public.incommon_native_production_group_status( , , )", "parameterized PostgreSQL private-group roster consent check; not rendered copy"],
  ["SELECT * FROM public.incommon_native_production_dm_status( , , )", "parameterized PostgreSQL production DM consent/ACL capability query; not rendered copy"],
  ["SELECT public.incommon_native_production_device_allowed( , ) AS allowed", "parameterized PostgreSQL production DM consent/ACL capability query; not rendered copy"],
  ["SELECT * FROM public.incommon_native_production_account_status( , )", "parameterized PostgreSQL production DM consent/ACL capability query; not rendered copy"],
  ["SELECT public.incommon_native_production_record_dm_consent( , , ) AS changed", "parameterized PostgreSQL production DM consent/ACL capability query; not rendered copy"],
  ["SELECT public.incommon_native_production_withdraw_dm_consent( , , ) AS changed", "parameterized PostgreSQL production DM consent/ACL capability query; not rendered copy"],
  ["SELECT public.incommon_native_production_record_account_consent( , ) AS changed", "parameterized PostgreSQL production DM consent/ACL capability query; not rendered copy"],
  ["SELECT public.incommon_native_production_withdraw_account_consent( , ) AS changed", "parameterized PostgreSQL production DM consent/ACL capability query; not rendered copy"],
  ["SELECT public.incommon_native_record_account_default_v1( , ) AS outcome", "parameterized PostgreSQL account-default consent RPC; not rendered copy"],
  ["SELECT public.incommon_native_prepare_account_dm_v1( , , ) AS prepared", "parameterized PostgreSQL room-specific account-default preparation RPC; not rendered copy"],
  ["SELECT set_config('incommon.ordinary_dm_async_session_id', ,true)", "parameterized transaction-local SQL session binding for ordinary DM async admission; not rendered copy"],
  // API enum values; only their labels are translated (docs/i18n.md).
  ["Hate speech", "report-reason enum value"],
  ["Prefer not to say", "gender enum value"],
  ["Female", "gender enum value"],
  ["Male", "gender enum value"],
  ["Non-binary", "gender enum value"],
  ["Spam", "report-reason enum value"],
  ["Harassment", "report-reason enum value"],
  ["Misinformation", "report-reason enum value"],
  ["Other", "enum value (gender / report reason)"],
  // HTML / framework directives, attributes and technical values.
  ["noreferrer noopener", "rel attribute"],
  ["button secondary", "CSS class list for a public preview action"],
  ["noopener noreferrer nofollow ugc", "rel attribute on user links"],
  ["use client", "React directive"],
  ["use strict", "JS directive in embed.js source"],
  ["light dark", "color-scheme value"],
  ["Segoe UI", "font family name in embed CSS"],
  // Developer-facing only, never rendered.
  ["Root element not found", "thrown when #app is missing (developer error)"],
  ["Authentication Error:", "server log line"],
  ["db health timeout", "internal error, mapped to health status enum"],
  ["Server running on port", "server log line with a variable port"],
  ["The packaged Varlock schema is empty", "server startup assertion"],
  ["Neon notification subscription stopped", "server log line"],
  ["Neon notification subscription unavailable", "server log line"],
  ["Status unavailable", "internal maintenance probe failure, never rendered"],
  ["livekit probe", "server log/health probe label"],
  ["Error in tRPC handler on path ' ':", "server log line"],
  // Better Auth wire messages, reproduced exactly by the auth route's
  // rate-limit guard; the web client localizes them via API_MESSAGE_KEYS.
  ["Too many requests. Please try again later.", "Better Auth 429 wire message"],
  // Step-up wire messages; the web client localizes them via API_MESSAGE_KEYS.
  ["Step-up authentication required", "step-up wire message"],
  ["That confirmation did not match", "step-up wire message"],
  ["Two-factor authentication required for staff actions", "staff 2FA wire message"],
  ["If this email exists in our system, check your email for the reset link", "Better Auth reset wire message"],
]);

/**
 * Raw enum-ish fields that may be rendered verbatim because they are
 * technical identifiers or free text written by a person, keyed by the
 * exact JSX expression. Anything else must go through the dictionary.
 */
const RAW_FIELD_ALLOWLIST = new Map([
  ["job.type", "background-job type identifier (admin monitoring, mono)"],
  ["item.action", "audit-log action identifier (admin, mono)"],
  ["item.targetType", "audit-log target identifier (admin, mono)"],
  ["warning.reason", "free text written by the moderator who warned"],
]);

/**
 * Dynamic key prefixes t(`prefix.${value}`) and every expansion the UI
 * can produce. A new dynamic prefix must be registered here.
 */
const DYNAMIC_KEYS = new Map([
  ["wallpaper.", ["aurora", "lagoon", "sunset", "dusk", "strafes", "plain"]],
  ["social.visibilityBadge.", ["friends", "closeFriends", "list", "onlyMe"]],
  ["social.mode.", ["post", "thread", "article"]],
  ["social.storyElement.", ["text", "sticker", "drawing", "poll", "quiz", "question", "countdown"]],
  ["interest.", null], // expansions read from packages/api slug catalogs
]);

const TECHNICAL =
  /(^|\s)(cn-|hidden|block|flex|grid|sr-only|absolute|relative|truncate|toaster|group)(\s|$)|[-:[\]/]|\b(px|py|text|bg|border|rounded|font|items|justify|gap|size|inset|overflow|whitespace|max-w|min-h|w-full|leading|tracking|shadow|opacity|translate|scale|rotate|transition|duration|ease|dark|hover|focus-visible|data)-/;

function read(rel) {
  const path = join(root, rel);
  return existsSync(path) ? readFileSync(path, "utf8") : null;
}

/** Blank out comments, preserving length and line numbers. */
function stripComments(source) {
  const out = source.split("");
  let i = 0;
  let state = null;
  let templateDepth = 0;
  while (i < source.length) {
    const ch = source[i];
    const next = source[i + 1] ?? "";
    if (state === "line") {
      if (ch === "\n") state = null;
      else out[i] = " ";
      i += 1;
    } else if (state === "block") {
      if (ch === "*" && next === "/") {
        out[i] = out[i + 1] = " ";
        i += 2;
        state = null;
      } else {
        if (ch !== "\n") out[i] = " ";
        i += 1;
      }
    } else if (state === "'" || state === '"') {
      if (ch === "\\") i += 2;
      else {
        if (ch === state || ch === "\n") state = null;
        i += 1;
      }
    } else if (state === "`") {
      if (ch === "\\") i += 2;
      else if (ch === "$" && next === "{") {
        templateDepth += 1;
        i += 2;
      } else if (ch === "}" && templateDepth > 0) {
        templateDepth -= 1;
        i += 1;
      } else {
        if (ch === "`" && templateDepth === 0) state = null;
        i += 1;
      }
    } else if (ch === "/" && next === "/") {
      state = "line";
      out[i] = out[i + 1] = " ";
      i += 2;
    } else if (ch === "/" && next === "*") {
      state = "block";
      out[i] = out[i + 1] = " ";
      i += 2;
    } else {
      if (ch === "'" || ch === '"' || ch === "`") state = ch;
      i += 1;
    }
  }
  return out.join("");
}

function parseDictionary(source, where) {
  const entries = new Map();
  for (const match of source.matchAll(/"([^"]+)":\s*"((?:[^"\\]|\\.)*)"/g)) {
    const [, key, raw] = match;
    if (entries.has(key)) fail(where, `duplicate key "${key}"`);
    let value = raw;
    try {
      value = JSON.parse(`"${raw}"`);
    } catch {
      /* keep raw */
    }
    entries.set(key, value);
  }
  return entries;
}

const paramsOf = (value) =>
  [...value.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(",");

function checkParity(dictionaries, where, languages = LANGUAGES) {
  const base = dictionaries.get("en");
  if (!base || base.size === 0) {
    fail(where, "English base dictionary is missing or empty");
    return base ?? new Map();
  }
  for (const language of languages) {
    const dict = dictionaries.get(language);
    if (!dict) {
      fail(where, `missing ${language} dictionary`);
      continue;
    }
    for (const key of base.keys()) {
      if (!dict.has(key)) fail(where, `${language} is missing key "${key}"`);
    }
    for (const key of dict.keys()) {
      if (!base.has(key)) fail(where, `${language} has extra key "${key}"`);
    }
    for (const [key, value] of dict) {
      if (!value.trim()) fail(where, `${language} key "${key}" is empty`);
      if (base.has(key) && paramsOf(value) !== paramsOf(base.get(key))) {
        fail(where, `${language} key "${key}" has different {params} than en`);
      }
    }
  }
  for (const key of base.keys()) {
    if (!key.endsWith(".one")) continue;
    const stem = key.slice(0, -".one".length);
    for (const form of ["one", "few", "many", "other"]) {
      if (!base.has(`${stem}.${form}`)) {
        fail(where, `plural base "${stem}" is missing ".${form}"`);
      }
    }
  }
  return base;
}

function* walk(dir) {
  if (!existsSync(dir)) return;
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) yield* walk(path);
    else if (/\.tsx?$/.test(entry)) yield path;
  }
}

const isSkipped = (rel) =>
  rel.includes(".test.") ||
  rel.includes("/lib/i18n/") ||
  rel.endsWith("apps/server/src/i18n.ts") ||
  rel.includes("routeTree.gen");

/* 1. Dictionary parity (web + server) */

const webDicts = new Map();
for (const language of LANGUAGES) {
  const rel = `apps/web/src/lib/i18n/${language}.ts`;
  const source = read(rel);
  if (source === null) fail(rel, "dictionary file is missing");
  else webDicts.set(language, parseDictionary(source, rel));
}
const webBase = checkParity(webDicts, "apps/web/src/lib/i18n");
const webNamespaces = new Set([...webBase.keys()].map((k) => k.split(".")[0]));
const pluralBases = new Set(
  [...webBase.keys()].filter((k) => k.endsWith(".one")).map((k) => k.slice(0, -4)),
);
const webKeyExists = (key) => webBase.has(key) || pluralBases.has(key);

// Keep the full six-language checks independent from the smaller, lazy
// public dictionaries. Include literal keys used by public components so
// reusing an existing key there cannot silently introduce English fallback.
const preferences = read("apps/web/src/lib/preferences.ts");
const entryCodes = /\bENTRY_LANGUAGES\s*=\s*\[([^\]]*)\]/.exec(preferences)?.[1] ?? "";
const entryLanguages = [...entryCodes.matchAll(/"([\w-]+)"/g)].map((match) => match[1]);
const publicDir = "apps/web/src/lib/i18n/public";
const entryBase = new Map();
if (preferences !== null && !entryLanguages.length) {
  fail("apps/web/src/lib/preferences.ts", "missing public-entry language list");
}
if (entryLanguages.length) {
  const entryDicts = new Map([["en", entryBase]]);
  const publicKeys = new Set(["settings.language"]);
  for (const key of webBase.keys()) {
    if (/^(?:landing|auth|validation|kind|meta)\./.test(key)) publicKeys.add(key);
  }
  for (const path of walk(join(root, "apps/web/src"))) {
    const rel = relative(root, path).replaceAll("\\", "/");
    if (isSkipped(rel)) continue;
    if (!/\/(?:routes\/(?:index|login|register)|components\/(?:landing[^.]*|sign-(?:in|up)-form|auth-page-shell|account-kind|account\/oauth-buttons|beta7\/beta-section|mode-toggle|loader))\.tsx$/.test(rel)) continue;
    for (const [, key] of stripComments(read(rel)).matchAll(/["'`]([\w.-]+)["'`]/g)) {
      if (webBase.has(key)) publicKeys.add(key);
    }
  }
  for (const code of entryLanguages) {
    const rel = `${publicDir}/${code}.ts`;
    const source = read(rel);
    if (source === null) {
      fail(rel, "dictionary file is missing");
      continue;
    }
    const dict = parseDictionary(source, rel);
    entryDicts.set(code, dict);
    for (const key of dict.keys()) publicKeys.add(key);
  }
  for (const key of publicKeys) {
    if (webBase.has(key)) entryBase.set(key, webBase.get(key));
  }
  checkParity(entryDicts, publicDir, entryLanguages);
}

const serverDicts = new Map();
{
  const rel = "apps/server/src/i18n.ts";
  const source = read(rel);
  if (source === null) {
    fail(rel, "server dictionary file is missing");
  } else {
    const markers = [
      ["en", source.indexOf("const en = {")],
      ...LANGUAGES.filter((l) => l !== "en").map((l) => [l, source.indexOf(`\n  ${l}: {`)]),
    ].filter(([, at]) => at >= 0);
    markers.sort((a, b) => a[1] - b[1]);
    markers.forEach(([language, at], index) => {
      const end = markers[index + 1]?.[1] ?? source.length;
      serverDicts.set(language, parseDictionary(source.slice(at, end), rel));
    });
    for (const language of LANGUAGES) {
      if (!serverDicts.has(language)) fail(rel, `missing ${language} dictionary`);
    }
  }
}
const serverBase = checkParity(serverDicts, "apps/server/src/i18n.ts");
const serverPluralBases = new Set(
  [...serverBase.keys()].filter((k) => k.endsWith(".one")).map((k) => k.slice(0, -4)),
);
const serverKeyExists = (key) => serverBase.has(key) || serverPluralBases.has(key);

{
  const slugs = [];
  for (const [rel, name] of [
    ["packages/api/src/lib/extras.ts", "INTEREST_SLUGS"],
    ["packages/api/src/lib/unique.ts", "EXTRA_INTEREST_SLUGS"],
  ]) {
    const source = read(rel);
    if (!source) continue;
    const block = new RegExp(`${name}\\s*=\\s*\\[([\\s\\S]*?)\\]`).exec(source)?.[1] ?? "";
    slugs.push(...[...block.matchAll(/"([^"]+)"/g)].map((m) => m[1]));
  }
  if (slugs.length > 0) DYNAMIC_KEYS.set("interest.", slugs);
  for (const [prefix, expansions] of DYNAMIC_KEYS) {
    if (!expansions) continue;
    for (const expansion of expansions) {
      if (!webKeyExists(`${prefix}${expansion}`)) {
        fail("dynamic keys", `missing key "${prefix}${expansion}" in web dictionaries`);
      }
    }
  }
}

/* 2 + 3. Used keys and hardcoded copy */

const KEY_LIKE = /^[a-z][a-zA-Z0-9]*(?:\.[a-zA-Z0-9]+)+$/;
const LABEL_PROPS =
  "label|labelKey|title|titleKey|desc|description|heading|verb|key|successKey|messageKey|emptyKey|hintKey";
const COPY_PROPS =
  "label|title|description|heading|message|subject|placeholder|ariaLabel|alt|hint|emptyText|confirmLabel|cancelLabel|aria-label";
const COPY_ATTRS = "placeholder|title|aria-label|aria-description|alt|label";
const RAW_FIELDS =
  "type|status|kind|role|reason|action|source|level|category|visibility|gender|targetType";
const WORDS = /[A-Za-zÀ-ž]{2,}(?:\s+[A-Za-zÀ-ž]{2,})+/;

function checkUsedKey(rel, line, key, kind) {
  if (!webKeyExists(key)) {
    fail(`${rel}:${line}`, `${kind} uses missing key "${key}" (not in en dictionary)`);
  }
}

function checkCopy(rel, line, value, kind) {
  const trimmed = value.trim();
  if (!trimmed || ALLOWLIST.has(trimmed)) return;
  if (KEY_LIKE.test(trimmed) && webNamespaces.has(trimmed.split(".")[0])) return;
  if (/^(https?:\/\/|www\.|#|\+?\d|[\w.+-]+@)/.test(trimmed)) return;
  if (trimmed.includes("${") || /^[A-Z0-9_]+$/.test(trimmed)) return; // interpolation / error code
  // Class lists in title/description slots; a hyphenated sentence is copy.
  if (TECHNICAL.test(trimmed) && !/[A-ZÀ-Ž][a-zà-ž]+ [a-zà-ž]+ [a-zà-ž]+/.test(trimmed)) return;
  if (!/[A-Za-zÀ-ž]{2,}/.test(trimmed)) return;
  fail(`${rel}:${line}`, `hardcoded ${kind} ${JSON.stringify(trimmed)}`);
}

let scanned = 0;
for (const dir of ROOTS) {
  for (const file of walk(join(root, dir))) {
    const rel = relative(root, file).replaceAll("\\", "/");
    const isRuntime = rel === "apps/web/src/lib/i18n/index.ts";
    if (!isRuntime && isSkipped(rel)) continue;
    const isServer = rel.startsWith("apps/server/");
    const isTsx = rel.endsWith(".tsx");
    const raw = readFileSync(file, "utf8");
    try {
      auditSource({
        source: raw,
        rel,
        allowlist: DISPLAY_VALUES,
        fail: (line, message) => fail(`${rel}:${line}`, message),
        checkKey(line, key, name) {
          if (name !== "translateServer") checkUsedKey(rel, line, key, `${name}()`);
          else if (!serverKeyExists(key)) {
            fail(`${rel}:${line}`, `translateServer() uses missing server key "${key}"`);
          }
        },
      });
      scanned++;
    } catch (error) {
      fail(rel, `could not audit source: ${error.message}`);
    }
    // The runtime intentionally stores English API messages as lookup keys.
    if (isRuntime) continue;
    const source = stripComments(raw);

    source.split("\n").forEach((line, index) => {
      const at = index + 1;

      for (const m of line.matchAll(new RegExp(`\\b(?:${LABEL_PROPS})\\s*[:=]\\s*"([^"]+)"`, "g"))) {
        if (KEY_LIKE.test(m[1]) && webNamespaces.has(m[1].split(".")[0])) {
          checkUsedKey(rel, at, m[1], "label property");
        }
      }
      for (const m of line.matchAll(/"[^"]+"\s*:\s*"([a-z][\w]*(?:\.[\w]+)+)"/g)) {
        if (webNamespaces.has(m[1].split(".")[0])) checkUsedKey(rel, at, m[1], "record value");
      }
      for (const m of line.matchAll(/\[\s*"[^"]+"\s*,\s*"([a-z][\w]*(?:\.[\w]+)+)"/g)) {
        if (webNamespaces.has(m[1].split(".")[0])) checkUsedKey(rel, at, m[1], "tuple label");
      }
      for (const m of line.matchAll(/(?:\breturn\s+|\?\s*|:\s*)"([a-z][\w]*(?:\.[\w]+)+)"/g)) {
        const before = line.slice(0, m.index);
        if (/\b(?:permission|id|value|field|type|kind|status)\s*:?\s*$/.test(before)) continue;
        if (webNamespaces.has(m[1].split(".")[0])) checkUsedKey(rel, at, m[1], "key literal");
      }
      for (const m of line.matchAll(/\bt\(\s*`([a-z][\w.]*\.)\$\{/g)) {
        if (!DYNAMIC_KEYS.has(m[1])) {
          fail(
            `${rel}:${at}`,
            `dynamic key prefix "${m[1]}" is not registered in DYNAMIC_KEYS (scripts/check-i18n.mjs)`,
          );
        }
      }
      if (isServer) {
        for (const m of line.matchAll(/\berror:\s*"(error[A-Z]\w*)"/g)) {
          if (!serverKeyExists(m[1])) {
            fail(`${rel}:${at}`, `error code "${m[1]}" has no server dictionary entry`);
          }
        }
      }

      for (const m of line.matchAll(
        new RegExp(`\\b(?:${COPY_ATTRS})\\s*=\\s*(?:"([^"]+)"|\\{\\s*"([^"]+)"\\s*\\})`, "g"),
      )) {
        checkCopy(rel, at, m[1] ?? m[2] ?? "", "attribute");
      }
      for (const m of line.matchAll(new RegExp(`\\b(?:${COPY_PROPS})\\s*:\\s*"([^"]+)"`, "g"))) {
        checkCopy(rel, at, m[1], "property");
      }
      for (const m of line.matchAll(
        /\b(?:toast\.(?:success|error|info|warning)|alert|confirm)\(\s*"([^"]+)"/g,
      )) {
        checkCopy(rel, at, m[1], "toast/dialog");
      }

      for (const m of line.matchAll(/"((?:[^"\\]|\\.){3,})"|'((?:[^'\\]|\\.){3,})'|`((?:[^`\\]|\\.){3,})`/g)) {
        let value = m[1] ?? m[2] ?? m[3] ?? "";
        if (m[3] !== undefined) {
          value = value
            .replace(/\$\{[^}]*\}/g, " ")
            .replace(/<[^>]*>/g, " ")
            .replace(/\b(?:class|className|style)="[^"]*"/g, " ");
        }
        if (!WORDS.test(value)) continue;
        if (value.includes("<") || value.includes("://")) continue;
        if (/=>|\(\)|;|\{|\}|=/.test(value)) continue;
        if (ALLOWLIST.has(value.trim())) continue;
        // A hyphen alone does not make a sentence technical ("New sign-in…").
        if (TECHNICAL.test(value) && !/[A-ZÀ-Ž][a-zà-ž]+ [a-zà-ž]+ [a-zà-ž]+/.test(value)) continue;
        fail(`${rel}:${at}`, `hardcoded string ${JSON.stringify(value.trim())}`);
      }
      for (const m of line.matchAll(/>([A-Za-zÀ-ž][^<>{}$]{1,}?)</g)) {
        if (line.includes("`") || line.includes('"<') || line.includes("'<")) {
          checkCopy(rel, at, m[1], "HTML text");
        }
      }
      for (const m of line.matchAll(/\b(?:aria-label|title|alt|placeholder)="([A-Za-zÀ-ž][^"$]{1,}?)"/g)) {
        if (line.includes("`")) checkCopy(rel, at, m[1], "HTML attribute");
      }

      if (isTsx) {
        for (const m of line.matchAll(/(?:\?\?|\|\|)\s*"([A-ZÀ-Ž][^"]{1,60})"/g)) {
          checkCopy(rel, at, m[1], "fallback");
        }
        for (const m of line.matchAll(/\?\s*"([A-ZÀ-Ž][^"]{1,60})"\s*:\s*"([A-ZÀ-Ž][^"]{1,60})"/g)) {
          checkCopy(rel, at, m[1], "ternary");
          checkCopy(rel, at, m[2], "ternary");
        }
        for (const m of line.matchAll(
          new RegExp(`\\{\\s*([a-zA-Z_$][\\w$]*(?:\\.[\\w$]+)*\\.(${RAW_FIELDS}))\\s*\\}`, "g"),
        )) {
          const expr = m[1];
          const before = line.slice(0, m.index);
          const after = line.slice(m.index + m[0].length);
          const asChild =
            />\s*$/.test(before) ||
            /^\s*(?:<|·|\})/.test(after) ||
            /\}\s*$/.test(before) ||
            line.trim() === m[0].trim();
          if (!asChild) continue;
          if (RAW_FIELD_ALLOWLIST.has(expr)) continue;
          fail(`${rel}:${at}`, `raw enum field {${expr}} rendered without a dictionary label`);
        }
        for (const m of line.matchAll(
          new RegExp(
            `\\b(?:aria-label|title|alt)=\\{\\s*\`[^\\\`]*\\$\\{\\s*([\\w$.]+\\.(${RAW_FIELDS}))\\s*\\}`,
            "g",
          ),
        )) {
          if (RAW_FIELD_ALLOWLIST.has(m[1])) continue;
          fail(
            `${rel}:${at}`,
            `raw enum field \${${m[1]}} in aria-label/title without a dictionary label`,
          );
        }
      }
    });
  }
}

/* 4. Static surfaces */

{
  const rel = "apps/web/public/offline.html";
  const offline = read(rel);
  const offlineJs = read("apps/web/public/offline.js");
  if (offline === null) {
    fail(rel, "offline page is missing");
  } else if (offlineJs === null) {
    fail("apps/web/public/offline.js", "offline script is missing");
  } else {
    const json = /var MESSAGES = (\{[\s\S]*?\});/.exec(offlineJs)?.[1];
    let messages = null;
    try {
      messages = json ? JSON.parse(json) : null;
    } catch {
      messages = null;
    }
    if (!messages) {
      fail("apps/web/public/offline.js", "could not parse the MESSAGES dictionary");
    } else {
      const baseKeys = Object.keys(messages.en ?? {}).sort();
      for (const language of LANGUAGES) {
        const dict = messages[language];
        if (!dict) {
          fail(rel, `missing ${language} messages`);
          continue;
        }
        if (JSON.stringify(Object.keys(dict).sort()) !== JSON.stringify(baseKeys)) {
          fail(rel, `${language} message keys differ from en`);
        }
        for (const [key, value] of Object.entries(dict)) {
          if (!String(value).trim()) fail(rel, `${language} key "${key}" is empty`);
        }
      }
      const heading = /id="offline-heading">([^<]+)</.exec(offline)?.[1];
      if (heading && messages.en && heading !== messages.en["offline.heading"]) {
        fail(rel, "static heading differs from en offline.heading");
      }
      const retry = /id="offline-retry"[^>]*>([^<]+)</.exec(offline)?.[1];
      if (retry && messages.en && retry !== messages.en["common.tryAgain"]) {
        fail(rel, "static retry label differs from en common.tryAgain");
      }
    }
  }
}

{
  const indexHtml = read("apps/web/index.html");
  if (indexHtml !== null && webBase.size > 0) {
    const title = /<title>([^<]+)<\/title>/.exec(indexHtml)?.[1];
    if (title && title !== webBase.get("meta.title")) {
      fail("apps/web/index.html", "<title> differs from en meta.title");
    }
    for (const m of indexHtml.matchAll(
      /<meta\s+(?:name|property)="(?:description|og:description|twitter:description)"\s+content="([^"]+)"/g,
    )) {
      if (m[1] !== webBase.get("meta.description")) {
        fail("apps/web/index.html", "meta description differs from en meta.description");
      }
    }
  }
  const manifestRaw = read("apps/web/public/manifest.webmanifest");
  if (manifestRaw !== null && webBase.size > 0) {
    try {
      const manifest = JSON.parse(manifestRaw);
      if (manifest.description !== webBase.get("meta.description")) {
        fail(
          "apps/web/public/manifest.webmanifest",
          "description differs from en meta.description",
        );
      }
    } catch {
      fail("apps/web/public/manifest.webmanifest", "manifest is not valid JSON");
    }
  }
}

if (findings.length > 0) {
  console.error(`check-i18n: ${findings.length} problem(s):`);
  for (const finding of findings) console.error(`  ${finding}`);
  process.exit(1);
}
console.log(
  `check-i18n: clean (${webBase.size} web keys + ${serverBase.size} server keys, ` +
    `${LANGUAGES.length} full languages, ${entryBase.size} keys × ${entryLanguages.length} public-entry languages, ` +
    `${scanned} source modules scanned, no missing keys or flagged UI literals)`,
);
