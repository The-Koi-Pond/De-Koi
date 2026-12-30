import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const RUST_STRUCTURE_RULES = [
  {
    file: "src-tauri/src/commands/storage/imports.rs",
    maxLines: 80,
    forbiddenPatterns: [
      {
        label: "import parsing/normalization helper function",
        pattern: /\bfn\s+(normalize|parse|restore|import_marinara|import_st_preset)/,
      },
      {
        label: "direct serde_json deserialization",
        pattern: /\bserde_json::from_/,
      },
      {
        label: "direct filesystem access (std::fs)",
        pattern: /\bstd::fs::/,
      },
    ],
  },
  {
    file: "src-tauri/src/commands/storage/imports/service.rs",
    maxLines: 550,
    forbiddenPatterns: [],
  },
  {
    file: "src-tauri/src/commands/storage/imports/marinara.rs",
    maxLines: 750,
    forbiddenPatterns: [],
  },
  {
    file: "src-tauri/src/commands/storage/imports/normalization.rs",
    maxLines: 450,
    forbiddenPatterns: [],
  },
];

function countLogicalLines(source) {
  const trimmed = source.replace(/\r?\n$/, "");
  if (trimmed.length === 0) return 0;
  return trimmed.split(/\r?\n/).length;
}

const failures = [];

for (const rule of RUST_STRUCTURE_RULES) {
  const fullPath = path.resolve(repoRoot, rule.file);
  if (!existsSync(fullPath)) {
    failures.push(`${rule.file} is missing.`);
    continue;
  }

  const source = readFileSync(fullPath, "utf8");
  const lineCount = countLogicalLines(source);
  if (lineCount > rule.maxLines) {
    failures.push(`${rule.file} has ${lineCount} lines (max ${rule.maxLines}).`);
  }

  for (const forbidden of rule.forbiddenPatterns) {
    if (forbidden.pattern.test(source)) {
      failures.push(`${rule.file} contains forbidden ${forbidden.label} matching ${forbidden.pattern}.`);
    }
  }
}

if (failures.length > 0) {
  console.error("Rust structure check failed:");
  for (const failure of failures) {
    console.error(`- ${failure}`);
  }
  process.exit(1);
}

console.log("Rust structure check passed.");
