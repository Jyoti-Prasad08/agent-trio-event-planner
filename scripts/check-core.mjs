import fs from "node:fs";
import path from "node:path";

const CORE_DIR = path.resolve(process.cwd(), "src", "lib", "core");

const FORBIDDEN_IMPORTS = [
  {
    name: "react",
    pattern: /(?:from\s+["']|import\s*\(\s*["']|require\s*\(\s*["'])react(?:\/[^"']*)?["']/g,
  },
  {
    name: "next",
    pattern: /(?:from\s+["']|import\s*\(\s*["']|require\s*\(\s*["'])next(?:\/[^"']*)?["']/g,
  },
  {
    name: "node:*",
    pattern: /(?:from\s+["']|import\s*\(\s*["']|require\s*\(\s*["'])node:[^"']+["']/g,
  },
  {
    name: "@google/genai",
    pattern:
      /(?:from\s+["']|import\s*\(\s*["']|require\s*\(\s*["'])@google\/genai(?:\/[^"']*)?["']/g,
  },
];

const FORBIDDEN_REFERENCES = [
  { name: "fetch(", pattern: /\bfetch\s*\(/g },
  { name: "window", pattern: /\bwindow\b/g },
  { name: "document", pattern: /\bdocument\b/g },
  { name: "localStorage", pattern: /\blocalStorage\b/g },
  { name: "new Date()", pattern: /\bnew\s+Date\s*\(\s*\)/g },
  { name: "Date.now()", pattern: /\bDate\.now\s*\(/g },
];

function collectTsFiles(dir) {
  if (!fs.existsSync(dir)) {
    return [];
  }
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectTsFiles(fullPath));
    } else if (entry.isFile() && entry.name.endsWith(".ts")) {
      files.push(fullPath);
    }
  }
  return files;
}

/**
 * Strips single-line and multi-line comments while preserving line count
 * so reported line numbers remain accurate.
 */
function stripCommentsPreserveLines(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, (match) => match.replace(/[^\n]/g, " "))
    .replace(/\/\/[^\n]*/g, "");
}

function findLineNumber(source, index) {
  let line = 1;
  for (let i = 0; i < index; i += 1) {
    if (source.charCodeAt(i) === 10) {
      line += 1;
    }
  }
  return line;
}

function main() {
  const files = collectTsFiles(CORE_DIR);
  if (files.length === 0) {
    console.error(`check:core failed — no .ts files found under ${CORE_DIR}`);
    process.exit(1);
  }

  const violations = [];

  for (const filePath of files) {
    const raw = fs.readFileSync(filePath, "utf8");
    const cleaned = stripCommentsPreserveLines(raw);
    const relPath = path.relative(process.cwd(), filePath);

    for (const rule of [...FORBIDDEN_IMPORTS, ...FORBIDDEN_REFERENCES]) {
      rule.pattern.lastIndex = 0;
      let match = rule.pattern.exec(cleaned);
      while (match !== null) {
        const line = findLineNumber(cleaned, match.index);
        violations.push(`${relPath}:${line} — forbidden ${rule.name} usage`);
        match = rule.pattern.exec(cleaned);
      }
    }
  }

  if (violations.length > 0) {
    console.error("Pure Zero-IO Core check failed:");
    for (const v of violations) {
      console.error(`  - ${v}`);
    }
    process.exit(1);
  }

  console.log(`check:core passed (${files.length} file(s) scanned under src/lib/core/).`);
}

main();
