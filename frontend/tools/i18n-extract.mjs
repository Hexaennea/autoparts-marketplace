// Finds every piece of English text the buyer / seller interface can show, so the Hindi and Tamil
// word lists (src/i18n/hi.ts, ta.ts) can be kept complete.
//
//   node tools/i18n-extract.mjs            rewrites src/i18n/templates.ts and reports missing words
//   node tools/i18n-extract.mjs --json f   also writes the full list to file f
//
// Kinds of key it produces:
//   plain text              "Add to cart"
//   sentence with slots     "New customer? {0}"        {0} = a link / icon / number inside the sentence
//   sentence with values    "Hello, {s0}"              {s0} = text the code puts in (a name, a count)
// Sentences with values are matched at run time by a pattern; those patterns are what
// src/i18n/templates.ts holds. That file is generated: do not edit it by hand.
import { createRequire } from "node:module";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
const frontend = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const jsonAt = process.argv.indexOf("--json");
const outFile = jsonAt > 0 ? process.argv[jsonAt + 1] : null;
const require = createRequire(path.join(frontend, "package.json"));
const ts = require("typescript");

const cfgPath = path.join(frontend, "tsconfig.json");
const cfg = ts.parseJsonConfigFileContent(ts.readConfigFile(cfgPath, ts.sys.readFile).config, ts.sys, frontend);
const program = ts.createProgram(cfg.fileNames, cfg.options);
const checker = program.getTypeChecker();

const SKIP = /\/pages\/admin\/|\/i18n\/|\.test\.ts$|\/sw\/|\/types\/|firebase-config|\/lib\/(barcode|razorpay|google-auth|realtime|query|router|theme)\.tsx?$/;
const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", rarr: "→", larr: "←", mdash: "—", ndash: "–", hellip: "…", copy: "©", times: "×", middot: "·", rsquo: "’", lsquo: "‘", ldquo: "“", rdquo: "”", bull: "•" };
const decode = (s) => s.replace(/&(#x?[0-9a-fA-F]+|\w+);/g, (m, e) => e[0] === "#" ? String.fromCodePoint(e[1] === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : (ENT[e] ?? m));
// The same whitespace rule React's JSX uses: lines are trimmed and joined with one space.
function jsxText(raw) {
  const lines = raw.split(/\r\n|\n|\r/);
  const out = [];
  lines.forEach((line, i) => {
    let s = line.replace(/\t/g, " ");
    if (i !== 0) s = s.replace(/^ +/, "");
    if (i !== lines.length - 1) s = s.replace(/ +$/, "");
    if (s) out.push(s);
  });
  return decode(out.join(" "));
}
const hasWord = (s) => /[A-Za-z]{2,}/.test(s);
// Strings in the code that are not shown to anyone (identifiers, test values, proper names).
const IGNORE = new Set(["portal", "list", "menu", "signin-pop", "en-IN", "PushManager", "Notification", "polite", "true", "end", "middle", "round", "none", "dialog", "App",
  "Demo@12345", "Admin@12345", "Delhivery", "Blue Dart", "Ekart", "Xpressbees", "Shadowfax", "India Post", "Partzit", "hero-title", "cats", "popular", "story", "brands", "sell",
  "label-h", "fit-h", "about-h", "others-h", "related-h", "reviews", "(max-width: 768px)", "SKU-BD-0001-1.jpg", "SKU-BD-0001", "SKU-BD-0001-2.jpg", "12 Lalbagh Road", "Bengaluru",
  "hi-IN", "ta-IN", "mx-car", "mx-part", "mx-order", "Change the language to English?", "The page will reload in English.", "Yes, change to English", "Back button handler:", "translateX(100%)", "translateX(0px)", "no reply from Firebase in 20 s", "GSTIN", "PAN", "IFSC", "PN", "MRP", "TCS", "GST",
  "o2Sensor", "finder-h", "all-sheets", "tip-h", "where-h", "false", "DOT 4", "DC-DC", "PARTZIT"]);
const IGNORE_RE = /^(registration failed|app \{|native \{|permission \{|plugin error|pushmanager|notification \{|secure \{|token \{|last error|BCRAsws|translateX\(|small strong |Demo Auto Spares |\{s0\}: no reply from the app)/;
const found = new Map();
const add = (key, kind, where, holes) => {
  key = key.trim();
  if (!key || !hasWord(key.replace(/\{s?\d+\}/g, " "))) return;
  if (IGNORE.has(key) || IGNORE_RE.test(key)) return;
  if (HOLE_OVERRIDES[key]) holes = HOLE_OVERRIDES[key];
  if (!found.has(key)) found.set(key, { key, kind, where, ...(holes && holes.length ? { holes } : {}) });
};
// What a value put into a sentence can look like, as a pattern: a number, one of a few fixed words, or any text.
const holePattern = (node) => {
  const t = checker.getTypeAtLocation(node);
  const parts = t.isUnion() ? t.types : [t];
  if (parts.every((p) => p.flags & ts.TypeFlags.NumberLike)) return "(-?[\\d,.]+)";
  if (parts.every((p) => p.flags & ts.TypeFlags.StringLiteral)) return "(" + parts.map((p) => p.value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).sort((x, y) => y.length - x.length).join("|") + ")";
  return "([^{}]*?)";   // any text, but never across a slot
};
// Values the type checker can only see as "some text" but which are really a number, an amount or
// an order number. Narrowing them keeps a pattern from catching an unrelated sentence.
const NUM = "([\\d,.]+)", MONEY = "(₹[\\d,.]+)", ORDER_NO = "(\\S*\\d\\S*)";
const HOLE_OVERRIDES = {
  "{s0} part{s1}": [NUM, "(s|)"],
  "{s0} each": [MONEY],
  "Show {s0} parts": [NUM],
  "Order {s0}": [ORDER_NO],
  "Order {s0} placed.": [ORDER_NO],
  "Payment received for {s0}.": [ORDER_NO],
  "Delivery {s0}": ["(₹[\\d,.]+|Free)"],
  "· {s0} refunded": [MONEY],
  "· You save {s0}": [MONEY],
  "Pay {s0} securely": [MONEY],
};
const isStringy = (node) => {
  const t = checker.getTypeAtLocation(node);
  const parts = t.isUnion() ? t.types : [t];
  return parts.some((p) => p.flags & (ts.TypeFlags.StringLike | ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.TypeParameter));
};
const ATTR_SKIP = new Set(["translate", "className", "to", "href", "src", "id", "type", "name", "role", "key", "htmlFor", "autoComplete", "inputMode", "variant", "size", "kind", "value", "defaultValue", "method", "target", "rel", "style", "viewBox", "d", "fill", "stroke", "width", "height", "accept", "pattern", "form", "layout", "loading", "decoding", "preload", "poster", "lang", "dir", "xmlns", "points", "transform", "data-label", "enterKeyHint", "autoCapitalize", "icon", "tone", "align", "as", "mode", "status", "tab", "slug", "path", "field", "format", "sort", "order", "action", "area", "art"]);
const CODEY = /^[a-z0-9_.:\/#?=&%@\-\[\]{}()$,;+*!<>|^~'"`\\ ]+$/;   // all lower-case / symbols: ids, class names, urls
const looksLikeText = (s) => hasWord(s) && !(CODEY.test(s) && !/ [a-z]+ /.test(s)) && !/^(https?:|\/|\.\/|\.\.\/|#|--|data:|[a-z]+\/[a-z])/.test(s) && !/^[A-Z0-9_]+$/.test(s) && !/^[a-z]+[A-Z][A-Za-z]*$/.test(s);

function visitChildren(el, sf) {
  const kids = el.children ?? [];
  let sig = "", slot = 0, hasText = false, nonText = 0;
  const holes = [];
  for (const k of kids) {
    if (ts.isJsxText(k)) {
      if (k.containsOnlyTriviaWhiteSpaces) continue;
      const t = jsxText(sf.text.slice(k.pos, k.end));
      if (!t) continue;
      sig += t; if (hasWord(t)) hasText = true;
    } else if (ts.isJsxExpression(k)) {
      if (!k.expression) continue;
      const e = k.expression;
      if (ts.isStringLiteralLike(e)) { sig += e.text; if (hasWord(e.text)) hasText = true; }
      else if (isStringy(e)) { sig += `{s${holes.length}}`; holes.push(holePattern(e)); nonText++; }
      else { sig += `{${slot++}}`; nonText++; }
    } else { sig += `{${slot++}}`; nonText++; }
  }
  if (!hasText) return;
  const where = `${path.relative(frontend, sf.fileName)}:${sf.getLineAndCharacterOfPosition(el.getStart(sf)).line + 1}`;
  add(sig, nonText === 0 ? "text" : holes.length ? "pattern" : "template", where, holes);
}

for (const sf of program.getSourceFiles()) {
  if (sf.isDeclarationFile || !sf.fileName.includes("/src/") || SKIP.test(sf.fileName)) continue;
  const where = (n) => `${path.relative(frontend, sf.fileName)}:${sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1}`;
  const walk = (node) => {
    if (ts.isJsxElement(node) || ts.isJsxFragment(node)) visitChildren(node, sf);
    else if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) return;
    else if (ts.isJsxAttribute(node)) {
      const name = node.name.getText(sf);
      if (ATTR_SKIP.has(name) || name.startsWith("on") || name.startsWith("data-")) {
        // still walk expressions (they can hold JSX), but not plain strings
        if (node.initializer && ts.isJsxExpression(node.initializer)) walk(node.initializer);
        return;
      }
      if (node.initializer && ts.isStringLiteral(node.initializer)) { add(decode(node.initializer.text), "literal", where(node)); return; }
    } else if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      const p = node.parent;
      if (ts.isJsxExpression(p) && (ts.isJsxElement(p.parent) || ts.isJsxFragment(p.parent))) return; // handled as a child
      if (ts.isPropertyAssignment(p) && p.name === node) return;
      if (ts.isElementAccessExpression(p) || ts.isLiteralTypeNode(p) || ts.isCaseClause(p)) return;
      if (ts.isBinaryExpression(p) && [ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken].includes(p.operatorToken.kind)) return;
      if (ts.isCallExpression(p) && /^(invalidate|useQuery|navigate|api\.\w+|[a-z.]*(get|post|put|patch|del|upload|startsWith|endsWith|includes|getItem|setItem|removeItem|querySelector|querySelectorAll|closest|addEventListener|removeEventListener|createElement|setAttribute|getAttribute|add|remove|has|get|set|split|join|replace|match|test|animate|getPropertyValue|setProperty))$/.test(p.expression.getText(sf))) return;
      if (looksLikeText(node.text)) add(node.text, "literal", where(node));
      return;
    } else if (ts.isTemplateExpression(node)) {
      const holes = node.templateSpans.map((sp) => holePattern(sp.expression));
      let i = 0;
      const pat = node.head.text + node.templateSpans.map((sp) => `{s${i++}}` + sp.literal.text).join("");
      // Text with a value in it — but not a class list, a URL or a style, which are built the same way.
      const fixedText = pat.replace(/\{s\d+\}/g, " ");
      const codeLike = /[\/=_<>;]|--|\w\.\w|^\s*[a-z]+(-[a-z]+)+\s/.test(fixedText) || /px|rem|deg|\bbtn\b|\btab\b|\bis-/.test(fixedText);
      let up = node.parent;
      while (up && (ts.isConditionalExpression(up) || ts.isParenthesizedExpression(up) || ts.isBinaryExpression(up))) up = up.parent;
      const forClass = up && ((ts.isJsxExpression(up) && ts.isJsxAttribute(up.parent) && /^(className|style|to|href|src|key|id)$/.test(up.parent.name.getText(sf))) ||
        (ts.isVariableDeclaration(up) && /^(cls|className|klass|url|href|path|key|id)$/i.test(up.name.getText(sf))));
      if (!codeLike && !forClass && /[A-Za-z]{3,}/.test(fixedText) && / /.test(pat.trim())) add(pat, "pattern", where(node), holes);
    }
    ts.forEachChild(node, walk);
  };
  walk(sf);
}
const list = [...found.values()].sort((a, b) => a.where.localeCompare(b.where, "en", { numeric: true }));
if (outFile) writeFileSync(outFile, JSON.stringify(list, null, 1));

// ---- patterns for sentences that carry values -------------------------------------------------
const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const extra = (await import(pathToFileURL(path.join(frontend, "tools/i18n-server-strings.mjs")).href)).SERVER_TEMPLATES;
const templates = [];
for (const item of list) {
  if (item.kind !== "pattern") continue;
  const source = "^" + item.key.split(/(\{s\d+\})/).map((part) => { const m = /^\{s(\d+)\}$/.exec(part); return m ? item.holes[Number(m[1])] : esc(part); }).join("") + "$";
  templates.push([source, item.key]);
}
for (const [source, key] of extra) templates.push([source, key]);
// Most specific first: the pattern with the most fixed text wins.
const fixed = ([, key]) => key.replace(/\{s?\d+\}/g, "").length;
templates.sort((a, b) => fixed(b) - fixed(a) || a[1].localeCompare(b[1]));
const body = `// Generated by tools/i18n-extract.mjs — do not edit by hand.
// Sentences that carry a value (a name, a count): [pattern that recognises the English sentence, key in hi.ts / ta.ts].
export const TEMPLATES: [string, string][] = [
${templates.map(([s, k]) => `  [${JSON.stringify(s)}, ${JSON.stringify(k)}],`).join("\n")}
];
`;
writeFileSync(path.join(frontend, "src/i18n/templates.ts"), body);

// ---- report ----------------------------------------------------------------------------------
const serverKeys = (await import(pathToFileURL(path.join(frontend, "tools/i18n-server-strings.mjs")).href)).SERVER_STRINGS;
const wanted = [...new Set([...list.map((x) => x.key), ...serverKeys, ...extra.map(([, k]) => k)])];
for (const lang of ["hi", "ta"]) {
  const text = readFileSync(path.join(frontend, `src/i18n/${lang}.ts`), "utf8");
  const have = new Set([...text.matchAll(/^\s*("(?:[^"\\]|\\.)*"):/gm)].map((m) => JSON.parse(m[1])));
  const missing = wanted.filter((k) => !have.has(k));
  console.log(`${lang}: ${wanted.length - missing.length} of ${wanted.length} translated${missing.length ? `, ${missing.length} missing` : ""}`);
  if (process.argv.includes("--missing")) missing.forEach((k) => console.log("  " + JSON.stringify(k)));
}
console.log(`${list.length} keys from the code, ${templates.length} patterns written to src/i18n/templates.ts`);
