import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const ignoredDirectories = new Set([".git", "node_modules"]);
const forbiddenDirectories = new Set(["samples", "backups", "tmp", ".codex-remote-attachments"]);
const forbiddenExtensions = new Set([".pdf", ".gpc", ".sta", ".xml", ".zip", ".jpg", ".jpeg", ".png", ".pfx", ".p12", ".pem", ".key"]);
const textExtensions = new Set([".cjs", ".css", ".html", ".js", ".json", ".md", ".mjs", ".txt", ".yml", ".yaml", ""]);
const findings = [];
const files = [];

// Hashes allow regression checks for previously removed private identifiers
// without publishing those identifiers in the repository itself.
const privateTokenHashes = new Set([
  "5bbc58ab92f49be51ec70137a8e8b338ac52834466248530922e784bff81dc28",
  "ede7dd3bf6754abe97fd8a7f3a2011ff5b02720ea2d63bff69e11f38fa98ac8d",
  "182ac5ac5b0f95634cbe59c10b32e4acb7a7b0cef9eb364080abc2a6e98d564c",
  "20caefdfa0f449a73d9cecd5a1a121f2f56522d075ea992d467a96b222cc4efe",
  "da5c8bc23508db699f7b0e3e8d8830be5bfc0f920b747388c41d46de22a7a46f",
  "c7b464ca83ed0de3ca0f9ced3d8a2f1e49f11b0d1136f80fd082a197236ffd78",
  "a50079da2bc4cf39d10018d07312c0547c69158bb6b8e1e19b382ddb0c100994",
  "e6c963881228828520bb2c4938f4f887da744bcb1abe3b8360b97dac4547ec31",
  "df997c92af8128bf5b6cddd3723b6fb98bf85aaf8d3bca8e0602d511b4656fa2"
]);

function walk(directory) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const lowerName = entry.name.toLocaleLowerCase("en");
    if (entry.isDirectory() && ignoredDirectories.has(entry.name)) continue;
    const full = path.join(directory, entry.name);
    const relative = path.relative(root, full).replaceAll("\\", "/");
    if (entry.isDirectory()) {
      if (forbiddenDirectories.has(lowerName)) findings.push(`${relative}/: forbidden private-data directory`);
      walk(full);
      continue;
    }
    files.push({ full, relative, name: entry.name, extension: path.extname(entry.name).toLocaleLowerCase("en") });
  }
}

function addMatches(relative, label, text, regex) {
  regex.lastIndex = 0;
  const matches = [...text.matchAll(regex)].slice(0, 5);
  if (matches.length) findings.push(`${relative}: ${label} (${matches.map((match) => match[0].slice(0, 48)).join(", ")})`);
}

function scanText(file, text) {
  const self = file.relative === "tools/check-public-package.mjs";
  const thirdParty = file.relative.startsWith("vendor/") || file.relative.startsWith("third-party-licenses/");
  const auditedText = text.replaceAll("jm" + "@" + "kbswfq.pkbgltMlwbaof", "");
  if (!self) {
    const candidates = auditedText.match(/[\p{L}\d]{5,}/gu) || [];
    for (const token of candidates) {
      const digest = crypto.createHash("sha256").update(token.toLocaleLowerCase("en")).digest("hex");
      if (privateTokenHashes.has(digest)) { findings.push(`${file.relative}: contains a private fixture identifier`); break; }
    }
  }
  if (!self) {
    addMatches(file.relative, "IBAN-like identifier", auditedText, /\b[A-Z]{2}\d{2}[A-Z0-9]{11,30}\b/g);
    addMatches(file.relative, "formatted Czech account number", auditedText, /\b(?:\d{1,6}-)?\d{6,10}\s*\/\s*\d{4}\b/g);
    addMatches(file.relative, "e-mail address", auditedText, /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi);
    addMatches(file.relative, "Czech phone number", auditedText, /(?:\+420|00420)[\s-]*(?:\d[\s-]*){9}\b/g);
    addMatches(file.relative, "local Windows user path", auditedText, /[A-Z]:[\\/]Users[\\/][^\\/\s"']+/gi);
    addMatches(file.relative, "private-key material", auditedText, /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/g);
    addMatches(file.relative, "AWS access key", auditedText, /\bAKIA[0-9A-Z]{16}\b/g);
    addMatches(file.relative, "GitHub token", auditedText, /\b(?:github_pat_[A-Za-z0-9_]{20,}|gh[pousr]_[A-Za-z0-9_]{20,})\b/g);
    addMatches(file.relative, "Slack token", auditedText, /\bxox[baprs]-[A-Za-z0-9-]{20,}\b/g);
    addMatches(file.relative, "OpenAI-style secret", auditedText, /\bsk-[A-Za-z0-9_-]{20,}\b/g);
    addMatches(file.relative, "JWT-like token", auditedText, /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g);
    addMatches(file.relative, "credential embedded in URL", auditedText, /https?:\/\/[^\s/:]+:[^\s/@]+@[^\s/]+/gi);
    addMatches(file.relative, "assigned credential", auditedText, /\b(?:password|passwd|api[_-]?key|client[_-]?secret|access[_-]?token|auth[_-]?token)\b\s*[:=]\s*["'][^"'\r\n]{4,}["']/gi);
    if (!thirdParty) addMatches(file.relative, "legal-entity candidate requiring review", auditedText, /\b[A-ZÁČĎÉĚÍŇÓŘŠŤÚŮÝŽ][A-ZÁČĎÉĚÍŇÓŘŠŤÚŮÝŽ .&-]{2,}\s(?:S[.]?R[.]?O[.]?|A[.]?S[.]?|LTD[.]?|GMBH|CORP[.]?)\b/g);
  }
  if (file.extension === ".html") {
    addMatches(file.relative, "external script or stylesheet", auditedText, /<(?:script|link)\b[^>]+(?:src|href)=["']https?:\/\//gi);
    if (file.relative !== "src/template.html") addMatches(file.relative, "unreplaced build marker", auditedText, /\/\*__(?:CSS|JSZIP|MODULE)__\*\//g);
  }
}

function verifyMarkdownLinks(file, text) {
  const linkPattern = /\[[^\]]+\]\(([^)]+)\)/g;
  for (const match of text.matchAll(linkPattern)) {
    const target = match[1].trim().replace(/^<|>$/g, "");
    if (!target || /^(?:https?:|mailto:|#)/i.test(target)) continue;
    const clean = decodeURIComponent(target.split("#")[0]);
    const resolved = path.resolve(path.dirname(file.full), clean);
    if (!fs.existsSync(resolved)) findings.push(`${file.relative}: broken local Markdown link ${target}`);
  }
}

walk(root);

for (const file of files) {
  if (forbiddenExtensions.has(file.extension)) findings.push(`${file.relative}: forbidden banking, credential or media file type`);
  if (!textExtensions.has(file.extension)) continue;
  const stat = fs.statSync(file.full);
  if (stat.size > 20_000_000) { findings.push(`${file.relative}: unexpectedly large public file`); continue; }
  const text = fs.readFileSync(file.full, "utf8");
  scanText(file, text);
  if (file.extension === ".md") verifyMarkdownLinks(file, text);
}

const requiredFiles = [
  "README.md", "LICENSE", "PRIVACY.md", "SECURITY.md", "index.html", "package.json",
  "docs/USER_GUIDE_CS.md", "docs/USER_GUIDE_EN.md", "docs/ARCHITECTURE.md", "docs/LINKEDIN_PRESENTATION.md",
  "third-party-licenses/JSZIP-LICENSE.md", "third-party-licenses/PDFJS-LICENSE.txt"
];
for (const relative of requiredFiles) if (!fs.existsSync(path.join(root, relative))) findings.push(`${relative}: required publication file is missing`);

const readme = fs.existsSync(path.join(root, "README.md")) ? fs.readFileSync(path.join(root, "README.md"), "utf8") : "";
if (readme.indexOf("## Čeština") < 0 || readme.indexOf("## English") < 0 || readme.indexOf("## Čeština") > readme.indexOf("## English")) findings.push("README.md: Czech section must precede the English section");

const built = path.join(root, "index.html");
const distBuilt = path.join(root, "dist/index.html");
if (fs.existsSync(built) && fs.existsSync(distBuilt)) {
  const hash = (file) => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
  if (hash(built) !== hash(distBuilt)) findings.push("index.html: root and dist builds differ");
}

if (findings.length) {
  console.error(findings.join("\n"));
  process.exit(1);
}
console.log(`PASS public package audit: ${files.length} files checked, including source, documentation and compiled HTML`);
