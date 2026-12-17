#!/usr/bin/env node
// npx unpacked-cli          -> writes docs/unpacked/GUIDE.md, BACKTRACE.md and unpacked.html
// npx unpacked-cli ask "…"  -> answers a question about your code
// npx unpacked-cli quiz     -> quizzes you on your own code
//
// Your code goes straight from your machine to Anthropic with your own key.
// Nothing passes through anyone else's server.

import { execSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join, relative, resolve, basename } from "node:path";
import { createInterface } from "node:readline/promises";
import { stdin, stdout, argv, exit, cwd, env } from "node:process";
import {
  pickFiles, buildBundle, estimateTokens, writeDoc, ask, quizQuestion, quizCheck, selectRelevantChat,
  standaloneHtml, IGNORED_DIRS, MAX_FILE_BYTES, DOC_MODEL,
} from "./core.js";

const dim = (s) => `\x1b[2m${s}\x1b[0m`;
const bold = (s) => `\x1b[1m${s}\x1b[0m`;
const green = (s) => `\x1b[32m${s}\x1b[0m`;
const yellow = (s) => `\x1b[33m${s}\x1b[0m`;

// ---------- args ----------
const args = argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(`--${name}`);
  if (i < 0) return undefined;
  const v = args[i + 1];
  return v && !v.startsWith("--") ? v : true;
};
const positional = args.filter((a, i) => !a.startsWith("--") && !(i > 0 && args[i - 1].startsWith("--") && ["chat", "key", "dir"].includes(args[i - 1].slice(2))));
const command = ["ask", "quiz"].includes(positional[0]) ? positional[0] : "docs";

if (flag("help") || flag("h")) {
  console.log(`unpacked-cli: understand the code AI wrote for you

Usage:
  npx unpacked-cli                 Write the Guide and Backtrace into docs/unpacked/
  npx unpacked-cli ask "question"  Ask about your code
  npx unpacked-cli quiz            Get quizzed on your code

Options:
  --chat <file>   The chat you built it in, for the real "why": a pasted .txt,
                  or Claude's data export (conversations.json). Long chats are
                  trimmed to the parts about this project automatically.
  --key <key>     Your Anthropic API key (or set ANTHROPIC_API_KEY)
  --dir <folder>  Project folder (default: current folder)`);
  exit(0);
}

const root = resolve(typeof flag("dir") === "string" ? flag("dir") : cwd());
const apiKey = typeof flag("key") === "string" ? flag("key") : env.ANTHROPIC_API_KEY;
const outDir = join(root, "docs", "unpacked");
const projectName = (() => {
  try { return JSON.parse(readFileSync(join(root, "package.json"), "utf8")).name || basename(root); } catch { return basename(root); }
})();

if (!apiKey) {
  console.error(`\n${yellow("No Anthropic key found.")}
Get one at platform.claude.com (Settings → API Keys), then run:
  ${bold("export ANTHROPIC_API_KEY=sk-ant-...")}   (Mac, Linux, Git Bash)
  ${bold("set ANTHROPIC_API_KEY=sk-ant-...")}      (Windows Command Prompt)
or pass ${bold("--key sk-ant-...")}\n`);
  exit(1);
}

// ---------- reading the project ----------
function listFiles(dir) {
  try {
    return execSync("git ls-files -co --exclude-standard", { cwd: dir, stdio: ["ignore", "pipe", "ignore"], maxBuffer: 50_000_000 })
      .toString().split("\n").filter(Boolean)
      .map((p) => { try { return { path: p.replace(/\\/g, "/"), size: statSync(join(dir, p)).size }; } catch { return null; } })
      .filter(Boolean);
  } catch {
    const out = [];
    const walk = (d) => {
      for (const e of readdirSync(d, { withFileTypes: true })) {
        const full = join(d, e.name);
        const rel = relative(dir, full).replace(/\\/g, "/");
        if (IGNORED_DIRS.test(rel) || e.name.startsWith(".git")) continue;
        if (e.isDirectory()) walk(full);
        else if (e.isFile()) out.push({ path: rel, size: statSync(full).size });
        if (out.length > 20000) return;
      }
    };
    walk(dir);
    return out;
  }
}

function readProject() {
  const all = listFiles(root);
  const chosen = pickFiles(all.filter((f) => f.size <= MAX_FILE_BYTES));
  if (!chosen.length) throw new Error("No code files found here. Run this inside your project folder.");
  const files = chosen.map((t) => { try { return { path: t.path, text: readFileSync(join(root, t.path), "utf8") }; } catch { return null; } });
  let gitLog = "";
  try {
    gitLog = execSync('git log -n 80 --date=short --pretty=format:"%ad %s"', { cwd: root, stdio: ["ignore", "pipe", "ignore"] }).toString();
  } catch {}
  return buildBundle(files, all.map((f) => f.path).filter((p) => !IGNORED_DIRS.test(p)), gitLog);
}

// A pasted chat (.txt / .md) or Claude's data export (conversations.json).
// Long chats that cover several projects are trimmed to the parts about this one.
function readChat(bundle) {
  const p = flag("chat");
  if (typeof p !== "string") return "";
  const full = resolve(p);
  if (!existsSync(full)) throw new Error(`Chat file not found: ${p}`);
  return selectRelevantChat(readFileSync(full, "utf8"), {
    projectName, bundle: bundle?.text || "", filePaths: bundle?.included || [],
  });
}

function loadDocs() {
  const g = join(outDir, "GUIDE.md");
  const b = join(outDir, "BACKTRACE.md");
  return {
    guide: existsSync(g) ? readFileSync(g, "utf8") : "",
    backtrace: existsSync(b) ? readFileSync(b, "utf8") : "",
  };
}

// ---------- commands ----------
async function docsCommand() {
  console.log(bold(`\nunpacked-cli`) + dim(` reading ${root}\n`));
  const bundle = readProject();
  const chat = readChat(bundle);
  const tokens = estimateTokens(bundle.text) + estimateTokens(chat);
  console.log(`Read ${bundle.included.length} files (about ${tokens.toLocaleString()} tokens).${bundle.skipped.length ? dim(` Left out ${bundle.skipped.length} for space.`) : ""}`);
  if (chat) console.log(dim(chat.startsWith("[Only the parts") ? "Including the parts of your chat about this project." : "Including your build chat for the real reasons behind decisions."));
  if (bundle.included.some((f) => /DECISIONS\.md$/i.test(f))) console.log(dim("Found a DECISIONS.md: using it as your decision log."));
  const est = ((tokens * 2.5 * 2) / 1e6 + (12000 * 10) / 1e6);
  console.log(dim(`Sending your code directly to Anthropic (${DOC_MODEL}). Estimated cost: about $${est.toFixed(2)}.`));
  console.log(dim("Writing the Guide and the Backtrace. This takes 1 to 3 minutes…\n"));

  const ctx = { bundle: bundle.text, chat, projectName };
  const started = Date.now();
  const [guide, backtrace] = await Promise.all([
    writeDoc("guide", ctx, { apiKey }).then((t) => { console.log(`  ${green("✓")} Guide written`); return t; }),
    writeDoc("backtrace", ctx, { apiKey }).then((t) => { console.log(`  ${green("✓")} Backtrace written`); return t; }),
  ]);

  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, "GUIDE.md"), guide + "\n");
  writeFileSync(join(outDir, "BACKTRACE.md"), backtrace + "\n");
  writeFileSync(join(outDir, "unpacked.html"), standaloneHtml({ projectName, guide, backtrace }));
  writeFileSync(join(outDir, ".bundle.txt"), bundle.text);
  // Keep the working copies out of git: the chat may be private.
  writeFileSync(join(outDir, ".gitignore"), ".bundle.txt\n.chat.txt\n");
  if (chat) writeFileSync(join(outDir, ".chat.txt"), chat);

  const rel = relative(cwd(), outDir) || ".";
  console.log(green(`\nDone in ${Math.round((Date.now() - started) / 1000)}s.`));
  console.log(`  ${join(rel, "GUIDE.md")}`);
  console.log(`  ${join(rel, "BACKTRACE.md")}`);
  console.log(`  ${join(rel, "unpacked.html")}  ${dim("← open this in your browser")}`);
  console.log(dim(`\nNext: npx unpacked-cli ask "why does it use …?"  or  npx unpacked-cli quiz\n`));
}

function contextForChat() {
  const { guide, backtrace } = loadDocs();
  const bundlePath = join(outDir, ".bundle.txt");
  const chatPath = join(outDir, ".chat.txt");
  const bundle = existsSync(bundlePath) ? readFileSync(bundlePath, "utf8") : readProject().text;
  const chat = typeof flag("chat") === "string" ? readChat({ text: bundle, included: [] }) : existsSync(chatPath) ? readFileSync(chatPath, "utf8") : "";
  if (!guide) console.log(dim("Tip: run npx unpacked-cli first to write the docs; answers are better with them.\n"));
  return { bundle, guide, backtrace, chat, projectName };
}

async function askCommand() {
  const question = positional.slice(1).join(" ").trim();
  const ctx = contextForChat();
  if (question) {
    console.log(dim("\nThinking…\n"));
    console.log(await ask(ctx, question, [], { apiKey }) + "\n");
    return;
  }
  // No question given: start a back-and-forth.
  const rl = createInterface({ input: stdin, output: stdout });
  const history = [];
  console.log(bold(`\nAsk anything about ${projectName}.`) + dim(" Press Enter on an empty line to stop.\n"));
  for (;;) {
    const q = (await rl.question(green("you › "))).trim();
    if (!q) break;
    const a = await ask(ctx, q, history, { apiKey });
    console.log(`\n${a}\n`);
    history.push({ role: "user", content: q }, { role: "assistant", content: a });
  }
  rl.close();
}

async function quizCommand() {
  const ctx = contextForChat();
  const rl = createInterface({ input: stdin, output: stdout });
  const asked = [];
  console.log(bold(`\nQuiz: ${projectName}`) + dim("  Answer in your own words. Press Enter on an empty answer to stop.\n"));
  for (let n = 1; ; n++) {
    const q = await quizQuestion(ctx, asked, { apiKey });
    asked.push(q);
    console.log(bold(`Q${n}. `) + q + "\n");
    const a = (await rl.question(green("your answer › "))).trim();
    if (!a) break;
    console.log(dim("\nChecking…\n"));
    console.log((await quizCheck(ctx, q, a, { apiKey })) + "\n");
  }
  rl.close();
  console.log(dim(`You answered ${Math.max(0, asked.length - 1)} question(s). Run it again anytime.\n`));
}

const run = { docs: docsCommand, ask: askCommand, quiz: quizCommand }[command];
run().catch((err) => { console.error(`\n${yellow("Error:")} ${err.message}\n`); exit(1); });
