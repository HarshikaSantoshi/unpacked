# Unpacked

**Understand the code AI wrote for you.**

**Try it:** [unpacked-self.vercel.app](https://unpacked-self.vercel.app) for public repos, or `npx unpacked-cli` in your project folder.

Built with [Claude](https://www.anthropic.com/claude).

## The problem

I build with AI every day. I describe what I want, it writes the code, I test it, I ship it. But I don't read the code. Before a call with a founder about one of my projects, I had to go back to the chat and ask the AI to explain my own decisions to me.

Before coding agents, you knew your project inside out because you wrote every line and made every decision. Now the code arrives finished, and the reasoning behind it stays in a chat you'll never reopen. Unpacked gives that understanding back.

## Two ways to understand it

People learn code differently, so Unpacked writes two docs from the same reading of your project:

- **The Guide** is the map, top-down: what it is, a diagram of how the parts fit, file by file with the variables that matter, why every package, model and service was chosen (and the alternatives), what each run and deploy command actually does, the things that would surprise you, and the concepts the code relies on.
- **The Backtrace** is reverse engineering, outside-in: it starts from things you can do in the app ("click Unpack it", "run npx unpacked-cli") and follows each one through the code step by step with a sequence diagram. Then it shows the order you'd have built it in from scratch, so it's obvious why each layer exists.

Then go deeper: **ask** anything about the code, or let it **quiz** you the way a founder or interviewer would, grade your answer and point you to the section to reread.

**Know the real reasons, not guesses.** Unpacked looks for the "why" in three places: a `DECISIONS.md` in your repo, your commit messages, and the chat you built it in. Paste the chat, or upload Claude's data export; if one chat covers several projects, only the parts about this repo are used. Every reason is labeled by its source (From your decision log, From your chat, From your commits) or **Inferred** when it's reasoned from the code, so you always know which is which.

## Website

Paste a public GitHub repo at [unpacked-self.vercel.app](https://unpacked-self.vercel.app). The docs render with diagrams, and every `file:line` reference links to the exact line on GitHub. Download both as Markdown or as one page.

## Terminal

For private code, or to keep the docs in your repo:

```bash
export ANTHROPIC_API_KEY=sk-ant-...
npx unpacked-cli                       # writes docs/unpacked/GUIDE.md, BACKTRACE.md, unpacked.html
npx unpacked-cli --chat build-chat.txt # include the chat you built it in (or conversations.json)
npx unpacked-cli ask "why Upstash?"    # one question
npx unpacked-cli ask                   # a back-and-forth
npx unpacked-cli quiz                  # it asks, you answer, it grades
```

Your code goes straight from your machine to Anthropic with your own key. Diagrams are Mermaid, so they render on GitHub when you push the docs.

## How it works

1. **Read:** picks the files that matter (README and config first, then source, tests last), skips builds, lock files and assets, and numbers every line so the docs can point to exact places. Caps at about 80,000 tokens.
2. **Write:** Claude Sonnet 5.5 writes the Guide and the Backtrace in parallel. The code goes in as a cached block, so it isn't paid for in full twice. If a doc hits the length limit, it continues where it stopped.
3. **Ask and quiz:** Claude Haiku 5.5 answers from the code plus both docs. It's fast and costs a fraction of a cent per question.

A small project like this one costs about 20 to 30 cents for both docs.

## Run the website yourself

```bash
npm i -g vercel
cp .env.example .env   # add ANTHROPIC_API_KEY (and optionally GITHUB_TOKEN)
vercel dev
```

The public site limits each person to 3 projects a day. Create the key inside an Anthropic workspace with a monthly spend limit.

## What I'd change

- **Bigger projects:** past about 80,000 tokens, files get left out. A version that summarizes each folder first, then explains the whole, would scale.
- **Chat import:** right now you paste the chat. Reading Claude's data export or Claude Code's session logs directly would make the "why" automatic.
- **Keep it current:** the docs describe the code at one moment. Regenerating only the sections a commit touches would keep them in sync.

## License

MIT
