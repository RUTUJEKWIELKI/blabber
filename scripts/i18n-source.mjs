import { parse } from "@babel/parser";

// Only inspect values that actually reach copy sinks. Do not descend into
// conditions, identifier lookups, protocol values, or translation arguments.
const COPY_ATTR =
  /^(?:label|title|placeholder|alt|aria-(?:label|description|roledescription|valuetext)|hint|description|heading|summary|buttonText|errorMessage|helperText|emptyText|ariaLabel)$/;
const DIALOG = /^(?:(?:window\.)?(?:alert|confirm|prompt)|toast(?:\.(?:success|error|info|warning|loading|message))?)$/;

// Syntax and unit labels that the user should see verbatim. Keep these
// exceptions local rather than ignoring entire code or monitoring panels.
const TECHNICAL = new Map([
  ["apps/web/src/components/settings-sections.tsx", new Set([
    "incommon-verify=", '<meta name="incommon-verify" content=" ">',
  ])],
  ["apps/web/src/components/admin-monitoring.tsx", new Set(["p50", "p95", "p99"])],
  ["apps/web/src/components/beta5/personalize.tsx", new Set(["px", "g +"])],
  ["apps/web/src/components/social-app-shell.tsx", new Set(["i"])], // wordmark
]);

export function auditSource({ source, rel, allowlist, fail, checkKey }) {
  const jsx = rel.endsWith(".tsx");
  const tree = parse(source, {
    sourceType: "module",
    plugins: jsx ? ["typescript", "jsx"] : ["typescript"],
    attachComment: false,
  });
  const raw = (node) => source.slice(node.start, node.end);

  function copy(node, kind, value) {
    const text = value.trim().replace(/\s+/gu, " ");
    if (!/\p{L}/u.test(text) || TECHNICAL.get(rel)?.has(text)) return;
    if (allowlist.has(text)) return;
    fail(node.loc.start.line, `hardcoded ${kind} ${JSON.stringify(text)}`);
  }

  function display(node, kind) {
    if (!node) return;
    switch (node.type) {
      case "JSXText":
      case "StringLiteral":
        copy(node, kind, node.value);
        break;
      case "TemplateLiteral":
        copy(node, kind, node.quasis.map((q) => q.value.cooked).join(" "));
        for (const expression of node.expressions) display(expression, kind);
        break;
      case "JSXExpressionContainer":
      case "TSAsExpression":
      case "TSNonNullExpression":
        display(node.expression, kind);
        break;
      case "ConditionalExpression":
        display(node.consequent, kind);
        display(node.alternate, kind);
        break;
      case "LogicalExpression":
        if (node.operator !== "&&") display(node.left, kind);
        display(node.right, kind);
        break;
      case "BinaryExpression":
        if (node.operator === "+") {
          display(node.left, kind);
          display(node.right, kind);
        }
        break;
      case "OptionalMemberExpression":
      case "MemberExpression":
        // User messages and diagnostic logs are data, not API error copy.
        if (/(?:^|\.)(?:err|(?:\w+)?error)\??\.message$/i.test(raw(node))) {
          fail(node.loc.start.line, `raw error message in ${kind}; use tError or tMessage`);
        }
        break;
    }
  }

  function visit(node) {
    if (!node || typeof node.type !== "string") return;
    if (node.type === "JSXElement" || node.type === "JSXFragment") {
      for (const child of node.children) display(child, "JSX text");
    } else if (node.type === "JSXAttribute" && COPY_ATTR.test(node.name.name)) {
      display(node.value, "attribute");
    } else if (node.type === "CallExpression") {
      const name = raw(node.callee);
      if (DIALOG.test(name)) display(node.arguments[0], "toast/dialog");
      if (name === "t" || name === "translate" || name === "translateServer") {
        const key = node.arguments[name === "t" ? 0 : 1];
        if (key?.type === "StringLiteral") checkKey(key.loc.start.line, key.value, name);
        if (key?.type === "TemplateLiteral" && !key.expressions.length) {
          checkKey(key.loc.start.line, key.quasis[0].value.cooked, name);
        }
      }
    }
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) value.forEach(visit);
      else if (value?.type) visit(value);
    }
  }
  visit(tree.program);
}
