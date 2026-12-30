import { execFile } from "node:child_process";
import { access, readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const DEVELOPER_HTML_FILES = [
  "docs/developer/index.html",
  "docs/developer/getting-started.html",
  "docs/developer/run-build.html",
  "docs/developer/architecture.html",
  "docs/developer/modules.html",
  "docs/developer/extensions.html",
  "docs/developer/impact-areas.html",
];

const DEVELOPER_NAV_LINKS = [
  "./index.html",
  "./getting-started.html",
  "./run-build.html",
  "./architecture.html",
  "./modules.html",
  "./extensions.html",
  "./impact-areas.html",
];

const CORE_SKILL_FILES = [
  "skills/de-koi-architecture-guard/SKILL.md",
  "skills/de-koi-mode-separation/SKILL.md",
  "skills/de-koi-bugfix-discipline/SKILL.md",
  "skills/de-koi-getting-started/SKILL.md",
  "skills/de-koi-agent-workflow/SKILL.md",
];

const STATIC_REQUIRED_FILES = [
  "AGENTS.md",
  "README.md",
  "package.json",
  "src/shared/README.md",
  "src/shared/api/README.md",
  ...DEVELOPER_HTML_FILES,
  "docs/developer/docs.css",
  "docs/developer/shared.js",
  "docs/database-schema.md",
  "docs/legacy-database-schema.md",
  ...CORE_SKILL_FILES,
];

const RUN_BUILD_REQUIRED_COMMANDS = ["pnpm install", "pnpm tauri dev", "pnpm tauri build", "pnpm docs:dev"];

const FORBIDDEN_STALE_SNIPPETS = [
  "This repository is an active refactor branch.",
  "Use the `refactor` branch copy of this documentation",
  "Pre-Alpha Platform Builds</strong> from GitHub Actions on the\n          <code>refactor</code> branch",
  "Engine --> API",
  "Final-shape Tauri command wrappers live here once real commands exist.",
];

const EXPECTED_DOCS_DEV_SCRIPT = "node scripts/run-vite.mjs docs/developer --host 127.0.0.1 --port 4174";
const MIN_MERMAID_DIAGRAMS = 6;
const MIN_SKILL_DESCRIPTION_LENGTH = 40;

async function fileExists(filePath) {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function collectSkillFiles(dirPath, collected = []) {
  if (!(await fileExists(dirPath))) return collected;
  const entries = await readdir(dirPath, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      await collectSkillFiles(fullPath, collected);
    } else if (entry.isFile()) {
      const relPath = path.relative(repoRoot, fullPath).replaceAll("\\", "/");
      if (
        relPath.endsWith("/SKILL.md") ||
        relPath.endsWith("/agents/openai.yaml") ||
        (relPath.includes("/references/") && relPath.endsWith(".md"))
      ) {
        collected.push(relPath);
      }
    }
  }
  return collected;
}

function unquoteYamlScalar(raw) {
  const trimmed = raw.trim();
  if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function parseSkillFrontmatter(source) {
  const normalized = source.replace(/\r\n/g, "\n");
  const match = normalized.match(/^---\n([\s\S]*?)\n---(?:\n|$)/);
  if (!match) return null;

  const frontmatter = match[1];
  const nameMatch = frontmatter.match(/^name:\s*(.+)$/m);
  const descMatch = frontmatter.match(/^description:\s*(.+)$/m);

  return {
    name: nameMatch ? unquoteYamlScalar(nameMatch[1]) : "",
    description: descMatch ? unquoteYamlScalar(descMatch[1]) : "",
  };
}

function isExternalOrIgnoredLink(target) {
  return (
    target.startsWith("#") ||
    target.startsWith("http://") ||
    target.startsWith("https://") ||
    target.startsWith("mailto:") ||
    target.startsWith("data:") ||
    target.startsWith("javascript:")
  );
}

async function runSchemaCheck(scriptRelPath, args, failures) {
  try {
    await execFileAsync(process.execPath, [path.join(repoRoot, scriptRelPath), ...args], {
      cwd: repoRoot,
      windowsHide: true,
    });
  } catch (error) {
    const stderr = typeof error?.stderr === "string" ? error.stderr.trim() : "";
    const stdout = typeof error?.stdout === "string" ? error.stdout.trim() : "";
    const detail = stderr || stdout || (error instanceof Error ? error.message : String(error));
    failures.push(`${scriptRelPath} ${args.join(" ")} failed: ${detail}`);
  }
}

async function main() {
  const failures = [];
  const discoveredSkillFiles = await collectSkillFiles(path.join(repoRoot, "skills"));
  const requiredFiles = [...new Set([...STATIC_REQUIRED_FILES, ...discoveredSkillFiles.sort()])];

  for (const relPath of requiredFiles) {
    const fullPath = path.join(repoRoot, relPath);
    if (!(await fileExists(fullPath))) {
      failures.push(`Missing required documentation or guidance file: ${relPath}`);
    }
  }

  await runSchemaCheck("scripts/generate-storage-schema.mjs", ["--check"], failures);
  await runSchemaCheck("scripts/generate-legacy-storage-schema.mjs", ["--check", "--skip-missing"], failures);

  let mermaidDiagramCount = 0;

  for (const relPath of DEVELOPER_HTML_FILES) {
    const fullPath = path.join(repoRoot, relPath);
    if (!(await fileExists(fullPath))) continue;

    const html = await readFile(fullPath, "utf8");

    for (const navLink of DEVELOPER_NAV_LINKS) {
      if (!html.includes(`href="${navLink}"`)) {
        failures.push(`${relPath} is missing sibling navigation link href="${navLink}".`);
      }
    }

    const htmlDir = path.dirname(fullPath);
    for (const match of html.matchAll(/(?:href|src)="([^"]+)"/g)) {
      const target = match[1].trim();
      if (!target || isExternalOrIgnoredLink(target)) continue;

      const cleanTarget = target.split(/[?#]/, 1)[0];
      if (!cleanTarget) continue;

      const resolvedTarget = path.resolve(htmlDir, cleanTarget);
      if (!(await fileExists(resolvedTarget))) {
        failures.push(`${relPath} references missing local asset/link: ${target}`);
      }
    }

    const mermaidMatches = html.match(/class="mermaid"/g);
    mermaidDiagramCount += mermaidMatches ? mermaidMatches.length : 0;
  }

  if (mermaidDiagramCount < MIN_MERMAID_DIAGRAMS) {
    failures.push(
      `Expected at least ${MIN_MERMAID_DIAGRAMS} Mermaid diagrams across docs/developer/*.html, found ${mermaidDiagramCount}.`,
    );
  }

  const runBuildPath = path.join(repoRoot, "docs/developer/run-build.html");
  if (await fileExists(runBuildPath)) {
    const runBuildHtml = await readFile(runBuildPath, "utf8");
    for (const command of RUN_BUILD_REQUIRED_COMMANDS) {
      if (!runBuildHtml.includes(command)) {
        failures.push(`docs/developer/run-build.html must document command: ${command}`);
      }
    }
  }

  const agentsPath = path.join(repoRoot, "AGENTS.md");
  if (await fileExists(agentsPath)) {
    const agentsContent = await readFile(agentsPath, "utf8");
    if (!agentsContent.includes("pnpm check:docs")) {
      failures.push("AGENTS.md must reference `pnpm check:docs`.");
    }
  }

  for (const relPath of CORE_SKILL_FILES) {
    const fullPath = path.join(repoRoot, relPath);
    if (!(await fileExists(fullPath))) continue;

    const skillContent = await readFile(fullPath, "utf8");
    const frontmatter = parseSkillFrontmatter(skillContent);
    if (!frontmatter) {
      failures.push(`${relPath} is missing YAML frontmatter.`);
      continue;
    }
    if (!frontmatter.name) {
      failures.push(`${relPath} frontmatter must declare a non-empty name.`);
    }
    if (frontmatter.description.length < MIN_SKILL_DESCRIPTION_LENGTH) {
      failures.push(
        `${relPath} frontmatter description must be at least ${MIN_SKILL_DESCRIPTION_LENGTH} characters (got ${frontmatter.description.length}).`,
      );
    }
  }

  for (const relPath of requiredFiles) {
    if (!relPath.endsWith(".md") && !relPath.endsWith(".html")) continue;
    const fullPath = path.join(repoRoot, relPath);
    if (!(await fileExists(fullPath))) continue;

    const normalizedContent = (await readFile(fullPath, "utf8")).replace(/\r\n/g, "\n");
    for (const snippet of FORBIDDEN_STALE_SNIPPETS) {
      if (normalizedContent.includes(snippet)) {
        failures.push(`${relPath} contains stale guidance snippet: ${JSON.stringify(snippet)}`);
      }
    }
  }

  const sharedApiReadmePath = path.join(repoRoot, "src/shared/api/README.md");
  if (await fileExists(sharedApiReadmePath)) {
    const sharedApiReadme = await readFile(sharedApiReadmePath, "utf8");
    if (!sharedApiReadme.includes("Engine code must not import this folder")) {
      failures.push('src/shared/api/README.md must state "Engine code must not import this folder".');
    }
  }

  const packageJsonPath = path.join(repoRoot, "package.json");
  if (await fileExists(packageJsonPath)) {
    const pkg = JSON.parse(await readFile(packageJsonPath, "utf8"));
    const scripts = pkg.scripts ?? {};
    if (scripts["docs:dev"] !== EXPECTED_DOCS_DEV_SCRIPT) {
      failures.push(
        `package.json scripts["docs:dev"] must equal ${JSON.stringify(EXPECTED_DOCS_DEV_SCRIPT)}, got ${JSON.stringify(scripts["docs:dev"])}.`,
      );
    }
    if (Object.hasOwn(scripts, "docs")) {
      failures.push('package.json must not define a "docs" script (use "docs:dev" instead).');
    }
  }

  if (failures.length > 0) {
    console.error("Documentation check failed:");
    for (const failure of failures) {
      console.error(`- ${failure}`);
    }
    process.exit(1);
  }

  console.log(`Checked ${requiredFiles.length} docs and repo guidance files.`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
