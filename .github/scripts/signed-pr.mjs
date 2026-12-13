#!/usr/bin/env node
// Opens (or supersedes) a pull request whose commit is created through the
// GitHub GraphQL createCommitOnBranch mutation, so GitHub signs it and it shows
// as Verified. Default branches require signed commits (BB-445); a plain
// git commit + push from CI is unsigned and blocks the merge.
//
// Runs under node >= 18 or bun. Uses only the token passed in SIGNED_PR_TOKEN.
// The token is never printed.
//
// Each run commits to a fresh branch "<BRANCH>-run<run_id>-<attempt>" (no force
// pushes, which some repos' rulesets forbid), then closes older open PRs from
// "<BRANCH>" or "<BRANCH>-run*" into the same base as superseded.
//
// Env:
//   SIGNED_PR_TOKEN   token with contents:write + pull-requests:write (required)
//   BASE              base branch (required)
//   BRANCH            branch name prefix (required)
//   ADD_PATHS         newline-separated repo-relative files or directories (required)
//   COMMIT_MESSAGE    commit message; first line is the headline (required)
//   PR_TITLE          defaults to the commit headline
//   PR_BODY           pull request body
//   LABELS            optional newline/comma-separated labels
// Outputs (GITHUB_OUTPUT): pull-request-number, pull-request-url, commit-sha
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, readFileSync } from "node:fs";

const need = (k) => {
  const v = process.env[k];
  if (!v) throw new Error(k + " is required");
  return v;
};
const token = need("SIGNED_PR_TOKEN");
const repo = need("GITHUB_REPOSITORY");
const base = need("BASE");
const prefix = need("BRANCH");
const message = need("COMMIT_MESSAGE").trim();
const [headline, ...rest] = message.split("\n");
const title = process.env.PR_TITLE || headline;
const body = process.env.PR_BODY || "";
const labels = (process.env.LABELS || "").split(/[\n,]/).map((s) => s.trim()).filter(Boolean);

const git = (...args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 1 << 30 });
const root = git("rev-parse", "--show-toplevel").trim();
process.chdir(root);

const output = (k, v) => {
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, k + "=" + v + "\n");
};

async function api(method, path, payload, allow404 = false) {
  const res = await fetch("https://api.github.com" + path, {
    method,
    headers: {
      authorization: "Bearer " + token,
      accept: "application/vnd.github+json",
      "x-github-api-version": "2022-11-28",
      "content-type": "application/json",
      "user-agent": "bitbadges-signed-pr",
    },
    body: payload === undefined ? undefined : JSON.stringify(payload),
  });
  const text = await res.text();
  if (allow404 && res.status === 404) return null;
  if (!res.ok) throw new Error(method + " " + path + " -> " + res.status + ": " + text.slice(0, 500));
  return text ? JSON.parse(text) : null;
}

const paths = need("ADD_PATHS")
  .split("\n")
  .map((s) => s.trim().replace(/\/\*\*$/, "").replace(/\/$/, ""))
  .filter(Boolean)
  .filter((p) => existsSync(p) || git("ls-files", "--", p).trim() !== "");
if (paths.length === 0) {
  console.log("None of ADD_PATHS exist; nothing to commit.");
  process.exit(0);
}

const parent = git("rev-parse", "HEAD").trim();
git("add", "-A", "--", ...paths);
const raw = git("diff", "--cached", "--name-status", "--no-renames", "-z", parent, "--", ...paths);
const parts = raw.split("\0").filter(Boolean);
const additions = [];
const deletions = [];
for (let i = 0; i < parts.length; i += 2) {
  const status = parts[i];
  const file = parts[i + 1];
  if (status === "D") deletions.push({ path: file });
  else additions.push({ path: file, contents: readFileSync(file).toString("base64") });
}
if (additions.length + deletions.length === 0) {
  console.log("No changes under ADD_PATHS; nothing to commit.");
  process.exit(0);
}
console.log("Changes: " + additions.length + " added/modified, " + deletions.length + " deleted.");

const runId = process.env.GITHUB_RUN_ID || String(Date.now());
const attempt = process.env.GITHUB_RUN_ATTEMPT || "1";
const branch = prefix + "-run" + runId + "-" + attempt;

await api("POST", "/repos/" + repo + "/git/refs", { ref: "refs/heads/" + branch, sha: parent });

const mutation = "mutation($input: CreateCommitOnBranchInput!) { createCommitOnBranch(input: $input) { commit { oid url } } }";
const gql = await api("POST", "/graphql", {
  query: mutation,
  variables: {
    input: {
      branch: { repositoryNameWithOwner: repo, branchName: branch },
      message: { headline, body: rest.join("\n").trim() || undefined },
      expectedHeadOid: parent,
      fileChanges: { additions, deletions },
    },
  },
});
if (gql.errors) throw new Error("createCommitOnBranch failed: " + JSON.stringify(gql.errors).slice(0, 500));
const sha = gql.data.createCommitOnBranch.commit.oid;
output("commit-sha", sha);

const commit = await api("GET", "/repos/" + repo + "/commits/" + sha);
const verification = commit.commit.verification;
console.log("Commit " + sha + " verification: " + JSON.stringify({ verified: verification.verified, reason: verification.reason }));
if (!verification.verified) throw new Error("Commit " + sha + " is not Verified; refusing to open a PR that cannot merge.");

const pr = await api("POST", "/repos/" + repo + "/pulls", { title, head: branch, base, body });
console.log("Opened PR #" + pr.number + ": " + pr.html_url);
output("pull-request-number", pr.number);
output("pull-request-url", pr.html_url);
if (labels.length) {
  try {
    await api("POST", "/repos/" + repo + "/issues/" + pr.number + "/labels", { labels });
  } catch (e) {
    console.log("::warning::Could not add labels: " + e.message);
  }
}

const open = await api("GET", "/repos/" + repo + "/pulls?state=open&per_page=100&base=" + encodeURIComponent(base));
for (const old of open) {
  const head = old.head.ref;
  const sameRepo = old.head.repo && old.head.repo.full_name === repo;
  if (old.number === pr.number || !sameRepo) continue;
  if (head !== prefix && !head.startsWith(prefix + "-run")) continue;
  await api("POST", "/repos/" + repo + "/issues/" + old.number + "/comments", {
    body: "Superseded by #" + pr.number + " (regenerated with a GitHub-signed commit).",
  });
  await api("PATCH", "/repos/" + repo + "/pulls/" + old.number, { state: "closed" });
  console.log("Closed superseded PR #" + old.number);
  try {
    await api("DELETE", "/repos/" + repo + "/git/refs/heads/" + head);
  } catch (e) {
    console.log("::warning::Could not delete branch " + head + ": " + e.message);
  }
}
