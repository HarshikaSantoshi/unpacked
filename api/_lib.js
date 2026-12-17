// Helpers for the API routes. Files starting with "_" are not routes on Vercel.

export async function readBody(req, limit = 1_500_000) {
  if (req.body && typeof req.body === "object") return req.body;
  if (typeof req.body === "string") return JSON.parse(req.body || "{}");
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > limit) throw new Error("Request too large.");
    chunks.push(c);
  }
  return JSON.parse(Buffer.concat(chunks).toString() || "{}");
}

export function send(res, status, payload) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify(payload));
}

// Best-effort limits per IP. Serverless instances don't share memory, so this
// slows casual abuse; the hard backstop is the workspace spend limit in Anthropic's console.
const buckets = new Map();
export function rateLimited(req, name, { limit, windowMs }) {
  const ip = String(req.headers["x-forwarded-for"] || req.socket?.remoteAddress || "unknown").split(",")[0].trim();
  const key = `${name}:${ip}`;
  const now = Date.now();
  const recent = (buckets.get(key) || []).filter((t) => now - t < windowMs);
  if (recent.length >= limit) return true;
  recent.push(now);
  buckets.set(key, recent);
  if (buckets.size > 10000) buckets.clear();
  return false;
}

export const HOUR = 60 * 60 * 1000;
export const DAY = 24 * HOUR;
