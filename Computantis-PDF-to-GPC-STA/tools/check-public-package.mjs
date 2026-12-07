import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const ignoredDirectories = new Set([".git", "node_modules", "dist"]);
const forbiddenExtensions = new Set([".pdf", ".gpc", ".sta", ".xml", ".zip", ".jpg", ".jpeg", ".png"]);
const forbiddenTokens = [
  "PE" + "DES",
  "243" + "478041",
  "274" + "168564",
  "8843" + "320287",
  "9741" + "336004",
  "2753" + "451163",
  "3649" + "161347",
  "C:" + "\\" + "Users" + "\\",
  "Documents" + "\\" + "Scan"
];
const findings = [];

function walk(directory) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (entry.isDirectory() && ignoredDirectories.has(entry.name)) continue;
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) { walk(full); continue; }
    const relative = path.relative(root, full).replaceAll("\\", "/");
    if (forbiddenExtensions.has(path.extname(entry.name).toLowerCase())) findings.push(`${relative}: forbidden banking/media file type`);
    if (entry.name === "check-public-package.mjs" || fs.statSync(full).size > 5_000_000) continue;
    const text = fs.readFileSync(full, "utf8");
    for (const token of forbiddenTokens) if (text.toLocaleLowerCase().includes(token.toLocaleLowerCase())) findings.push(`${relative}: contains a private fixture identifier`);
  }
}

walk(root);
if (findings.length) {
  console.error(findings.join("\n"));
  process.exit(1);
}
console.log("PASS public package: no customer fixtures or forbidden banking files detected");
