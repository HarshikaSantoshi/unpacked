// Writes the Guide or the Backtrace from a code bundle.
import { readBody, send, rateLimited, DAY } from "./_lib.js";
import { writeDoc, MAX_BUNDLE_CHARS, MAX_CHAT_CHARS } from "../cli/core.js";

export default async function handler(req, res) {
  if (req.method !== "POST") return send(res, 405, { error: "Use POST." });
  try {
    const { kind, bundle, chat, projectName } = await readBody(req);
    if (!["guide", "backtrace"].includes(kind)) return send(res, 400, { error: "Unknown doc type." });
    if (!bundle || typeof bundle !== "string") return send(res, 400, { error: "Missing code." });
    // Each unpack writes two docs, so 6 docs a day = 3 projects per person.
    if (rateLimited(req, "doc", { limit: 6, windowMs: DAY })) {
      return send(res, 429, { error: "You've unpacked 3 projects today. Come back tomorrow, or run npx unpacked-cli with your own key for unlimited use." });
    }
    const markdown = await writeDoc(kind, {
      bundle: bundle.slice(0, MAX_BUNDLE_CHARS + 20_000),
      chat: typeof chat === "string" ? chat.slice(0, MAX_CHAT_CHARS) : "",
      projectName: String(projectName || "this project").slice(0, 80),
    });
    return send(res, 200, { markdown });
  } catch (err) {
    return send(res, 500, { error: err.message || "Something went wrong." });
  }
}
