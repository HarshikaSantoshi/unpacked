// Questions and quizzes, answered by the faster, cheaper model.
import { readBody, send, rateLimited, HOUR } from "./_lib.js";
import { ask, quizQuestion, quizCheck, MAX_BUNDLE_CHARS, MAX_CHAT_CHARS } from "../cli/core.js";

const clip = (s, n) => (typeof s === "string" ? s.slice(0, n) : "");

export default async function handler(req, res) {
  if (req.method !== "POST") return send(res, 405, { error: "Use POST." });
  if (rateLimited(req, "ask", { limit: 60, windowMs: HOUR })) return send(res, 429, { error: "That's a lot of questions! Try again in an hour." });
  try {
    const body = await readBody(req);
    const ctx = {
      bundle: clip(body.bundle, MAX_BUNDLE_CHARS + 20_000),
      guide: clip(body.guide, 80_000),
      backtrace: clip(body.backtrace, 80_000),
      chat: clip(body.chat, MAX_CHAT_CHARS),
      projectName: clip(body.projectName, 80) || "this project",
    };
    if (!ctx.bundle) return send(res, 400, { error: "Missing code." });

    if (body.mode === "quiz-question") {
      return send(res, 200, { text: await quizQuestion(ctx, (body.asked || []).slice(-10).map((q) => clip(q, 500))) });
    }
    if (body.mode === "quiz-check") {
      return send(res, 200, { text: await quizCheck(ctx, clip(body.question, 1000), clip(body.answer, 3000)) });
    }
    const history = (Array.isArray(body.history) ? body.history : []).slice(-8)
      .filter((m) => m && ["user", "assistant"].includes(m.role))
      .map((m) => ({ role: m.role, content: clip(m.content, 4000) }));
    const question = clip(body.question, 2000).trim();
    if (!question) return send(res, 400, { error: "Ask a question." });
    return send(res, 200, { text: await ask(ctx, question, history) });
  } catch (err) {
    return send(res, 500, { error: err.message || "Something went wrong." });
  }
}
