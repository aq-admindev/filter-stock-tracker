#!/usr/bin/env node
// Guarded Apps Script deploy.
//
//   npm run deploy:dev                       push the working-tree src/ to DEV
//   npm run deploy:prod                      push committed main (== origin/main) to PROD
//   npm run deploy:prod -- --ref <tag>       roll PROD back to an earlier released commit
//   add --dry-run to validate and show the plan without pushing
//
// The repo has no .clasp.json on purpose, so a bare `clasp push` fails. This script writes
// one for the chosen environment, pushes a validated staging copy, and removes it again.

import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline/promises";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const STAGING = path.join(ROOT, ".deploy");
const STAGED_SRC = path.join(STAGING, "src");
const CLASP_FILE = path.join(ROOT, ".clasp.json");
const PROD_BRANCH = "main";
const ALLOWED_EXT = new Set([".js", ".gs", ".html"]);

process.chdir(ROOT);

// Runs on every exit, including fail() and Ctrl+C, so no .clasp.json is ever left behind.
function cleanup() {
  fs.rmSync(CLASP_FILE, { force: true });
  fs.rmSync(STAGING, { recursive: true, force: true });
}
process.on("exit", cleanup);
process.on("SIGINT", () => process.exit(130));

function fail(message) {
  console.error("\n✖ " + message + "\n");
  process.exit(1);
}

function git(...args) {
  return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

function parseArgs(argv) {
  const opts = { env: null, ref: null, dryRun: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--env") opts.env = argv[++i];
    else if (a === "--ref") opts.ref = argv[++i];
    else if (a === "--dry-run") opts.dryRun = true;
    else fail("Unknown argument: " + a);
  }
  if (!["dev", "prod"].includes(opts.env)) fail("Use --env dev or --env prod.");
  if (opts.ref === undefined || opts.ref === "") fail("--ref needs a value.");
  return opts;
}

function mask(id) {
  return id.length > 12 ? id.slice(0, 6) + "…" + id.slice(-4) : "…";
}

function loadTarget(env) {
  const file = path.join(ROOT, "environments", env + ".clasp.json");
  if (!fs.existsSync(file)) fail("Missing " + path.relative(ROOT, file));
  const config = JSON.parse(fs.readFileSync(file, "utf8"));
  if (!config.scriptId) fail(path.relative(ROOT, file) + " has no scriptId.");
  return config;
}

function checkProdPreconditions(ref) {
  console.log("Fetching origin to compare with GitHub…");
  try { git("fetch", "origin", "--quiet", "--tags"); } catch (e) { fail("git fetch failed: " + e.message); }
  if (ref) {
    try { git("merge-base", "--is-ancestor", ref, "origin/" + PROD_BRANCH); }
    catch { fail("--ref " + ref + " is not part of origin/" + PROD_BRANCH + ". PROD only runs released code."); }
    return;
  }
  const branch = git("rev-parse", "--abbrev-ref", "HEAD");
  if (branch !== PROD_BRANCH) fail("PROD deploys run from '" + PROD_BRANCH + "'. You are on '" + branch + "'.");
  if (git("status", "--porcelain")) fail("Working tree is not clean. Commit or stash first.");
  if (git("rev-parse", "HEAD") !== git("rev-parse", "origin/" + PROD_BRANCH)) {
    fail("Local " + PROD_BRANCH + " differs from origin/" + PROD_BRANCH + ". Pull or push first, so PROD matches GitHub.");
  }
}

function stage(ref) {
  fs.rmSync(STAGING, { recursive: true, force: true });
  fs.mkdirSync(STAGING, { recursive: true });
  if (ref) {
    // Exactly the committed files at <ref>; untracked or modified local files are ignored.
    const paths = git("ls-tree", "-r", "--name-only", ref, "--", "src").split("\n").filter(Boolean);
    if (!paths.length) fail("No src/ files at " + ref + ".");
    for (const rel of paths) {
      const out = path.join(STAGING, rel);
      fs.mkdirSync(path.dirname(out), { recursive: true });
      fs.writeFileSync(out, execFileSync("git", ["show", ref + ":" + rel], { maxBuffer: 64 * 1024 * 1024 }));
    }
  } else {
    fs.cpSync(path.join(ROOT, "src"), STAGED_SRC, { recursive: true });
  }
  if (!fs.existsSync(path.join(STAGED_SRC, "appsscript.json"))) fail("Staged src/ has no appsscript.json.");
}

function listFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? listFiles(full) : [full];
  });
}

// Every pushed file shares one global scope in Apps Script, so check what clasp cannot:
// stray files, syntax errors, and the same top-level name declared in two files.
function validate() {
  const files = listFiles(STAGED_SRC);
  const problems = [];
  const declared = new Map();

  for (const file of files) {
    const rel = path.relative(STAGED_SRC, file).split(path.sep).join("/");
    const ext = path.extname(file).toLowerCase();
    if (rel === "appsscript.json") {
      try { JSON.parse(fs.readFileSync(file, "utf8")); } catch (e) { problems.push(rel + ": invalid JSON (" + e.message + ")"); }
      continue;
    }
    if (!ALLOWED_EXT.has(ext)) { problems.push(rel + ": not an Apps Script file (would be pushed)"); continue; }
    if (ext === ".html") continue;

    const check = spawnSync(process.execPath, ["--check", file], { encoding: "utf8" });
    if (check.status !== 0) problems.push(rel + ": syntax error\n" + check.stderr.trim());

    const source = fs.readFileSync(file, "utf8");
    const pattern = /^(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)|^(?:const|let|var|class)\s+([A-Za-z_$][\w$]*)/gm;
    for (const match of source.matchAll(pattern)) {
      const name = match[1] || match[2];
      if (declared.has(name)) problems.push("'" + name + "' is declared in both " + declared.get(name) + " and " + rel);
      else declared.set(name, rel);
    }
  }
  if (problems.length) fail("Validation failed:\n  - " + problems.join("\n  - "));
  return files.length;
}

async function confirmProd(summary) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const answer = await rl.question("\n⚠ This replaces the LIVE PRODUCTION Apps Script.\n" + summary + "\nType PROD to continue: ");
  rl.close();
  if (answer.trim() !== "PROD") fail("Not confirmed. Nothing was pushed.");
}

function push(target) {
  const config = Object.assign({}, target, { rootDir: ".deploy/src" });
  fs.writeFileSync(CLASP_FILE, JSON.stringify(config, null, 2) + "\n");
  const result = process.platform === "win32"
    ? spawnSync("clasp push", { stdio: "inherit", shell: true }) // clasp is a .cmd shim on Windows
    : spawnSync("clasp", ["push"], { stdio: "inherit" });
  if (result.status !== 0) fail("clasp push failed (exit " + result.status + "). See the output above.");
}

function tagProdRelease(commit) {
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 13);
  const tag = "prod-" + stamp;
  git("tag", "-a", tag, commit, "-m", "Deployed to PROD " + new Date().toISOString());
  return tag;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const target = loadTarget(opts.env);
  const isProd = opts.env === "prod";
  const ref = isProd ? (opts.ref || "HEAD") : opts.ref;

  if (isProd) checkProdPreconditions(opts.ref);
  else if (!ref && git("status", "--porcelain", "--", "src")) console.log("Note: deploying uncommitted changes in src/ to DEV.");

  stage(ref);
  const fileCount = validate();
  const commit = git("rev-parse", "--short", ref || "HEAD");
  const summary = [
    "  Environment : " + opts.env.toUpperCase(),
    "  Script      : " + mask(target.scriptId),
    "  Source      : " + (ref ? "git " + (opts.ref || PROD_BRANCH) + " @ " + commit : "working tree (HEAD " + commit + ")"),
    "  Files       : " + fileCount + " (validated)"
  ].join("\n");

  if (opts.dryRun) {
    console.log("\nDry run. Nothing pushed.\n" + summary + "\n");
    return;
  }
  if (isProd) await confirmProd(summary);
  else console.log("\n" + summary + "\n");

  push(target);
  console.log("\n✔ Pushed to " + opts.env.toUpperCase() + ".");
  if (isProd) {
    const tag = tagProdRelease(git("rev-parse", ref));
    console.log("✔ Tagged " + tag + ". Share it with: git push origin " + tag);
    console.log("Next: reload the PROD spreadsheet, run checkEnvironment() in the editor, watch Executions.");
  }
}

main().catch((error) => fail(error.stack || String(error)));
