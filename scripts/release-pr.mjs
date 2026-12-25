// Maintains one rolling "Bump De-Koi to X.Y.Z" pull request whenever user-facing
// changes have merged to main since the latest published release.
//
//   node scripts/release-pr.mjs                syncs branch release/next and its PR
//   node scripts/release-pr.mjs --dry-run      prints the decision and PR body, writes nothing
//   node scripts/release-pr.mjs --notes-only   prints bulleted "What's new" notes since the latest release
//   node scripts/release-pr.mjs --bump minor   forces patch, minor, or major instead of auto-detecting
//
// Merging the rolling PR to main triggers .github/workflows/release.yml automatically,
// which builds signed installers + latest.json and creates the draft GitHub release.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { summarizeChanges } from "./release-reminder.mjs";

export const RELEASE_BRANCH = "release/next";
const MARKER = "release-pr";
const SEMVER_RE = /^(\d+)\.(\d+)\.(\d+)$/;

export function parseSemver(version) {
  const clean = String(version ?? "")
    .trim()
    .replace(/^v/, "");
  const match = clean.match(SEMVER_RE);
  if (!match) throw new Error(`expected plain x.y.z version, got "${version}"`);
  return { major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3]) };
}

export function compareSemver(a, b) {
  const left = parseSemver(a);
  const right = parseSemver(b);
  if (left.major !== right.major) return left.major - right.major;
  if (left.minor !== right.minor) return left.minor - right.minor;
  return left.patch - right.patch;
}

export function nextVersion(currentVersion, changes, bumpOverride = "auto") {
  const { major, minor, patch } = parseSemver(currentVersion);
  const mode = String(bumpOverride || "auto").toLowerCase();
  if (mode === "major") return `${major + 1}.0.0`;
  if (mode === "minor") return `${major}.${minor + 1}.0`;
  if (mode === "patch") return `${major}.${minor}.${patch + 1}`;
  if (mode !== "auto") throw new Error(`unsupported bump mode "${bumpOverride}" (expected auto, patch, minor, major)`);

  const waiting = changes.filter((change) => change.userFacing);
  const hasFeature = waiting.some((change) => /^feat(?:\([^)]*\))?!?:/i.test(change.title.trim()));
  return hasFeature ? `${major}.${minor + 1}.0` : `${major}.${minor}.${patch + 1}`;
}

export function shouldOpenReleasePr({ currentVersion, latestTag, changes }) {
  const waiting = changes.filter((change) => change.userFacing);
  if (waiting.length === 0) {
    return { open: false, reason: "no user-facing changes waiting" };
  }
  const latestVersion = String(latestTag ?? "").replace(/^v/, "");
  if (SEMVER_RE.test(latestVersion) && compareSemver(currentVersion, latestVersion) > 0) {
    return {
      open: false,
      reason: `main is already bumped to ${currentVersion} ahead of ${latestTag}`,
    };
  }
  return { open: true, reason: `${waiting.length} user-facing change(s) waiting since ${latestTag}` };
}

export function updateJsonVersion(text, version) {
  let replaced = false;
  const next = text.replace(/("version"\s*:\s*")(\d+\.\d+\.\d+)(")/, (_match, prefix, _old, suffix) => {
    replaced = true;
    return `${prefix}${version}${suffix}`;
  });
  if (!replaced) throw new Error("could not find top-level JSON version field");
  return next;
}

export function updateCargoTomlVersion(text, version) {
  let replaced = false;
  const next = text.replace(
    /(\[package\][\s\S]*?\r?\nversion\s*=\s*")(\d+\.\d+\.\d+)(")/,
    (_match, prefix, _old, suffix) => {
      replaced = true;
      return `${prefix}${version}${suffix}`;
    },
  );
  if (!replaced) throw new Error("could not find [package] version in Cargo.toml");
  return next;
}

export function updateCargoLockVersion(text, version) {
  let replaced = false;
  const next = text.replace(
    /(\[\[package\]\]\r?\nname = "de-koi"\r?\nversion = ")(\d+\.\d+\.\d+)(")/,
    (_match, prefix, _old, suffix) => {
      replaced = true;
      return `${prefix}${version}${suffix}`;
    },
  );
  if (!replaced) throw new Error('could not find [[package]] name = "de-koi" version in Cargo.lock');
  return next;
}

export function bumpVersionFiles(rootDir, version) {
  parseSemver(version);
  const targets = [
    { rel: "package.json", update: updateJsonVersion },
    { rel: "src-tauri/tauri.conf.json", update: updateJsonVersion },
    { rel: "src-tauri/Cargo.toml", update: updateCargoTomlVersion },
    { rel: "src-tauri/Cargo.lock", update: updateCargoLockVersion },
  ];
  const touched = [];
  for (const target of targets) {
    const abs = path.join(rootDir, target.rel);
    const before = fs.readFileSync(abs, "utf8");
    const after = target.update(before, version);
    if (after !== before) {
      fs.writeFileSync(abs, after, "utf8");
      touched.push(target.rel);
    }
  }
  return touched;
}

function ref(change) {
  return change.pr ? `#${change.pr}` : change.sha.slice(0, 10);
}

function changeLine(change) {
  return `- ${change.title} (${ref(change)})`;
}

export function renderReleaseNotes(changes) {
  const waiting = changes.filter((change) => change.userFacing);
  if (waiting.length === 0) return "";
  return ["## What's new", "", ...[...waiting].reverse().map(changeLine)].join("\n");
}

export function renderReleasePr({ repository, release, version, changes }) {
  const waiting = changes.filter((change) => change.userFacing);
  const other = changes.filter((change) => !change.userFacing);
  const quality = new Map();
  for (const change of changes) {
    for (const mode of change.promptModes ?? []) {
      quality.set(mode, [...(quality.get(mode) ?? []), ref(change)]);
    }
  }

  const docs = `https://github.com/${repository}/blob/main/docs`;
  const state = JSON.stringify({ since: release.tag, version });
  const body = [
    `<!-- ${MARKER} ${state} -->`,
    `Prepares **De-Koi ${version}** with ${waiting.length} user-facing change${waiting.length === 1 ? "" : "s"} since [${release.tag}](${release.url}).`,
    "",
    "Merging this PR to `main` automatically triggers the **Release** workflow to build signed desktop installers, the Android APK, and `latest.json`, then creates a **draft** GitHub release ready to publish.",
    "",
    renderReleaseNotes(changes),
    "",
    ...(quality.size > 0
      ? [
          "## Prompt quality check",
          "",
          `These modes' prompt snapshots changed since ${release.tag} ([release checklist](${docs}/release-readiness-checklist.md)):`,
          ...[...quality].map(([mode, refs]) => `- **${mode}:** ${refs.join(", ")}`),
          "",
        ]
      : []),
    ...(other.length > 0
      ? [
          `<details><summary>Not in the app (${other.length}): docs, tests, CI and tooling</summary>`,
          "",
          ...[...other].reverse().map(changeLine),
          "",
          "</details>",
          "",
        ]
      : []),
    "### Feature Discoverability",
    "",
    "- [x] N/A",
    `Reason: Release version bump PR only updates version metadata in package.json, src-tauri/tauri.conf.json, src-tauri/Cargo.toml, and src-tauri/Cargo.lock.`,
  ].join("\n");

  return {
    title: `Bump De-Koi to ${version}`,
    body,
  };
}

function github({ token, apiUrl, repository }) {
  return async function request(method, route, body) {
    const response = await fetch(`${apiUrl}/repos/${repository}${route}`, {
      method,
      headers: {
        accept: "application/vnd.github+json",
        authorization: `Bearer ${token}`,
        "x-github-api-version": "2022-11-28",
        ...(body ? { "content-type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (response.status === 404 && method === "GET") return null;
    if (!response.ok) {
      throw new Error(`${method} ${route} failed: ${response.status} ${await response.text()}`);
    }
    return response.status === 204 ? null : response.json();
  };
}

async function loadCommits(request, tag, branch) {
  const commits = [];
  for (let page = 1; ; page += 1) {
    const compare = await request("GET", `/compare/${tag}...${branch}?per_page=100&page=${page}`);
    if (!compare) throw new Error(`could not compare ${tag} with ${branch}`);
    commits.push(...compare.commits);
    if (compare.commits.length < 100 || commits.length >= compare.total_commits) break;
  }

  const detailed = [];
  for (const commit of commits) {
    if (commit.parents.length > 1) continue;
    const full = await request("GET", `/commits/${commit.sha}`);
    const files = full.files ?? [];
    detailed.push({
      sha: commit.sha,
      subject: commit.commit.message.split("\n")[0],
      date: commit.commit.committer.date,
      files: files.map((file) => file.filename),
      editedFiles: files.filter((file) => file.status !== "added").map((file) => file.filename),
    });
  }
  return detailed;
}

function git(cwd, args) {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

function parseArgs(argv) {
  const bumpIdx = argv.indexOf("--bump");
  return {
    dryRun: argv.includes("--dry-run"),
    notesOnly: argv.includes("--notes-only"),
    bump: bumpIdx >= 0 ? argv[bumpIdx + 1] || "auto" : process.env.RELEASE_BUMP || "auto",
    baseRef: process.env.RELEASE_BASE_REF || "main",
  };
}

async function main(argv) {
  const options = parseArgs(argv);
  const repository = process.env.GITHUB_REPOSITORY;
  const token = process.env.GITHUB_TOKEN;
  if (!repository || !token) throw new Error("GITHUB_REPOSITORY and GITHUB_TOKEN are required");

  const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const request = github({ token, apiUrl: process.env.GITHUB_API_URL || "https://api.github.com", repository });

  const latest = await request("GET", "/releases/latest");
  if (!latest) throw new Error("no published release found; publish the first release by hand");
  const release = { tag: latest.tag_name, url: latest.html_url };

  const changes = summarizeChanges(await loadCommits(request, release.tag, options.baseRef));

  if (options.notesOnly) {
    const notes = renderReleaseNotes(changes);
    if (notes) process.stdout.write(`${notes}\n`);
    return;
  }

  const currentVersion = JSON.parse(fs.readFileSync(path.join(rootDir, "package.json"), "utf8")).version;
  const gate = shouldOpenReleasePr({ currentVersion, latestTag: release.tag, changes });

  const owner = repository.split("/")[0];
  const openPrs = (await request("GET", `/pulls?state=open&head=${owner}:${RELEASE_BRANCH}&base=main`)) ?? [];
  const existingPr = openPrs[0] ?? null;

  if (!gate.open) {
    console.log(`release-pr: skipping (${gate.reason})`);
    if (existingPr && !options.dryRun) {
      await request("PATCH", `/pulls/${existingPr.number}`, { state: "closed" });
      console.log(`release-pr: closed stale PR #${existingPr.number}`);
    }
    return;
  }

  const version = nextVersion(currentVersion, changes, options.bump);
  const pr = renderReleasePr({ repository, release, version, changes });
  console.log(`release-pr: ${gate.reason}; target version ${version}`);

  if (options.dryRun) {
    console.log(existingPr ? `would update PR #${existingPr.number}` : `would open new PR on ${RELEASE_BRANCH}`);
    console.log(`\n${pr.title}\n\n${pr.body}`);
    return;
  }

  git(rootDir, ["checkout", "-B", RELEASE_BRANCH]);
  const touched = bumpVersionFiles(rootDir, version);
  if (touched.length === 0) {
    console.log("release-pr: version files already match target version");
    return;
  }

  git(rootDir, ["config", "user.name", "github-actions[bot]"]);
  git(rootDir, ["config", "user.email", "41898282+github-actions[bot]@users.noreply.github.com"]);
  git(rootDir, ["add", ...touched]);
  git(rootDir, ["commit", "-m", `Bump De-Koi to ${version}`]);
  git(rootDir, ["push", "--force", "origin", `HEAD:refs/heads/${RELEASE_BRANCH}`]);

  if (existingPr) {
    if (existingPr.title !== pr.title || existingPr.body !== pr.body) {
      await request("PATCH", `/pulls/${existingPr.number}`, { title: pr.title, body: pr.body });
    }
    console.log(`release-pr: updated PR #${existingPr.number} (${pr.title})`);
  } else {
    const created = await request("POST", "/pulls", {
      title: pr.title,
      body: pr.body,
      head: RELEASE_BRANCH,
      base: "main",
    });
    console.log(`release-pr: opened PR #${created.number} (${pr.title})`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    await main(process.argv.slice(2));
  } catch (error) {
    console.error(`release-pr: ${error.message}`);
    process.exit(1);
  }
}
