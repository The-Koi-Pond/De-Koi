import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  bumpVersionFiles,
  compareSemver,
  nextVersion,
  renderReleaseNotes,
  renderReleasePr,
  shouldOpenReleasePr,
  updateAppVersionConstant,
  updateCargoLockVersion,
  updateCargoTomlVersion,
  updateJsonVersion,
} from "./release-pr.mjs";

const sampleChanges = [
  {
    sha: "1111111111111111",
    pr: 1885,
    title: "fix: patch transitive dependency",
    date: "2026-12-23T10:00:00Z",
    userFacing: true,
    security: false,
    promptModes: [],
  },
  {
    sha: "2222222222222222",
    pr: 1887,
    title: "feat(campaign): add crowded-room spotlight budget",
    date: "2026-12-24T12:00:00Z",
    userFacing: true,
    security: false,
    promptModes: ["Conversation"],
  },
  {
    sha: "3333333333333333",
    pr: 1888,
    title: "docs: update readme",
    date: "2026-12-24T13:00:00Z",
    userFacing: false,
    security: false,
    promptModes: [],
  },
];

test("nextVersion bumps minor when a user-facing feat commit is waiting", () => {
  assert.equal(nextVersion("1.14.1", sampleChanges), "1.15.0");
});

test("nextVersion bumps patch when only non-feat user-facing changes are waiting", () => {
  assert.equal(nextVersion("1.14.1", [sampleChanges[0], sampleChanges[2]]), "1.14.2");
});

test("nextVersion honors explicit bump overrides", () => {
  assert.equal(nextVersion("1.14.1", sampleChanges, "patch"), "1.14.2");
  assert.equal(nextVersion("1.14.1", [sampleChanges[0]], "minor"), "1.15.0");
  assert.equal(nextVersion("1.14.1", [sampleChanges[0]], "major"), "2.0.0");
});

test("shouldOpenReleasePr skips when no user-facing changes or version is already ahead", () => {
  assert.equal(
    shouldOpenReleasePr({ currentVersion: "1.14.1", latestTag: "v1.14.1", changes: [sampleChanges[2]] }).open,
    false,
  );
  assert.equal(
    shouldOpenReleasePr({ currentVersion: "1.15.0", latestTag: "v1.14.1", changes: sampleChanges }).open,
    false,
  );
  assert.equal(
    shouldOpenReleasePr({ currentVersion: "1.14.1", latestTag: "v1.14.1", changes: sampleChanges }).open,
    true,
  );
});

test("compareSemver orders plain versions numerically", () => {
  assert.ok(compareSemver("1.14.10", "1.14.2") > 0);
  assert.equal(compareSemver("v1.14.1", "1.14.1"), 0);
});

test("version file updaters replace only the root package version", () => {
  const pkg = '{\n  "name": "de-koi",\n  "version": "1.14.1",\n  "dependencies": { "x": "1.14.1" }\n}\n';
  assert.equal(
    updateJsonVersion(pkg, "1.15.0"),
    '{\n  "name": "de-koi",\n  "version": "1.15.0",\n  "dependencies": { "x": "1.14.1" }\n}\n',
  );

  const cargo = '[package]\nname = "de-koi"\nversion = "1.14.1"\n\n[dependencies]\nfoo = { version = "1.14.1" }\n';
  assert.equal(
    updateCargoTomlVersion(cargo, "1.15.0"),
    '[package]\nname = "de-koi"\nversion = "1.15.0"\n\n[dependencies]\nfoo = { version = "1.14.1" }\n',
  );

  const lock =
    '[[package]]\nname = "other"\nversion = "1.14.1"\n\n[[package]]\nname = "de-koi"\nversion = "1.14.1"\ndependencies = []\n';
  assert.equal(
    updateCargoLockVersion(lock, "1.15.0"),
    '[[package]]\nname = "other"\nversion = "1.14.1"\n\n[[package]]\nname = "de-koi"\nversion = "1.15.0"\ndependencies = []\n',
  );
  assert.equal(
    updateAppVersionConstant('export const APP_VERSION = "1.14.1";\n', "1.15.0"),
    'export const APP_VERSION = "1.15.0";\n',
  );
});

test("bumpVersionFiles updates all five release version files on disk", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "de-koi-release-pr-"));
  try {
    fs.mkdirSync(path.join(dir, "src-tauri"), { recursive: true });
    fs.mkdirSync(path.join(dir, "src", "engine", "contracts", "constants"), { recursive: true });
    fs.writeFileSync(path.join(dir, "package.json"), '{\n  "name": "de-koi",\n  "version": "1.14.1"\n}\n');
    fs.writeFileSync(
      path.join(dir, "src-tauri", "tauri.conf.json"),
      '{\n  "productName": "De-Koi",\n  "version": "1.14.1"\n}\n',
    );
    fs.writeFileSync(path.join(dir, "src-tauri", "Cargo.toml"), '[package]\nname = "de-koi"\nversion = "1.14.1"\n');
    fs.writeFileSync(path.join(dir, "src-tauri", "Cargo.lock"), '[[package]]\nname = "de-koi"\nversion = "1.14.1"\n');
    fs.writeFileSync(
      path.join(dir, "src", "engine", "contracts", "constants", "defaults.ts"),
      'export const APP_VERSION = "1.14.1";\n',
    );

    const touched = bumpVersionFiles(dir, "1.15.0");
    assert.deepEqual(touched, [
      "package.json",
      "src-tauri/tauri.conf.json",
      "src-tauri/Cargo.toml",
      "src-tauri/Cargo.lock",
      "src/engine/contracts/constants/defaults.ts",
    ]);
    assert.match(fs.readFileSync(path.join(dir, "package.json"), "utf8"), /"version": "1\.15\.0"/);
    assert.match(fs.readFileSync(path.join(dir, "src-tauri", "tauri.conf.json"), "utf8"), /"version": "1\.15\.0"/);
    assert.match(fs.readFileSync(path.join(dir, "src-tauri", "Cargo.toml"), "utf8"), /version = "1\.15\.0"/);
    assert.match(fs.readFileSync(path.join(dir, "src-tauri", "Cargo.lock"), "utf8"), /version = "1\.15\.0"/);
    assert.match(
      fs.readFileSync(path.join(dir, "src", "engine", "contracts", "constants", "defaults.ts"), "utf8"),
      /export const APP_VERSION = "1\.15\.0"/,
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("renderReleasePr includes What's new, prompt checks, and Feature Discoverability N/A", () => {
  const pr = renderReleasePr({
    repository: "The-Koi-Pond/De-Koi",
    release: { tag: "v1.14.1", url: "https://github.com/The-Koi-Pond/De-Koi/releases/tag/v1.14.1" },
    version: "1.15.0",
    changes: sampleChanges,
  });

  assert.equal(pr.title, "Bump De-Koi to 1.15.0");
  assert.match(pr.body, /## What's new/);
  assert.match(pr.body, /feat\(campaign\): add crowded-room spotlight budget \(#1887\)/);
  assert.match(pr.body, /\*\*Conversation:\*\* #1887/);
  assert.match(pr.body, /### Feature Discoverability[\s\S]*- \[x\] N\/A[\s\S]*Reason:/);
  assert.match(renderReleaseNotes(sampleChanges), /fix: patch transitive dependency \(#1885\)/);
});
