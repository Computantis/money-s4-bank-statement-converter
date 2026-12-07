import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const read = (relative) => fs.readFileSync(path.join(root, relative), "utf8");
const stripModuleExport = (source) => source.replace(/\n?export\{[^]*?\};?\s*$/m, "\n").replace(/\/\/# sourceMappingURL=.*$/gm, "");

const template = read("src/template.html");
const css = `${read("src/hidden.css")}\n${read("src/styles.css")}\n${read("src/datepicker.css")}\n${read("src/workspace.css")}\n${read("src/sta.css")}`;
const jszip = read("vendor/jszip.min.js").replace(/<\/script/gi, "<\\/script");
const worker = stripModuleExport(read("vendor/pdf.worker.min.mjs"));
const pdf = stripModuleExport(read("vendor/pdf.min.mjs"));
const appParts = ["src/core.js", "src/gpc.js", "src/sta.js", "src/parser-csas.js", "src/parser-kb.js", "src/parser-rb.js", "src/parser-csob.js", "src/workspace.js", "src/storage.js", "src/app.js"].map(read);
const moduleCode = [`{${worker}}`, `{${pdf}}`, ...appParts].join("\n").replace(/<\/script/gi, "<\\/script");

const output = template
  // Function replacements are essential: minified dependencies contain `$&`,
  // `$\`` and `$'`, which String.replace would otherwise expand as tokens.
  .replace("/*__CSS__*/", () => css)
  .replace("/*__JSZIP__*/", () => jszip)
  .replace("/*__MODULE__*/", () => moduleCode);

fs.mkdirSync(path.join(root, "dist"), { recursive: true });
fs.writeFileSync(path.join(root, "dist/index.html"), output);
fs.writeFileSync(path.join(root, "index.html"), output);
console.log(`Built dist/index.html (${Buffer.byteLength(output).toLocaleString("en-US")} bytes)`);
