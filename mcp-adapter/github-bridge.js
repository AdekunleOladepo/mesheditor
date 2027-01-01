import express from "express";
import { timingSafeEqual } from "node:crypto";
const router = express.Router();
const raw = String(process.env.MESHEDITOR_URL || "").trim();
const editor = (raw && !/^https?:\/\//i.test(raw) ? "https://" + raw : raw).replace(/\/+$/, "");
const relayToken = process.env.MESHEDITOR_RELAY_TOKEN || "";
const bridgeToken = process.env.BRIDGE_TOKEN || "";
function authorized(req) {
  const supplied = String(req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  if (!bridgeToken || supplied.length !== bridgeToken.length) return false;
  try { return timingSafeEqual(Buffer.from(supplied), Buffer.from(bridgeToken)); } catch { return false; }
}
async function relay(path, options = {}) {
  const response = await fetch(editor + "/api/mcp/relay" + path, { ...options, headers: { "content-type": "application/json", authorization: "Bearer " + relayToken, ...(options.headers || {}) }, signal: AbortSignal.timeout(options.timeoutMs || 90000) });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || body.ok === false) throw new Error(body.error || "Mesh Editor returned HTTP " + response.status);
  return body;
}
router.use((req, res, next) => authorized(req) ? next() : res.status(401).json({ ok: false, error: "Unauthorized" }));
router.get("/status", async (_req, res) => {
  try { const r = await fetch(editor + "/api/mcp/status", { headers: { authorization: "Bearer " + relayToken }, signal: AbortSignal.timeout(15000) }); const data = await r.json().catch(() => ({})); res.status(r.ok ? 200 : 503).json({ ok: r.ok && data.ok !== false, editor: data }); }
  catch (e) { res.status(503).json({ ok: false, error: e.message }); }
});
router.post("/execute", async (req, res) => {
  try {
    const command = String(req.body?.command || "").trim();
    const args = req.body?.args && typeof req.body.args === "object" ? req.body.args : {};
    let result;
    if (command === "get_scene_info" || command === "capture_viewport_screenshot") result = await relay("/command", { method: "POST", body: JSON.stringify({ command, args: {} }) });
    else if (command === "list_tools") result = await relay("/tools");
    else if (command === "execute_tool") { const toolName = String(args.toolName || "").trim(); if (!toolName) return res.status(400).json({ ok: false, error: "Missing args.toolName." }); result = await relay("/command", { method: "POST", body: JSON.stringify({ command, args: { toolName, arguments: args.arguments || {} } }) }); }
    else if (command === "execute_tool_batch") { if (!Array.isArray(args.steps) || args.steps.length < 1 || args.steps.length > 12) return res.status(400).json({ ok: false, error: "Batch must contain 1–12 steps." }); result = await relay("/command", { method: "POST", body: JSON.stringify({ command, args: { steps: args.steps } }), timeoutMs: 120000 }); }
    else return res.status(400).json({ ok: false, error: "Unsupported command." });
    const value = result.result ?? result;
    if (command === "capture_viewport_screenshot" && value?.dataUrl) return res.json({ ok: true, result: { mimeType: value.mimeType || "image/png", screenshotCaptured: true, note: "Image data omitted from GitHub comment transport." } });
    res.json({ ok: true, result: value });
  } catch (e) { res.status(502).json({ ok: false, error: e.message || String(e) }); }
});
export default router;