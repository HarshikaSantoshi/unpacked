# Decisions: Unpacked

Why this project is built the way it is, in the order decisions were made. Written from the build chat (Dec 16–17, 2026).

## The idea

- **Built a tool to understand code that AI wrote.** I build with Claude in chat, download the code, test and deploy it, but never read it. Before a feedback call with a founder about one of my projects, I had to ask the AI to explain my own decisions to me.
- **"Explain my code" alone was crowded** (VibeCoding Edu Tool, Watchdogs, CodeSee, Swimm, plus pasting code into any chatbot). The angle: **the "why" lives in the chat that wrote the code, not in the code.** Unpacked reads both.
- **Goal:** know the code inside out, like I would if I'd written it before coding agents.

## What it produces

- **A doc first, then questions.** I wanted something to read through before asking or being quizzed.
- **Two views, because people learn differently:**
  - **Guide**, top-down: what it is, a diagram, file by file, why it's built this way, running and deploying, surprises, concepts.
  - **Backtrace**, reverse engineering: starts from things you can do in the app and follows each through the code, then shows the order you'd have built it in from scratch.
- **Ask and Quiz** on top of both. The quiz asks the kind of questions a founder or interviewer would.
- **Mermaid diagrams**, the same kind used in my READMEs, because GitHub draws them automatically. Diagrams are kept small with simple labels, since special characters break Mermaid rendering.
- **Every reason is labeled by source:** From your decision log, From your chat, From your commits, or Inferred, so it's honest about what's known versus guessed.

## Name

- **Unpacked**, with the button "Unpack it." Considered Unbuild, Teardown, Rewind, Backtrace, Decoded, Blueprint and others. "Your code, unpacked" reads well and covers both understanding and reverse engineering.
- **npm name `unpacked-cli`.** `unpacked` was taken, and npm rejected `unpack-it` as too similar to an existing package called `unpackit`. `unpacked-cli` keeps the product name.

## AI provider and models

- **Anthropic, over Mistral and Fireworks.** Explaining code and its reasoning needs the strongest code reader. Mistral Medium cost about the same as Sonnet but is weaker at this, and Fireworks/GLM was inconsistent with long structured answers during the Privacy from Code build. Also a fitting story: Claude wrote the code, Claude explains it.
- **Two models:** Claude Sonnet 5.5 writes the Guide and Backtrace (once per project, quality matters); Claude Haiku 5.5 answers questions and runs quizzes (short, frequent, cheap).
- **Prompt caching:** the code goes in as a cached block, so follow-up questions reread it at a fraction of the price.
- **Both docs are written in parallel** for speed, even though that means the code is cached twice.

## Website and terminal

- **Website for public repos, `npx unpacked-cli` for code on your laptop.** Explaining code means sending whole files, unlike Privacy from Code, which sent only matched lines. So the terminal version sends code **straight to Anthropic with the user's own key**: better for privacy, and strangers' usage never costs me anything.
- **Terminal writes `docs/unpacked/`** with GUIDE.md, BACKTRACE.md and an HTML page, plus `ask` and `quiz` commands. A `.gitignore` there keeps the working copy of the code and the chat out of git, since the chat may be private.
- **`vercel.json` gives functions 300 seconds**, because writing both docs takes 1 to 3 minutes.

## Getting the "why"

- **I work in claude.ai chat, not Claude Code**, so there's no session log file, and one chat often covers several builds.
- **Relevance filtering:** given a long chat, Unpacked keeps only the parts that mention this project's name, file names, functions and settings, with a little surrounding context.
- **Claude's data export** (conversations.json) is accepted as well as pasted text.
- **Git history** is included as commit messages.
- **`DECISIONS.md` in every build:** since Claude writes my code in chat, each project now comes with a decision log like this one. Unpacked reads it first. It makes Unpacked's reasons accurate instead of inferred, but it doesn't replace the Guide, Backtrace or quiz.
- **Hidden reasoning can't be included.** Only what was written in the chat is available; in practice, the decisions that matter appear in the visible text.

## Safety and cost

- **About 20 to 30 cents per project** for both docs (my projects are 20,000–30,000 tokens); questions cost a fraction of a cent.
- **Limits on the public site:** about 80,000 tokens of code per project, 3 projects per person per day, 60 questions per hour, and a pasted chat capped at about 120,000 characters after filtering.
- **Anthropic workspace with a $10 monthly spend limit**, prepaid credits and auto-reload off. Running out of credits stops the API, which is a natural safety net.

## Bugs found while building

- **Diagrams at the end of a doc lost their closing line**, because a cleanup step stripped a final code fence meant for the whole doc. Now it only unwraps when the entire doc came back inside one markdown fence.
