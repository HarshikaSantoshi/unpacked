// The Unpacked engine, shared by the website's API and the `npx unpacked-cli` command.
// Picks the files that matter, bundles them with line numbers, and asks Claude
// to write the Guide (top-down) and the Backtrace (reverse engineering), then
// answers questions and runs quizzes against the same code.

export const DOC_MODEL = "claude-sonnet-5-5";   // writes the Guide and Backtrace
export const CHAT_MODEL = "claude-haiku-5-5";   // answers questions and runs quizzes

export const MAX_FILE_BYTES = 60_000;
export const MAX_BUNDLE_CHARS = 320_000;        // about 80,000 tokens
export const MAX_CHAT_CHARS = 120_000;          // pasted build chat, about 30,000 tokens

export const IGNORED_DIRS = /(^|\/)(node_modules|dist|build|out|\.next|\.nuxt|\.svelte-kit|coverage|vendor|\.git|\.vercel|\.netlify|__pycache__|venv|\.venv|docs\/unpacked)(\/|$)/;
const SKIP_FILES = /(\.(min\.js|map|lock|png|jpe?g|gif|webp|ico|svg|mp4|mp3|wav|woff2?|ttf|otf|pdf|zip|gz|db|sqlite)$)|package-lock\.json$|yarn\.lock$|pnpm-lock\.yaml$|\.d\.ts$|(^|\/)\.env$/i;
const CODE_EXT = /\.(md|js|jsx|ts|tsx|mjs|cjs|vue|svelte|astro|html|css|py|swift|kt|go|rb|php|rs|java|sql|sh|toml|ya?ml|json)$/i;
const KEY_FILES = /(^|\/)(DECISIONS\.md|README\.md|package\.json|manifest\.json|requirements\.txt|pyproject\.toml|\.env\.example|vercel\.json|netlify\.toml|wrangler\.toml|next\.config\.\w+|vite\.config\.\w+|tsconfig\.json|Dockerfile)$/i;
const TEST_FILES = /(^|\/)(test|tests|__tests__|e2e|cypress)(\/|$)|\.(test|spec)\.\w+$/i;

// ---------- Choosing files ----------
// tree: [{ path, size }] -> the files worth reading, most important first.
export function pickFiles(tree) {
  const usable = tree.filter((t) =>
    t.size <= MAX_FILE_BYTES && !IGNORED_DIRS.test(t.path) && !SKIP_FILES.test(t.path) &&
    (CODE_EXT.test(t.path) || KEY_FILES.test(t.path)) &&
    (!/\.md$/i.test(t.path) || KEY_FILES.test(t.path) || !t.path.includes("/"))
  );
  const rank = (t) => {
    if (/(^|\/)DECISIONS\.md$/i.test(t.path) || /^README\.md$/i.test(t.path)) return 0;
    if (KEY_FILES.test(t.path)) return 1;
    if (TEST_FILES.test(t.path)) return 4;
    if (/\.(json|ya?ml|toml|css)$/i.test(t.path)) return 3;
    return 2;
  };
  return usable.sort((a, b) =>
    rank(a) - rank(b) || a.path.split("/").length - b.path.split("/").length || a.path.localeCompare(b.path)
  );
}

// files: [{ path, text }] -> one text block with a file tree and numbered lines.
export function buildBundle(files, allPaths = [], gitLog = "") {
  const parts = [];
  const included = [];
  let used = 0;
  for (const f of files) {
    if (!f || !f.text) continue;
    const numbered = f.text.split("\n").map((l, i) => `${String(i + 1).padStart(4)}| ${l}`).join("\n");
    const block = `\n===== FILE: ${f.path} =====\n${numbered}\n`;
    if (used + block.length > MAX_BUNDLE_CHARS) continue;
    parts.push(block);
    included.push(f.path);
    used += block.length;
  }
  const tree = (allPaths.length ? allPaths : included).slice(0, 400).join("\n");
  const skipped = files.filter((f) => f && !included.includes(f.path)).map((f) => f.path);
  const header =
    `PROJECT FILE TREE (${allPaths.length || included.length} files):\n${tree}\n\n` +
    `FILES INCLUDED BELOW: ${included.length}` +
    (skipped.length ? `\nFILES LEFT OUT FOR SPACE: ${skipped.slice(0, 60).join(", ")}` : "") + "\n" +
    (gitLog ? `\nGIT HISTORY (newest first; commit messages are a record of what changed and when):\n${gitLog.slice(0, 8000)}\n` : "");
  return { text: header + parts.join(""), included, skipped, chars: used };
}

export const estimateTokens = (s) => Math.ceil(String(s || "").length / 4);


// ---------- Build chats ----------
// Accepts pasted text, or Claude's data export (conversations.json), and turns it into plain text.
export function normalizeChat(raw) {
  const text = String(raw || "").trim();
  if (!text) return "";
  if (text.startsWith("[") || text.startsWith("{")) {
    try {
      const data = JSON.parse(text);
      const convos = Array.isArray(data) ? data : data.conversations || [data];
      const out = [];
      for (const c of convos) {
        const msgs = c.chat_messages || c.messages || [];
        if (!msgs.length) continue;
        out.push(`\n=== Conversation: ${c.name || c.title || "untitled"} ===`);
        for (const m of msgs) {
          const who = /human|user/i.test(m.sender || m.role || "") ? "Human" : "Assistant";
          const body = m.text || (Array.isArray(m.content) ? m.content.map((b) => b.text || b.thinking || (b.input ? JSON.stringify(b.input).slice(0, 600) : "")).filter(Boolean).join("\n") : String(m.content || ""));
          if (body.trim()) out.push(`${who}: ${body.trim()}`);
        }
      }
      if (out.length) return out.join("\n\n");
    } catch {}
  }
  return text;
}

// One chat often covers several projects. Keep only the parts about this one,
// matched by the project's name, file names, and identifiers from its code.
export function selectRelevantChat(chat, { projectName, bundle, filePaths = [] }) {
  const text = normalizeChat(chat);
  if (text.length <= 40_000) return text;

  const keys = new Map(); // keyword -> weight
  const add = (k, w) => { k = String(k || "").toLowerCase().trim(); if (k.length >= 4 && !STOP.has(k)) keys.set(k, Math.max(keys.get(k) || 0, w)); };
  add(projectName, 6);
  String(projectName || "").split(/[-_\s]+/).forEach((w) => add(w, 2));
  for (const p of filePaths) {
    const base = p.split("/").pop();
    if (!/^(index|readme|package|license|main|app|page|layout|styles?|globals)\./i.test(base)) add(base, 4);
    add(p, 5);
  }
  for (const m of String(bundle || "").matchAll(/\b(?:function|const|let|class|def)\s+([A-Za-z_][A-Za-z0-9_]{5,})/g)) add(m[1], 1);
  for (const m of String(bundle || "").matchAll(/\b([A-Z][A-Z0-9]+_[A-Z0-9_]{3,})\b/g)) add(m[1], 2);

  const chunks = text.split(/\n(?=(?:Human|Assistant|H|A|User|Claude)\s*:|=== Conversation)|\n{2,}/).filter((c) => c.trim());
  const scores = chunks.map((c) => {
    const lc = c.toLowerCase();
    let score = 0;
    for (const [k, w] of keys) if (lc.includes(k)) score += w;
    return score;
  });
  const keep = new Set();
  scores.forEach((s, i) => { if (s >= 4) { keep.add(i - 1); keep.add(i); keep.add(i + 1); } });
  const picked = [];
  let used = 0;
  // Highest-scoring chunks first, then put them back in order.
  const order = [...keep].filter((i) => i >= 0 && i < chunks.length).sort((a, b) => scores[b] - scores[a]);
  const chosen = new Set();
  for (const i of order) {
    if (used + chunks[i].length > MAX_CHAT_CHARS) continue;
    chosen.add(i); used += chunks[i].length;
  }
  for (let i = 0; i < chunks.length; i++) if (chosen.has(i)) picked.push(chunks[i]);
  return picked.length
    ? `[Only the parts of the chat about this project are included: ${picked.length} of ${chunks.length} sections.]\n\n${picked.join("\n\n")}`
    : text.slice(-MAX_CHAT_CHARS);
}
const STOP = new Set(["this","that","with","from","have","your","what","when","then","there","which","would","could","should","about","here","just","like","code","file","files","index","true","false","null","return","const","function","async","await","export","import","default","string","number","object","value","data","text","result","error","response","request"]);

// ---------- Claude ----------
export async function callClaude({ model, system, cached, messages, maxTokens = 4000, apiKey }) {
  const key = apiKey || process.env.ANTHROPIC_API_KEY;
  if (!key) throw new Error("No Anthropic key found. Set ANTHROPIC_API_KEY.");
  // The code bundle goes in the system prompt as a cached block, so the second
  // doc and every follow-up question reread it at a fraction of the price.
  const systemBlocks = [{ type: "text", text: system }];
  if (cached) systemBlocks.push({ type: "text", text: cached, cache_control: { type: "ephemeral" } });

  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01" },
    body: JSON.stringify({ model, max_tokens: maxTokens, system: systemBlocks, messages }),
  });
  if (!res.ok) {
    const text = await res.text();
    let msg = text.slice(0, 300);
    try { msg = JSON.parse(text).error?.message || msg; } catch {}
    throw new Error(`Claude request failed (${res.status}): ${msg}`);
  }
  const data = await res.json();
  const text = (data.content || []).filter((b) => b.type === "text").map((b) => b.text).join("");
  // Some models think before answering; if that used up the whole budget, there's
  // no text yet. Try once more with a much bigger budget instead of returning nothing.
  if (!text.trim() && data.stop_reason === "max_tokens" && !arguments[0]._retried) {
    return callClaude({ ...arguments[0], maxTokens: Math.max(maxTokens * 4, 4000), _retried: true });
  }
  if (!text.trim()) throw new Error("Claude returned an empty answer. Try again.");
  return { text, stopReason: data.stop_reason, usage: data.usage };
}

// Long docs: if Claude hits the length limit, ask it to continue where it stopped.
async function longWrite({ model, system, cached, prompt, maxTokens, apiKey }) {
  const messages = [{ role: "user", content: prompt }];
  let out = "";
  for (let part = 0; part < 3; part++) {
    const { text, stopReason } = await callClaude({ model, system, cached, messages, maxTokens, apiKey });
    out += text;
    if (stopReason !== "max_tokens") break;
    messages.push({ role: "assistant", content: text });
    messages.push({ role: "user", content: "Continue exactly where you stopped. Don't repeat anything." });
  }
  out = out.trim();
  // Only unwrap if the whole doc came back inside one ```markdown fence;
  // otherwise a closing fence at the end belongs to a diagram or code block.
  if (/^```(markdown|md)\s*\n/.test(out) && out.endsWith("```")) out = out.replace(/^```(markdown|md)\s*\n/, "").replace(/```$/, "");
  return out.trim();
}

// ---------- Prompts ----------
const SHARED_RULES = `You are helping someone understand a codebase that an AI coding assistant wrote for them. They ran it, tested it and shipped it, but never read it. Your job is to make them understand it as well as if they had written it themselves.

Rules:
- Ground every claim in the code provided. Reference specific places as \`path/to/file.js:LINE\` using the line numbers shown.
- Explain in plain, friendly English. Define technical terms the first time you use them, in one short clause.
- When you explain WHY something was done, label the source of the reason:
  - **From your decision log:** when it appears in a DECISIONS.md file in the code.
  - **From your chat:** when the reason appears in the build chat provided.
  - **From your commits:** when a commit message explains it.
  - **Inferred:** when you are reasoning from the code itself. Be honest; say what the likely reason is and what the alternative would have been.
- Don't invent features, files or behavior. If something is unclear from the code, say so briefly.
- Use Mermaid diagrams (\`\`\`mermaid code blocks) where a picture helps. Mermaid breaks easily, so follow these strictly:
  - Use only flowchart TD, flowchart LR or sequenceDiagram.
  - Flowcharts: at most 8 nodes. Node ids are simple words (A, web, api). Labels go in square brackets with plain words only: no quotes, parentheses, colons, semicolons, slashes at the start, #, &, < or >.
  - Sequence diagrams: at most 5 participants. Declare them as "participant Short as Label". Message text after the colon uses plain words only: no semicolons, #, quotes, curly braces or double dashes. Write "POST to api analyze" rather than "POST /api/analyze {repo}".
- Output Markdown only.`;

export const GUIDE_SYSTEM = `${SHARED_RULES}

You are writing THE GUIDE: a top-down map of the project, like notes from the person who built it. Use exactly these sections, as ## headings:

## Five things to know
The five most important things to understand about this project, one or two sentences each, as a numbered list. If someone read only this section, they should be able to explain the project in a conversation.

## What it is
Two or three sentences: what the project does and who it's for.

## How it fits together
One small Mermaid diagram of only the main parts: entry points, the core modules and external services. Leave out helper and config files; they belong in File by file. Then a short paragraph walking through the diagram.

## File by file
For each important file (skip trivial ones): what it's for, its main functions or components, and the variables, constants or settings that matter, each with file:line. Group small related files.

## Why it's built this way
Every meaningful choice: frameworks, packages, AI models and providers, databases and services, file structure, patterns (caching, rate limiting, retries...). For each: what was chosen, the reason (labeled From your chat or Inferred), and the main alternative.

## Running, testing and deploying
Each command or step needed to run it locally, test it and deploy it, and what each one actually does under the hood. Include the environment variables and what each is for.

## Decision timeline
Only if a decision log, build chat or git history is provided: the key decisions in the order they happened, including things that were tried and changed later ("First used X; switched to Y after Z broke"), each with its source label. Skip this section if none of those are provided.

## Things that would surprise you
Edge cases, limits, failure modes, and "if you change X, Y breaks" notes.

## Concepts worth knowing
A short glossary of the technical ideas this code relies on, each explained in one or two sentences, with where it shows up.`;

export const BACKTRACE_SYSTEM = `${SHARED_RULES}

You are writing THE BACKTRACE: reverse engineering the project from the outside in. Start from things a person can actually do with the app and follow each one through the code.

Structure:

## What you can do
A short list of the 3 to 6 most important user actions or entry points (for example "Click Read the code", "Run npx my-tool", "A cron job runs at 9am"), as a numbered list.

Then for EACH action, a section:

## 1. <the action>
- A Mermaid sequenceDiagram showing the hops (browser, files, functions, external services).
- Then numbered steps: "1. You click X. The handler in \`file:line\` ... 2. It calls \`fn()\` in \`file:line\`, which ... " Follow the data all the way to what the user sees. Explain what each step does and why it's there.

## If you rebuilt it from scratch
The order a person would have built this in, as numbered steps, each one a small working version that solves one problem ("1. A script that ... 2. Then ... because ..."). For each step, say what problem it solves and which files it became. This should make it obvious why each layer exists.`;

const ASK_SYSTEM = `You answer questions about a codebase for the person who owns it but didn't write it (an AI did). Answer from the code and the generated docs provided. Be concise and concrete: point to \`file:line\` locations, explain why things work the way they do, and define any jargon in a short clause. If the answer isn't in the code, say so. Use Markdown. Keep answers under 250 words unless asked for more.`;

const QUIZ_SYSTEM = `You quiz someone on a codebase they own but didn't write (an AI did), like a friendly founder, interviewer or senior engineer would. They are learning their own project, so build up: start with what the project does and how the main pieces connect, then why key choices were made, then what happens in a flow, and only later what breaks if something changes. Each question must be short (under 30 words), ask one thing, and be answerable in a sentence or two. Never ask trivia like exact line numbers or long hypotheticals.`;

// ---------- Docs ----------
function chatBlock(chat) {
  if (!chat || !chat.trim()) return "\n\nNo build chat was provided, so every reason must be labeled Inferred.";
  return `\n\nBUILD CHAT (the conversation in which the AI wrote this code; use it for From your chat reasons):\n${chat.slice(0, MAX_CHAT_CHARS)}`;
}

export async function writeDoc(kind, { bundle, chat, projectName }, opts = {}) {
  const system = kind === "guide" ? GUIDE_SYSTEM : BACKTRACE_SYSTEM;
  const cached = `PROJECT: ${projectName}\n\n${bundle}${chatBlock(chat)}`;
  const prompt = kind === "guide"
    ? `Write the Guide for ${projectName}. Start with "# ${projectName}: the Guide".`
    : `Write the Backtrace for ${projectName}. Start with "# ${projectName}: the Backtrace".`;
  return longWrite({ model: opts.model || DOC_MODEL, system, cached, prompt, maxTokens: 16000, apiKey: opts.apiKey });
}

// ---------- Questions and quiz ----------
function docsContext({ bundle, guide, backtrace, chat, projectName }) {
  return `PROJECT: ${projectName}\n\nGUIDE:\n${guide || "(not generated)"}\n\nBACKTRACE:\n${backtrace || "(not generated)"}\n\nCODE:\n${bundle}${chat ? `\n\nBUILD CHAT:\n${chat.slice(0, MAX_CHAT_CHARS)}` : ""}`;
}

// history: [{ role: "user"|"assistant", content }]
export async function ask(ctx, question, history = [], opts = {}) {
  const messages = [...history.slice(-8), { role: "user", content: question }];
  const { text } = await callClaude({
    model: opts.model || CHAT_MODEL, system: ASK_SYSTEM, cached: docsContext(ctx), messages, maxTokens: 3000, apiKey: opts.apiKey,
  });
  return text.trim();
}

export async function quizQuestion(ctx, asked = [], opts = {}) {
  const { text } = await callClaude({
    model: opts.model || CHAT_MODEL,
    system: QUIZ_SYSTEM,
    cached: docsContext(ctx),
    messages: [{
      role: "user",
      content: `This is question ${asked.length + 1}. Ask me ONE new question about this project, at the right difficulty for that number. Vary the topic.${asked.length ? ` Don't repeat these:\n- ${asked.slice(-10).join("\n- ")}` : ""}\nReply with only the question.`,
    }],
    maxTokens: 1500,
    apiKey: opts.apiKey,
  });
  return text.trim();
}

export async function quizCheck(ctx, question, answer, opts = {}) {
  const { text } = await callClaude({
    model: opts.model || CHAT_MODEL,
    system: QUIZ_SYSTEM,
    cached: docsContext(ctx),
    messages: [{
      role: "user",
      content: `Question: ${question}\nMy answer: ${answer || "(no answer)"}\n\nGrade it. Start with one of: **Spot on**, **Partly right** or **Not quite**. Then in under 120 words: what I got right, what I missed, the correct explanation with file:line references, and which Guide or Backtrace section to reread.`,
    }],
    maxTokens: 2500,
    apiKey: opts.apiKey,
  });
  return text.trim();
}


// Draws Mermaid diagrams. If Claude wrote something Mermaid can't parse, it
// retries with risky characters cleaned out, then falls back to showing the text.
export const MERMAID_RENDERER = `
function cleanMermaid(src){
  var isSeq = /^\\s*sequenceDiagram/.test(src);
  return src.split("\\n").map(function(line){
    var m = isSeq && line.match(/^(\\s*[^:]*?(?:->>|-->>|->|-->|-x|--x|-\\)|--\\))[^:]*:)(.*)$/);
    if (m) return m[1] + " " + m[2].replace(/[;#{}"'<>]|--/g, " ").replace(/\\s+/g, " ").trim();
    return line.replace(/\\[([^\\]]*)\\]/g, function(_, t){ return "[" + t.replace(/["'();:#&<>{}]/g, " ").replace(/\\s+/g, " ").trim() + "]"; });
  }).join("\\n");
}
function diagramName(holder, n){
  var el = holder, h = null;
  while (el && !h) { el = el.previousElementSibling; if (el && /^H[1-3]$/.test(el.tagName)) h = el; }
  var base = (h ? h.textContent : "diagram").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 50);
  return (base || "diagram") + "-" + n;
}
function saveBlob(blob, name){
  var a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(function(){ URL.revokeObjectURL(a.href); }, 1000);
}
function addDiagramDownloads(holder, n){
  var svg = holder.querySelector("svg"); if (!svg) return;
  var name = diagramName(holder, n);
  var bar = document.createElement("div"); bar.className = "diagram-tools";
  function btn(label, fn){ var b = document.createElement("button"); b.type = "button"; b.textContent = label; b.onclick = fn; bar.appendChild(b); }
  function svgText(){
    var clone = svg.cloneNode(true);
    clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
    var bg = getComputedStyle(holder).backgroundColor || "#ffffff";
    clone.style.backgroundColor = bg;
    return new XMLSerializer().serializeToString(clone);
  }
  btn("Download SVG", function(){ saveBlob(new Blob([svgText()], { type: "image/svg+xml" }), name + ".svg"); });
  btn("Download PNG", function(){
    var box = svg.getBoundingClientRect(), scale = 2;
    var img = new Image();
    img.onload = function(){
      var c = document.createElement("canvas");
      c.width = Math.ceil(box.width * scale); c.height = Math.ceil(box.height * scale);
      var ctx = c.getContext("2d");
      ctx.fillStyle = getComputedStyle(holder).backgroundColor || "#ffffff"; ctx.fillRect(0, 0, c.width, c.height);
      ctx.drawImage(img, 0, 0, c.width, c.height);
      c.toBlob(function(b){ if (b) saveBlob(b, name + ".png"); }, "image/png");
    };
    img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svgText());
  });
  holder.after(bar);
}
async function drawDiagrams(root){
  var blocks = root.querySelectorAll("pre code.language-mermaid");
  for (var i = 0; i < blocks.length; i++) {
    var code = blocks[i], src = code.textContent, holder = document.createElement("div");
    holder.className = "mermaid-wrap";
    code.parentElement.replaceWith(holder);
    var attempts = [src, cleanMermaid(src)], done = false;
    for (var a = 0; a < attempts.length && !done; a++) {
      var id = "m" + Math.random().toString(36).slice(2);
      try {
        await mermaid.parse(attempts[a]);
        var out = await mermaid.render(id, attempts[a]);
        // Mermaid sometimes returns its "Syntax error" bomb picture instead of throwing.
        if (/aria-roledescription="error"/.test(out.svg)) throw new Error("mermaid error");
        holder.innerHTML = out.svg; holder.classList.add("mermaid"); done = true;
        addDiagramDownloads(holder, i + 1);
      } catch (e) {
        ["d" + id, id].forEach(function(x){ var n = document.getElementById(x); if (n && !holder.contains(n)) n.remove(); });
      }
    }
    if (!done) { var pre = document.createElement("pre"); pre.textContent = src; holder.replaceWith(pre); }
  }
}`;

// ---------- Standalone HTML (for the terminal version) ----------
const escapeHtml = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function standaloneHtml({ projectName, guide, backtrace }) {
  const payload = JSON.stringify({ guide, backtrace }).replace(/</g, "\\u003c");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(projectName)}, unpacked</title>
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link href="https://fonts.googleapis.com/css2?family=IBM+Plex+Sans:wght@400;500;600;700&family=IBM+Plex+Mono:wght@400;500&display=swap" rel="stylesheet">
<script src="https://cdnjs.cloudflare.com/ajax/libs/marked/12.0.2/marked.min.js"></script>
<script src="https://cdnjs.cloudflare.com/ajax/libs/dompurify/3.1.6/purify.min.js"></script>
<script src="https://cdn.jsdelivr.net/npm/mermaid@10.9.1/dist/mermaid.min.js"></script>
<style>
:root{color-scheme:light;--bg:#FBFAF7;--ink:#1F1B16;--muted:#6B6257;--rule:#E4DDD2;--accent:#A8733F;--code:#F3EEE6}
@media (prefers-color-scheme:dark){:root{color-scheme:dark;--bg:#17140F;--ink:#EDE6DA;--muted:#A89D8E;--rule:#332C23;--accent:#D9A867;--code:#221D17}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.65 "IBM Plex Sans",system-ui,-apple-system,"Segoe UI",sans-serif}h1,h2{font-family:"IBM Plex Sans",system-ui,sans-serif;font-weight:600;letter-spacing:-0.01em}h1{font-size:1.9rem;line-height:1.2}h2{font-size:1.4rem}h3{font-family:"IBM Plex Sans",system-ui,sans-serif}nav button{font-family:"IBM Plex Sans",system-ui,sans-serif}
main{max-width:52rem;margin:0 auto;padding:2.5rem 1.25rem 4rem}
nav{display:flex;gap:.5rem;margin:0 0 2rem;border-bottom:1px solid var(--rule)}
nav button{font:600 1rem system-ui;background:none;border:0;border-bottom:2px solid transparent;color:var(--muted);padding:.6rem .2rem;margin-right:1rem;cursor:pointer}
nav button[aria-selected=true]{color:var(--ink);border-color:var(--accent)}
h1{font-size:1.9rem;line-height:1.2}h2{margin-top:2.2rem;padding-top:1rem;border-top:1px solid var(--rule)}
code{font:.88em "IBM Plex Mono",ui-monospace,Menlo,monospace;background:var(--code);padding:.1em .3em;border-radius:4px}
pre{background:var(--code);padding:1rem;border-radius:8px;overflow-x:auto}pre code{background:none;padding:0}
.mermaid{background:var(--code);padding:1rem;border-radius:8px;margin:1rem 0;overflow-x:auto;text-align:center}.mermaid svg{max-width:none}.diagram-tools{display:flex;gap:.4rem;justify-content:flex-end;margin:-.6rem 0 1rem}.diagram-tools button{font:500 .8rem system-ui;background:transparent;color:var(--muted);border:1px solid var(--rule);border-radius:6px;padding:.25rem .6rem;cursor:pointer}
a{color:var(--accent)}
</style></head><body><main>
<nav><button data-tab="guide" aria-selected="true">Guide</button><button data-tab="backtrace" aria-selected="false">Backtrace</button></nav>
<article id="doc"></article>
</main>
<script>
function escapeTildes(md){
  // A single ~ (as in "~48%") is a literal tilde, never strikethrough. Code is left alone.
  return String(md || "").split(/(\`\`\`[\\s\\S]*?\`\`\`|\`[^\`\\n]*\`)/g).map(function(part, i){
    return i % 2 ? part : part.replace(/(^|[^~\\\\])~(?!~)/g, "$1\\\\~");
  }).join("");
}
const docs = ${payload};
mermaid.initialize({ startOnLoad: false, theme: matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "neutral", securityLevel: "strict", sequence: { useMaxWidth: false, width: 120, actorMargin: 28, boxMargin: 6, messageMargin: 28, diagramMarginX: 8, diagramMarginY: 8, messageFontSize: 14, actorFontSize: 14 }, flowchart: { useMaxWidth: true, htmlLabels: false } });
${MERMAID_RENDERER}
async function show(tab){
  document.querySelectorAll("nav button").forEach(b=>b.setAttribute("aria-selected", b.dataset.tab===tab));
  const el = document.getElementById("doc");
  el.innerHTML = DOMPurify.sanitize(marked.parse(escapeTildes(docs[tab] || "Not generated.")));
  await drawDiagrams(el);
}
document.querySelectorAll("nav button").forEach(b=>b.addEventListener("click",()=>show(b.dataset.tab)));
show("guide");
</script></body></html>
`;
}
