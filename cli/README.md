# unpacked-cli

Understand the code AI wrote for you.

```bash
npx unpacked-cli
```

Run it in your project folder. It reads your code and writes three files into `docs/unpacked/`:

- **GUIDE.md** — the map: what the project is, a diagram of how it fits together, file by file, why it's built this way, how running and deploying works, surprises, and concepts worth knowing.
- **BACKTRACE.md** — reverse engineering: starts from things you can do in the app and follows each one through the code, then shows the order you'd have built it in from scratch.
- **unpacked.html** — both, with diagrams, in one page you can open in your browser.

Diagrams are Mermaid, so they also render on GitHub when you push.

Then go deeper:

```bash
npx unpacked-cli ask "why does it use Upstash?"
npx unpacked-cli ask            # a back-and-forth
npx unpacked-cli quiz           # it asks, you answer, it grades
```

**Know the real reasons:** pass the chat you built it in with `--chat chat.txt`, and decisions get labeled **From your chat** instead of **Inferred**.

**Your code stays between you and Anthropic.** It's sent directly from your machine to Claude with your own API key (`ANTHROPIC_API_KEY`, or `--key`). A typical small project costs about 30 cents for both docs; questions cost a fraction of a cent.

MIT
