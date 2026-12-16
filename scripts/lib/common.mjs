// Shared utilities for RC1 setup, development, verification and diagnostics.
// Windows, Linux and macOS. Node >= 20, no extra dependencies.
// Never print secret values. Report only variable names and validation results.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import net from "node:net";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
export const isWin = process.platform === "win32";

/** Find a command on PATH without running it with user-supplied arguments. */
export function which(cmd) {
  const probe = isWin ? "where" : "which";
  const r = spawnSync(probe, [cmd], { encoding: "utf8" });
  return r.status === 0 ? r.stdout.trim().split(/\r?\n/)[0] : null;
}

/**
 * Run a command. Windows .cmd/.bat wrappers (pnpm, npm) require a shell.
 * Return { status, stdout, stderr, error } instead of throwing.
 */
export function run(cmd, args = [], opts = {}) {
  const r = spawnSync(cmd, args, {
    cwd: opts.cwd ?? root,
    env: { ...process.env, ...(opts.env ?? {}) },
    encoding: "utf8",
    shell: isWin,
    timeout: opts.timeoutMs,
    stdio: opts.inherit ? "inherit" : "pipe",
    maxBuffer: 64 * 1024 * 1024,
  });
  return {
    status: r.status ?? (r.error ? 127 : 1),
    stdout: r.stdout ?? "",
    stderr: r.stderr ?? "",
    error: r.error ?? null,
  };
}

export function versionOf(cmd, args = ["--version"]) {
  if (!which(cmd)) return null;
  const r = run(cmd, args);
  if (r.status !== 0) return null;
  return (r.stdout || r.stderr).trim().split(/\r?\n/)[0] || null;
}

/**
 * Resolve pnpm: $PNPM -> pnpm on PATH -> corepack pnpm.
 * Only use `npx pnpm` when ALLOW_NPX_PNPM=1 explicitly permits a download.
 */
export function resolvePnpm() {
  if (process.env.PNPM) return { cmd: process.env.PNPM, prefix: [], label: process.env.PNPM };
  if (which("pnpm")) return { cmd: "pnpm", prefix: [], label: "pnpm" };
  if (which("corepack")) return { cmd: "corepack", prefix: ["pnpm"], label: "corepack pnpm" };
  if (process.env.ALLOW_NPX_PNPM === "1" && which("npx"))
    return { cmd: "npx", prefix: ["--yes", "pnpm"], label: "npx pnpm" };
  return null;
}

export function runPnpm(args, opts = {}) {
  const pnpm = resolvePnpm();
  if (!pnpm) return { status: 127, stdout: "", stderr: "pnpm not found", error: new Error("pnpm not found") };
  return run(pnpm.cmd, [...pnpm.prefix, ...args], opts);
}

/** Find a local executable in node_modules/.bin when pnpm is not on PATH. */
export function localBin(name) {
  const p = join(root, "node_modules", ".bin", isWin ? `${name}.cmd` : name);
  return existsSync(p) ? p : null;
}

/** Distinguish a missing Docker CLI from an unreachable daemon. */
export function dockerState() {
  if (!which("docker")) return { cli: false, compose: false, daemon: false, detail: "docker not found on PATH" };
  const compose = run("docker", ["compose", "version"]);
  const info = run("docker", ["info", "--format", "{{.ServerVersion}}"], { timeoutMs: 15_000 });
  return {
    cli: true,
    compose: compose.status === 0,
    daemon: info.status === 0,
    detail:
      info.status === 0
        ? `daemon ${info.stdout.trim()}`
        : "Docker CLI found, but the daemon is not responding. Is Docker Desktop or the Docker service running?",
  };
}

/** Parse an .env file into a Map without printing its values. */
export function parseEnvFile(path) {
  const map = new Map();
  if (!existsSync(path)) return map;
  for (const raw of readFileSync(path, "utf8").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const m = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!m) continue;
    let value = m[2].trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'")))
      value = value.slice(1, -1);
    else value = value.replace(/\s+#.*$/, "").trim();
    map.set(m[1], value);
  }
  return map;
}

/** Load environment files without overriding values already set in process.env. */
export function loadDotEnv(...files) {
  for (const file of files.length ? files : [".env"]) {
    for (const [k, v] of parseEnvFile(join(root, file)))
      if (process.env[k] === undefined) process.env[k] = v;
  }
}

// Development values and placeholders that production must reject.
const DEV_PATTERNS = [
  /dev[-_]?(password|secret|only)/i,
  /change[-_ ]?me/i,
  /zmien[-_ ]?mnie/i,
  /placeholder/i,
  /example\.(com|org|net)/i,
  /twojadomena|twoja-domena|yourdomain|your-domain/i,
  /^(password|secret|test|demo|admin|root|postgres|blabber)$/i,
  /your[-_]/i,
  /xxxx/i,
  /^<.*>$/,
  /^\$\{/,
];

export function looksLikeDevSecret(value) {
  if (!value) return true;
  return DEV_PATTERNS.some((re) => re.test(value));
}

export function isLocalhostUrl(value) {
  try {
    const u = new URL(value);
    return ["localhost", "127.0.0.1", "::1"].includes(u.hostname);
  } catch {
    return false;
  }
}

/** Validate a secret without revealing it. */
export function secretVerdict(value, { minLength = 16 } = {}) {
  if (!value) return { ok: false, reason: "missing" };
  if (looksLikeDevSecret(value)) return { ok: false, reason: "looks like a development value or placeholder" };
  if (value.length < minLength) return { ok: false, reason: `too short (< ${minLength} characters)` };
  return { ok: true, reason: "set" };
}

export async function probeHttp(url, { timeoutMs = 4000, method = "GET" } = {}) {
  try {
    const res = await fetch(url, { method, signal: AbortSignal.timeout(timeoutMs), redirect: "manual" });
    const text = method === "HEAD" ? "" : await res.text().catch(() => "");
    return { ok: true, status: res.status, text: text.slice(0, 200_000) };
  } catch (err) {
    return { ok: false, status: 0, error: err?.cause?.code ?? err?.name ?? "fetch failed" };
  }
}

export function probeTcp(host, port, timeoutMs = 3000) {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port: Number(port) });
    const done = (ok) => {
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs);
    socket.once("connect", () => done(true));
    socket.once("timeout", () => done(false));
    socket.once("error", () => done(false));
  });
}

/** --flag, --key=value, --key value; other arguments go in _. */
export function parseArgs(argv = process.argv.slice(2)) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const eq = a.indexOf("=");
      if (eq > 2) out[a.slice(2, eq)] = a.slice(eq + 1);
      else if (argv[i + 1] && !argv[i + 1].startsWith("--")) out[a.slice(2)] = argv[++i];
      else out[a.slice(2)] = true;
    } else out._.push(a);
  }
  return out;
}

/** Report PASS/FAIL/SKIP/WARN results. Only failures affect the exit code. */
export class Reporter {
  constructor(title) {
    this.title = title;
    this.rows = [];
    if (title) console.log(`\n== ${title} ==`);
  }
  add(status, name, detail = "") {
    this.rows.push({ status, name, detail });
    const mark = { PASS: "PASS", FAIL: "FAIL", SKIP: "SKIP", WARN: "WARN" }[status];
    console.log(`[${mark}] ${name}${detail ? ` — ${detail}` : ""}`);
    return status === "PASS";
  }
  pass(name, detail) { return this.add("PASS", name, detail); }
  fail(name, detail) { return this.add("FAIL", name, detail); }
  skip(name, detail) { return this.add("SKIP", name, detail); }
  warn(name, detail) { return this.add("WARN", name, detail); }
  get failed() { return this.rows.filter((r) => r.status === "FAIL"); }
  summary() {
    const c = (s) => this.rows.filter((r) => r.status === s).length;
    console.log(
      `\nSummary: PASS=${c("PASS")} FAIL=${c("FAIL")} SKIP=${c("SKIP")} WARN=${c("WARN")}`,
    );
    if (this.failed.length)
      console.log(`Failed: ${this.failed.map((r) => r.name).join("; ")}`);
    if (c("SKIP"))
      console.log("Skipped checks did not run and do not count as passes. See the reasons above.");
    return this.failed.length ? 1 : 0;
  }
}

export function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}
