import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
// TypeScript 7 no longer exposes the JavaScript compiler API used here.
import ts from "typescript-ast";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const routerEntry = join(root, "packages/api/src/routers/index.ts");
const target = join(root, "apps/fumadocs/content/docs/api/procedures.mdx");
const modules = new Map();

function load(path) {
  if (modules.has(path)) return modules.get(path);
  const source = ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true);
  const variables = new Map();
  const imports = new Map();
  for (const statement of source.statements) {
    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name) && declaration.initializer) {
          variables.set(declaration.name.text, declaration.initializer);
        }
      }
    }
    if (ts.isImportDeclaration(statement) && ts.isStringLiteral(statement.moduleSpecifier)) {
      const named = statement.importClause?.namedBindings;
      const module = statement.moduleSpecifier.text;
      if (module.startsWith(".") && named && ts.isNamedImports(named)) {
        for (const entry of named.elements) {
          imports.set(entry.name.text, {
            path: join(dirname(path), module + ".ts"),
            name: entry.propertyName?.text ?? entry.name.text,
          });
        }
      }
    }
  }
  const value = { path, source, variables, imports };
  modules.set(path, value);
  return value;
}

function readIdentifier(name, module) {
  if (module.variables.has(name)) return [module.variables.get(name), module];
  if (module.imports.has(name)) {
    const imported = module.imports.get(name);
    return readIdentifier(imported.name, load(imported.path));
  }
  throw new Error("Unresolved router symbol: " + name + " in " + module.path);
}

const procedures = [];
function visit(expression, module, prefix = []) {
  if (ts.isIdentifier(expression)) {
    const [value, owner] = readIdentifier(expression.text, module);
    return visit(value, owner, prefix);
  }
  if (!ts.isCallExpression(expression)) throw new Error("Expected call: " + prefix.join("."));
  const fn = expression.expression;
  if (ts.isIdentifier(fn) && fn.text === "router") {
    const config = expression.arguments[0];
    if (!config || !ts.isObjectLiteralExpression(config)) throw new Error("Expected router object");
    for (const member of config.properties) {
      if (!ts.isPropertyAssignment(member) ||
          !(ts.isIdentifier(member.name) || ts.isStringLiteral(member.name))) {
        throw new Error("Unsupported router member in " + module.path + ": " + member.getText(module.source));
      }
      visit(member.initializer, module, [...prefix, member.name.text]);
    }
    return;
  }
  if (!ts.isPropertyAccessExpression(fn) || !["query", "mutation", "subscription"].includes(fn.name.text)) {
    throw new Error("Unsupported procedure: " + prefix.join("."));
  }
  let builder = fn.expression;
  let input = false;
  while (ts.isCallExpression(builder) && ts.isPropertyAccessExpression(builder.expression)) {
    input ||= builder.expression.name.text === "input";
    builder = builder.expression.expression;
  }
  if (!ts.isIdentifier(builder) || !["publicProcedure", "protectedProcedure"].includes(builder.text)) {
    throw new Error("Unsupported procedure base: " + prefix.join("."));
  }
  procedures.push({
    path: prefix.join("."),
    kind: fn.name.text,
    auth: builder.text === "publicProcedure" ? "Public" : "Session",
    input: input ? "Schema" : "None declared",
    source: relative(root, module.path),
  });
}

const entry = load(routerEntry);
visit(entry.variables.get("appRouter"), entry);
if (new Set(procedures.map(({ path }) => path)).size !== procedures.length) {
  throw new Error("Duplicate registered tRPC procedure");
}

const groups = Map.groupBy(procedures, (item) => item.path.split(".").slice(0, -1).join(".") || "Root");
const document = [
  "---",
  "title: Registered tRPC procedures",
  "description: Source-generated inventory of internal tRPC names, operation kinds and base authentication.",
  "---",
  "",
  "This source-generated inventory lists all **" + procedures.length + "** procedures registered by the app router.",
  "These are internal web application contracts, not stable public bot endpoints.",
  "A session is a minimum requirement, not a grant of access: individual handlers can check",
  "ownership, role, visibility, account state or feature configuration.",
  "",
  "'Schema' means the builder declares an input validator. See the handler and the",
  "[API overview](./index.mdx) for contracts, permission boundaries and related guides.",
  "",
  "After changing router registration, regenerate this page from the repository root:",
  "",
  "```bash",
  "node apps/fumadocs/scripts/check-api-reference.mjs --write",
  "```",
];
for (const [label, rows] of groups) {
  document.push("", "## " + label, "", "Source: `" + rows[0].source + "`.", "",
    "| Procedure | Operation | Base authentication | Input |",
    "| --- | --- | --- | --- |");
  for (const row of rows) {
    document.push("| `" + row.path + "` | " + row.kind + " | " + row.auth + " | " + row.input + " |");
  }
}

const expected = document.join("\n") + "\n";
if (process.argv.includes("--write")) {
  writeFileSync(target, expected);
} else if (readFileSync(target, "utf8") !== expected) {
  throw new Error("The procedure inventory is stale; run with --write.");
}
const guideDirectory = dirname(target);
const guidePaths = readdirSync(guideDirectory)
  .filter((name) => name.endsWith(".mdx") && name !== "procedures.mdx")
  .map((name) => join(guideDirectory, name));
guidePaths.push(join(guideDirectory, "..", "bot-accounts.mdx"));
const guides = guidePaths.map((path) => readFileSync(path, "utf8")).join("\n");
const guideNames = new Set(guides.match(/\b[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)*\b/g) ?? []);
const missing = procedures.filter((item) => !guideNames.has(item.path));
if (missing.length && !process.argv.includes("--write")) {
  throw new Error("Unmentioned procedures in API guides: " + missing.map((item) => item.path).join(", "));
}
console.log("Verified " + procedures.length + " registered tRPC procedures in " + groups.size
  + " namespaces; " + (procedures.length - missing.length) + " referenced in guide text by exact name.");
