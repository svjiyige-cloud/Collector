// Run from the CLI and from Vite's buildStart (release builds call vite directly).
import ts from "typescript";
import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("../src/", import.meta.url));
const han = /\p{Script=Han}/u;
const uiAttrs = /^(title|label|placeholder|aria-label|aria-description|alt|description|cancelText|confirmText|hint|emptyText|tooltip)$/;
const uiProps = /^(title|label|placeholder|ariaLabel|textContent|cancelText|confirmText|tooltip|innerText)$/;

function parse(path) {
  return ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true);
}
function walk(node, visit) {
  visit(node);
  ts.forEachChild(node, child => walk(child, visit));
}
function params(value) {
  if (ts.isStringLiteralLike(value))
    return [...new Set([...value.text.matchAll(/\{(\w+)\}/g)].map(m => m[1]))].sort().join(",");
  if (ts.isArrowFunction(value)) {
    const pattern = value.parameters[0]?.name;
    if (pattern && ts.isObjectBindingPattern(pattern))
      return pattern.elements.map(e => (e.propertyName ?? e.name).getText()).sort().join(",");
  }
  return null;
}
function where(node) {
  const source = node.getSourceFile();
  return relative(root, source.fileName) + ":" + (source.getLineAndCharacterOfPosition(node.getStart()).line + 1);
}
function catalog(dir, lang, fail) {
  const entries = new Map();
  for (const file of readdirSync(join(dir, lang)).filter(f => f.endsWith(".ts"))) {
    const source = parse(join(dir, lang, file));
    walk(source, node => {
      if (!ts.isPropertyAssignment(node)) return;
      const key = node.name.text;
      const v = node.initializer;
      if (!key || params(v) === null) return fail(node, "Use a literal key and a string or destructured formatter");
      if (entries.has(key)) fail(node, `Duplicate ${key}, first declared at ${where(entries.get(key).node)}`);
      if (ts.isStringLiteralLike(v) && !v.text.trim()) fail(node, `Empty translation for ${key}`);
      if (lang === "en" && han.test(v.getText()) && key !== "settings.profile.langZh")
        fail(node, `Chinese copy in English translation for ${key}`);
      entries.set(key, { node, file, params: params(v) });
    });
  }
  return entries;
}
function visible(node) {
  if (ts.isJsxText(node)) return true;
  let child = node;
  for (let p = node.parent; p; child = p, p = p.parent) {
    if (ts.isJsxAttribute(p)) return uiAttrs.test(p.name.getText());
    if (ts.isJsxElement(p) || ts.isJsxFragment(p)) return true;
    if (ts.isPropertyAssignment(p)) {
      // The worker stores canonical recurrence labels. The UI derives its own
      // display text from kind/anchor via recurringLabel().
      if (p.name.text === "label") {
        const owner = ts.findAncestor(p, ts.isFunctionDeclaration)?.name?.text;
        if (owner === "buildCycleRecurring" || owner === "buildScheduleCycleBase") return false;
      }
      return uiProps.test(p.name.text);
    }
    if (ts.isCallExpression(p)) {
      const fn = p.expression.getText();
      if (/^(?:toast(?:\.\w+)?|(?:window\.)?(?:confirm|alert|prompt))$/.test(fn)) return true;
      return fn.endsWith(".setAttribute") && p.arguments[1] === child && uiAttrs.test(p.arguments[0]?.text);
    }
    if (ts.isBinaryExpression(p)) {
      if (p.operatorToken.kind === ts.SyntaxKind.EqualsToken)
        return ts.isPropertyAccessExpression(p.left) && uiProps.test(p.left.name.text);
      if (![ts.SyntaxKind.PlusToken, ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken].includes(p.operatorToken.kind)) return false;
    } else if (ts.isConditionalExpression(p)) {
      if (p.condition === child) return false;
    } else if (!ts.isJsxExpression(p) && !ts.isParenthesizedExpression(p)) return false;
  }
  return false;
}
export function checkI18n(src = root) {
  const errors = [];
  const fail = (node, msg) => errors.push(`${where(node)} ${msg}`);
  const dir = join(src, "i18n/locales");
  const zh = catalog(dir, "zh", fail);
  const en = catalog(dir, "en", fail);
  for (const [key, a] of zh) {
    const b = en.get(key);
    if (!b) fail(a.node, `Missing English translation for ${key}`);
    else if (a.file !== b.file || a.params !== b.params)
      fail(b.node, `${key} must match ${a.file} (${a.params}), got (${b.params})`);
  }
  for (const [key, b] of en) if (!zh.has(key)) fail(b.node, `Missing Chinese translation for ${key}`);
  const files = readdirSync(src, { recursive: true });
  // These vendored components are shared across many views. A vendor sync must
  // not silently reintroduce untranslated button and screen-reader labels.
  if (src === root) {
    const nativeDir = join(root, "../../desktop/src-tauri/gen/android/app/src/main/res");
    const resources = ["values", "values-en"].map(folder => {
      const xml = readFileSync(join(nativeDir, folder, "collector_ui.xml"), "utf8");
      const keys = new Map();
      for (const [, key, body] of xml.matchAll(/<string name="([^"]+)">([^<]*)<\/string>/g)) {
        if (keys.has(key) || !body.trim() || (folder === "values-en" && han.test(body)))
          errors.push(`Invalid Android translation ${folder}/${key}`);
        keys.set(key, (body.match(/%\d+\$[sd]/g) ?? []).sort().join(","));
      }
      return keys;
    });
    for (const key of new Set(resources.flatMap(m => [...m.keys()]))) {
      if (resources[0].get(key) !== resources[1].get(key)) errors.push(`Android key or parameter mismatch: ${key}`);
    }
    for (const name of ["confirm-dialog", "dialog", "sheet", "search-input", "md-chart"])
      files.push("../vendor/ui/components/" + name + ".tsx");
  }
  for (const f of files) {
    if (!/\.tsx?$/.test(f) || f.includes(join("i18n", "locales"))) continue;
    walk(parse(join(src, f)), node => {
      if (ts.isCallExpression(node)) {
        const fn = node.expression.getText();
        if (/^(?:t|tr|tCurrent|translate|tRef\.current)$/.test(fn)) {
          const idx = fn === "translate" ? 1 : 0;
          const key = node.arguments[idx];
          if (key && ts.isStringLiteralLike(key)) {
            const entry = zh.get(key.text);
            if (!entry) fail(node, `Unknown translation key ${key.text}`);
            else if (entry.params) {
              const args = node.arguments[idx + 1];
              if (!args || (ts.isObjectLiteralExpression(args) && !args.properties.some(ts.isSpreadAssignment))) {
                const missing = entry.params.split(",").filter(k => !args?.properties.some(p => p.name?.text === k));
                if (missing.length) fail(node, `${key.text} missing ${missing.join(",")}`);
              }
            }
          }
        }
        if (/\.toLocale(?:Date|Time)?String$/.test(fn) && (!node.arguments.length ||
          ts.isStringLiteralLike(node.arguments[0]) || node.arguments[0].getText() === "undefined"))
          fail(node, "Pass the active UI locale to the formatter");
      }
      const text = ts.isTemplateExpression(node)
        ? node.head.text + node.templateSpans.map(s => s.literal.text).join("")
        : ts.isJsxText(node) || ts.isStringLiteralLike(node) ? node.text : "";
      if (!text.trim() || !visible(node)) return;
      if (text === "Claude Code" || text === "unified-collector\ncchive\ninstantdb") return;
      if (han.test(text) || /[a-zA-Z]{2,}\s+[a-zA-Z]{2,}/.test(text) || /^(?:Close|Cancel|Save|Delete|Search|Copy|Done|Back|Retry|Confirm|Next|Loading)[.!…]*$/i.test(text.trim()))
        fail(node, `Localize UI copy: ${text.trim().slice(0, 70)}`);
    });
  }
  if (errors.length) throw new Error("i18n\n" + errors.join("\n"));
  return zh.size;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  console.log(`i18n · ${checkI18n()} bilingual keys checked`);
