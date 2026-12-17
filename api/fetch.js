// Fetches a public GitHub repo and returns the code bundle the docs are written from.
import { readBody, send, rateLimited, HOUR } from "./_lib.js";
import { pickFiles, buildBundle, estimateTokens, selectRelevantChat, MAX_FILE_BYTES, IGNORED_DIRS } from "../cli/core.js";

function parseRepo(input) {
  const s = String(input || "").trim();
  const m = s.match(/github\.com[/:]([^/\s]+)\/([^/\s#?]+)/i) || s.match(/^([\w.-]+)\/([\w.-]+)$/);
  return m ? { owner: m[1], repo: m[2].replace(/\.git$/, "") } : null;
}

async function gh(path) {
  const headers = { Accept: "application/vnd.github+json", "User-Agent": "unpacked" };
  if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  const res = await fetch(`https://api.github.com${path}`, { headers });
  if (res.status === 404) throw new Error("Repo not found. Check the link, and make sure the repo is public.");
  if (res.status === 403 || res.status === 429) throw new Error("GitHub's rate limit was hit. Try again in a few minutes.");
  if (!res.ok) throw new Error(`GitHub returned ${res.status}.`);
  return res.json();
}

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) { const idx = i++; try { out[idx] = await fn(items[idx]); } catch { out[idx] = null; } }
  }));
  return out;
}

export default async function handler(req, res) {
  if (req.method !== "POST") return send(res, 405, { error: "Use POST." });
  if (rateLimited(req, "fetch", { limit: 20, windowMs: HOUR })) return send(res, 429, { error: "Too many requests. Try again in an hour." });
  try {
    const body = await readBody(req, 4_400_000);
    const parsed = parseRepo(body.repo);
    if (!parsed) return send(res, 400, { error: "Paste a GitHub repo link, like github.com/you/your-app." });
    const { owner, repo } = parsed;
    const info = await gh(`/repos/${owner}/${repo}`);
    const branch = info.default_branch;
    const tree = (await gh(`/repos/${owner}/${repo}/git/trees/${encodeURIComponent(branch)}?recursive=1`)).tree || [];
    const blobs = tree.filter((t) => t.type === "blob");
    const chosen = pickFiles(blobs.map((t) => ({ path: t.path, size: t.size })).filter((t) => t.size <= MAX_FILE_BYTES)).slice(0, 150);
    if (!chosen.length) return send(res, 422, { error: "No code files found in this repo." });

    const files = await mapLimit(chosen, 10, async (t) => {
      const url = `https://raw.githubusercontent.com/${owner}/${repo}/${encodeURIComponent(branch)}/${t.path.split("/").map(encodeURIComponent).join("/")}`;
      const r = await fetch(url);
      return r.ok ? { path: t.path, text: await r.text() } : null;
    });
    let gitLog = "";
    try {
      const commits = await gh(`/repos/${owner}/${repo}/commits?per_page=60`);
      gitLog = commits.map((c) => `${(c.commit.author?.date || "").slice(0, 10)} ${c.commit.message.split("\n")[0]}`).join("\n");
    } catch {}
    const bundle = buildBundle(files, blobs.map((t) => t.path).filter((p) => !IGNORED_DIRS.test(p)), gitLog);
    const chat = typeof body.chat === "string" && body.chat.trim()
      ? selectRelevantChat(body.chat, { projectName: repo, bundle: bundle.text, filePaths: bundle.included })
      : "";
    return send(res, 200, {
      owner, repo, branch,
      projectName: repo,
      bundle: bundle.text,
      included: bundle.included.length,
      skipped: bundle.skipped.length,
      tokens: estimateTokens(bundle.text),
      chat,
      hasDecisionLog: bundle.included.some((f) => /DECISIONS\.md$/i.test(f)),
    });
  } catch (err) {
    return send(res, 500, { error: err.message || "Something went wrong." });
  }
}
