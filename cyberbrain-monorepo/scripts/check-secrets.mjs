// Check segreti senza dipendenze: fallisce (exit 1) se trova pattern di credenziali
// nei file tracciati. Non stampa mai il valore trovato, solo file e numero riga.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

const ROOT = new URL("..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const SKIP_DIRS = new Set(["node_modules", ".git", ".wrangler", "dist", "coverage"]);
const SKIP_FILES = new Set([".env.example", "check-secrets.mjs", "pnpm-lock.yaml"]);

const PATTERNS = [
  { name: "Cloudflare API token-like", re: /\b[A-Za-z0-9_-]{40}\b(?=.*cloudflare)/i },
  { name: "chiave privata PEM", re: /-----BEGIN (RSA |EC |OPENSSH |)PRIVATE KEY-----/ },
  { name: "assegnazione segreto non vuota", re: /\b(API_KEY|SECRET|TOKEN|PASSWORD|ACCOUNT_ID)\s*[:=]\s*["']?[A-Za-z0-9_\-\/+]{16,}/i },
  { name: "file .env reale", re: null },
];

function* walk(dir) {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) yield* walk(full);
    else yield full;
  }
}

const findings = [];
for (const file of walk(ROOT)) {
  const rel = relative(ROOT, file).split(sep).join("/");
  const base = rel.split("/").pop();
  if (base.startsWith(".env") && base !== ".env.example") {
    findings.push(`${rel}: file .env reale presente nel repository`);
    continue;
  }
  if (SKIP_FILES.has(base)) continue;
  if (statSync(file).size > 1_000_000) continue;
  const lines = readFileSync(file, "utf8").split(/\r?\n/);
  lines.forEach((line, i) => {
    for (const p of PATTERNS) {
      if (p.re && p.re.test(line)) findings.push(`${rel}:${i + 1}: ${p.name}`);
    }
  });
}

if (findings.length) {
  console.error(`check-secrets: ${findings.length} possibili segreti trovati (valori non stampati):`);
  for (const f of findings) console.error(" - " + f);
  process.exit(1);
}
console.log("check-secrets: 0 risultati");
