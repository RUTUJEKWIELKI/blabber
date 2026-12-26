#!/usr/bin/env node
/**
 * Static audit: Prisma schema vs migration SQL (Beta 1).
 *
 * No database needed. Parses packages/db/prisma/schema/*.prisma (models,
 * scalar fields, @@map, @@index/@@unique, relations with FKs) and every
 * packages/db/prisma/migrations/<name>/migration.sql in order (CREATE
 * TABLE, ADD COLUMN, ADD CONSTRAINT ... FOREIGN KEY, CREATE INDEX,
 * DROP ...), then reports:
 *   - schema tables/columns/indexes/FKs no migration creates
 *   - migration tables/columns the schema no longer knows
 *   - tables migrations alter but never create (pre-migration baseline)
 *
 * Usage: node scripts/audit-migrations.mjs [--markdown]
 * Exit code 1 when schema objects are missing from migrations
 * (baseline tables are reported, not fatal — see docs/migrations-audit.md).
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const schemaDir = join(root, "packages/db/prisma/schema");
const migrationsDir = join(root, "packages/db/prisma/migrations");
const markdown = process.argv.includes("--markdown");

/* ---------------- schema parsing ---------------- */

const SCALARS = new Set([
  "String", "Int", "BigInt", "Float", "Decimal", "Boolean",
  "DateTime", "Json", "Bytes",
]);

function parseSchema() {
  const models = new Map(); // model name -> { table, columns:Set, indexes:[], fks:[] }
  const enums = new Set();
  for (const file of readdirSync(schemaDir).filter((f) => f.endsWith(".prisma")).sort()) {
    const source = readFileSync(join(schemaDir, file), "utf8");
    for (const match of source.matchAll(/^enum\s+(\w+)\s*\{/gm)) enums.add(match[1]);
    for (const match of source.matchAll(/^model\s+(\w+)\s*\{([\s\S]*?)^\}/gm)) {
      const [, name, body] = match;
      const table = body.match(/@@map\("([^"]+)"\)/)?.[1] ?? name;
      const columns = new Set();
      const indexes = [];
      const fks = [];
      for (const rawLine of body.split("\n")) {
        const line = rawLine.replace(/\/\/.*$/, "").trim();
        if (!line) continue;
        const indexMatch = line.match(/^@@(index|unique)\(\[([^\]]+)\]/);
        if (indexMatch) {
          const fields = indexMatch[2].split(",").map((f) => f.trim().split(/[\s(]/)[0]);
          // A unique btree on username does not replace its trigram GIN index.
          const method = line.match(/\btype:\s*(\w+)/)?.[1]?.toLowerCase() ?? "btree";
          indexes.push({ unique: indexMatch[1] === "unique", fields, method });
          continue;
        }
        if (line.startsWith("@@")) continue;
        const fieldMatch = line.match(/^(\w+)\s+(\w+)(\[\]|\?)?\s*(.*)$/);
        if (!fieldMatch) continue;
        const [, field, type, , attrs] = fieldMatch;
        if (SCALARS.has(type) || enums.has(type)) {
          columns.add(field);
          if (/@unique\b/.test(attrs)) indexes.push({ unique: true, fields: [field], method: "btree" });
        } else {
          const relation = attrs.match(/@relation\(([^)]*)\)/);
          const fields = relation?.[1].match(/fields:\s*\[([^\]]+)\]/)?.[1]
            ?.split(",").map((f) => f.trim());
          if (fields?.length) fks.push({ field, target: type, fields });
        }
      }
      models.set(name, { name, table, columns, indexes, fks, file });
    }
  }
  return models;
}

/* ---------------- migration parsing ---------------- */

function parseMigrations() {
  const migrations = [];
  const createdTables = new Map(); // table -> migration
  const columns = new Map(); // table -> Set(column)
  const indexes = new Set(); // "table(col,col):method[:unique]"
  const fks = new Set(); // "table(col)"
  const alteredNeverCreated = new Set();
  const addColumn = (table, column) => {
    if (!columns.has(table)) columns.set(table, new Set());
    columns.get(table).add(column);
  };

  const dirs = readdirSync(migrationsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  for (const dir of dirs) {
    const sql = readFileSync(join(migrationsDir, dir, "migration.sql"), "utf8")
      .replace(/--.*$/gm, "");
    const summary = { name: dir, tables: [], columns: 0, indexes: 0, fks: 0, drops: 0 };
    // Prisma normally quotes identifiers, but hand-written migrations may
    // use public-qualified, unquoted PostgreSQL names. Never count tables
    // in another schema as satisfying a public Prisma model.
    for (const match of sql.matchAll(/CREATE\s+TABLE(?:\s+IF NOT EXISTS)?\s+(?:(?:"([^"]+)"|([a-z_][a-z0-9_]*))\s*\.\s*)?(?:"([^"]+)"|([a-z_][a-z0-9_]*))\s*\(/gi)) {
      const schema = match[1] ?? match[2]?.toLowerCase();
      if (schema !== undefined && schema !== "public") continue;
      const table = match[3] ?? match[4].toLowerCase();
      // Balanced-paren scan: bodies contain TIMESTAMP(3), PRIMARY KEY (...)
      // and some migrations write the whole CREATE TABLE on one line.
      let depth = 1;
      let i = match.index + match[0].length;
      const start = i;
      while (i < sql.length && depth > 0) {
        if (sql[i] === "(") depth += 1;
        else if (sql[i] === ")") depth -= 1;
        i += 1;
      }
      const body = sql.slice(start, i - 1);
      summary.tables.push(table);
      if (!createdTables.has(table)) createdTables.set(table, dir);
      // Split only top-level column definitions, not commas inside CHECK,
      // types, tuple keys or quoted SQL strings. Unquoted names fold to
      // lower case. Table constraints are not columns.
      const definitions = [];
      let level = 0, quote = null, offset = 0;
      for (let j = 0; j < body.length; j += 1) {
        const c = body[j];
        if (quote) {
          if (c === quote && body[j + 1] === quote) j += 1;
          else if (c === quote) quote = null;
        } else if (c === "'" || c === '"') quote = c;
        else if (c === "(") level += 1;
        else if (c === ")") level -= 1;
        else if (c === "," && level === 0) {
          definitions.push(body.slice(offset, j));
          offset = j + 1;
        }
      }
      definitions.push(body.slice(offset));
      for (const part of definitions) {
        const column = part.trim().match(/^(?:"([^"]+)"|([a-z_][a-z0-9_]*))\s+/i);
        if (!column || (column[2] && /^(?:constraint|primary|unique|check|foreign|exclude|like)$/i.test(column[2]))) continue;
        addColumn(table, column[1] ?? column[2].toLowerCase());
      }
    }
    for (const match of sql.matchAll(/ALTER TABLE\s+"([^"]+)"\s+ADD COLUMN(?:\s+IF NOT EXISTS)?\s+"([^"]+)"/g)) {
      addColumn(match[1], match[2]);
      summary.columns += 1;
      if (!createdTables.has(match[1])) alteredNeverCreated.add(match[1]);
    }
    for (const match of sql.matchAll(/ALTER TABLE\s+"([^"]+)"\s+ADD CONSTRAINT\s+"[^"]+"\s+FOREIGN KEY\s*\(([^)]+)\)/g)) {
      const cols = match[2].replaceAll('"', "").split(",").map((c) => c.trim());
      fks.add(`${match[1]}(${cols.join(",")})`);
      summary.fks += 1;
      if (!createdTables.has(match[1])) alteredNeverCreated.add(match[1]);
    }
    for (const match of sql.matchAll(/CREATE\s+(UNIQUE\s+)?INDEX(?:\s+IF NOT EXISTS)?\s+"[^"]+"\s+ON\s+"([^"]+)"\s*(?:USING\s+(\w+)\s*)?\(([^)]+)\)/g)) {
      const method = match[3]?.toLowerCase() ?? "btree";
      const cols = match[4].replaceAll('"', "").split(",").map((c) => c.trim().split(/\s/)[0]);
      indexes.add(`${match[2]}(${cols.join(",")}):${method}${match[1] ? ":unique" : ""}`);
      summary.indexes += 1;
    }
    for (const match of sql.matchAll(/DROP TABLE(?:\s+IF EXISTS)?\s+"([^"]+)"/g)) {
      createdTables.delete(match[1]);
      columns.delete(match[1]);
      summary.drops += 1;
    }
    for (const match of sql.matchAll(/ALTER TABLE\s+"([^"]+)"\s+DROP COLUMN(?:\s+IF EXISTS)?\s+"([^"]+)"/g)) {
      columns.get(match[1])?.delete(match[2]);
      summary.drops += 1;
    }
    migrations.push(summary);
  }
  return { migrations, createdTables, columns, indexes, fks, alteredNeverCreated };
}

/* ---------------- comparison ---------------- */

const models = parseSchema();
const mig = parseMigrations();
const byTable = new Map([...models.values()].map((model) => [model.table, model]));

const missingTables = [];
const missingColumns = [];
const missingIndexes = [];
const missingFks = [];
for (const model of models.values()) {
  if (!mig.createdTables.has(model.table)) {
    missingTables.push(model);
    continue;
  }
  const known = mig.columns.get(model.table) ?? new Set();
  for (const column of model.columns) {
    if (!known.has(column)) missingColumns.push(`${model.table}.${column} (${model.file})`);
  }
  for (const index of model.indexes) {
    const key = `${model.table}(${index.fields.join(",")}):${index.method}${index.unique ? ":unique" : ""}`;
    // A unique index also satisfies a plain @@index on the same fields.
    if (!mig.indexes.has(key) && (index.unique || !mig.indexes.has(`${key}:unique`))) {
      missingIndexes.push(key);
    }
  }
  for (const fk of model.fks) {
    const key = `${model.table}(${fk.fields.join(",")})`;
    if (!mig.fks.has(key)) missingFks.push(`${key} -> ${fk.target}`);
  }
}
const unknownTables = [...mig.createdTables.keys()].filter((table) => !byTable.has(table));
const baselineTables = missingTables
  .filter((model) => mig.alteredNeverCreated.has(model.table))
  .map((model) => model.table);
const trulyMissingTables = missingTables
  .filter((model) => !mig.alteredNeverCreated.has(model.table))
  .map((model) => `${model.table} (${model.file})`);

const fatal =
  trulyMissingTables.length + missingColumns.length + missingIndexes.length + missingFks.length;

if (markdown) {
  console.log("| Migration | New tables | Columns | Indexes | FK |");
  console.log("|---|---|---|---|---|");
  for (const m of mig.migrations) {
    console.log(
      `| \`${m.name}\` | ${m.tables.length ? m.tables.map((t) => `\`${t}\``).join(", ") : "—"} | ${m.columns} | ${m.indexes} | ${m.fks} |`,
    );
  }
  console.log("");
}
console.log(`schema models: ${models.size}, migrations: ${mig.migrations.length}`);
console.log(`tables created by migrations: ${mig.createdTables.size}`);
console.log(`baseline tables (altered, never created — pre-migration schema): ${baselineTables.join(", ") || "none"}`);
console.log(`schema tables with no migration at all: ${trulyMissingTables.join(", ") || "none"}`);
console.log(`migration tables unknown to schema: ${unknownTables.join(", ") || "none"}`);
console.log(`missing columns: ${missingColumns.join(", ") || "none"}`);
console.log(`missing indexes: ${missingIndexes.join(", ") || "none"}`);
console.log(`missing FKs: ${missingFks.join(", ") || "none"}`);
process.exit(fatal ? 1 : 0);
