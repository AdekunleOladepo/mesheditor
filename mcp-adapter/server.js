import express from "express";
import { randomUUID } from "node:crypto";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";

const PORT = Number(process.env.PORT || 10000);
const MESHEDITOR_URL_RAW = String(process.env.MESHEDITOR_URL || "").trim();
const MESHEDITOR_URL = (MESHEDITOR_URL_RAW && !MESHEDITOR_URL_RAW.startsWith("http://") && !MESHEDITOR_URL_RAW.startsWith("https://") ? `https://${MESHEDITOR_URL_RAW}` : MESHEDITOR_URL_RAW).replace(/\/+$/, "");
const MCP_TOKEN = process.env.MCP_TOKEN || "";
const MESHEDITOR_RELAY_TOKEN = process.env.MESHEDITOR_RELAY_TOKEN || "";
if (!MESHEDITOR_URL || !MCP_TOKEN || !MESHEDITOR_RELAY_TOKEN) {
  console.error("Missing required MESHEDITOR_URL, MCP_TOKEN, or MESHEDITOR_RELAY_TOKEN environment variable.");
  process.exit(1);
}
const app = express();
app.use(express.json({ limit: "1mb" }));

function authorized(req) {
  const header = req.headers.authorization || "";
  return header === `Bearer ${MCP_TOKEN}`;
}
app.get("/health", (_req, res) => res.json({ ok: true, service: "mesheditor-mcp-adapter" }));
app.use("/mcp", (req, res, next) => {
  if (!authorized(req)) return res.status(401).json({ error: "Unauthorized" });
  next();
});

async function relay(path, options = {}) {
  const response = await fetch(`${MESHEDITOR_URL}/api/mcp/relay${path}`, {
    ...options,
    headers: { "content-type": "application/json", authorization: `Bearer ${MESHEDITOR_RELAY_TOKEN}`, ...(options.headers || {}) },
    signal: AbortSignal.timeout(125000)
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || body.ok === false) {
    throw new Error(body.error || `Mesh Editor relay returned HTTP ${response.status}`);
  }
  return body;
}

async function makeServer() {
  const server = new McpServer({ name: "mesheditor-remote", version: "1.0.0" });
  server.tool("mesheditor_status", "Check whether a Mesh Editor browser session is connected and list its registered tools.", {}, async () => {
    const r = await fetch(`${MESHEDITOR_URL}/api/mcp/status`, { headers: { authorization: `Bearer ${MESHEDITOR_RELAY_TOKEN}` }, signal: AbortSignal.timeout(10000) });
    const data = await r.json();
    return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
  });
  server.tool("mesheditor_get_scene_info", "Inspect the current live 3D scene.", {}, async () => {
    const r = await relay("/command", { method: "POST", body: JSON.stringify({ command: "get_scene_info", args: {} }) });
    return { content: [{ type: "text", text: JSON.stringify(r.result, null, 2) }] };
  });
  server.tool("mesheditor_capture_screenshot", "Capture the current Mesh Editor viewport as a screenshot.", {}, async () => {
    const r = await relay("/command", { method: "POST", body: JSON.stringify({ command: "capture_viewport_screenshot", args: {} }) });
    const dataUrl = String(r?.result?.dataUrl || "");
    const match = /^data:image\/png;base64,(.+)$/.exec(dataUrl);
    if (!match) throw new Error("Editor did not return a PNG screenshot.");
    return { content: [{ type: "image", data: match[1], mimeType: "image/png" }] };
  });
  server.tool("mesheditor_list_tools", "List the modeling tools registered by the connected Mesh Editor session.", {}, async () => {
    const r = await relay("/tools");
    return { content: [{ type: "text", text: JSON.stringify(r, null, 2) }] };
  });
  server.tool("mesheditor_call_tool", "Execute a registered Mesh Editor modeling tool. Use the exact toolName and its schema from mesheditor_list_tools.", {
    toolName: z.string().min(1),
    arguments: z.record(z.string(), z.unknown()).optional()
  }, async ({ toolName, arguments: args = {} }) => {
    const r = await relay("/command", { method: "POST", body: JSON.stringify({
      command: "execute_tool", args: { toolName, arguments: args }
    }) });
    return { content: [{ type: "text", text: JSON.stringify(r?.result?.output ?? r.result, null, 2) }] };
  });
  server.tool("mesheditor_execute_babylon_code", "Execute custom Babylon.js code in the connected Mesh Editor viewport. Only use code needed for the user's requested modeling task.", {
    code: z.string().min(1)
  }, async ({ code }) => {
    const r = await relay("/command", { method: "POST", body: JSON.stringify({
      command: "execute_tool", args: { toolName: "modeler_execute_babylon_code", arguments: { code } }
    }) });
    return { content: [{ type: "text", text: JSON.stringify(r?.result?.output ?? r.result, null, 2) }] };
  });
  return server;
}

const sessions = new Map();
app.post("/mcp", async (req, res) => {
  try {
    const existingId = req.headers["mcp-session-id"];
    if (existingId) {
      const existing = sessions.get(existingId);
      if (!existing) return res.status(404).json({ error: "Unknown MCP session" });
      await existing.handleRequest(req, res, req.body);
      return;
    }
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: () => randomUUID(),
      onsessioninitialized: id => sessions.set(id, transport)
    });
    const server = await makeServer();
    transport.onclose = () => {
      if (transport.sessionId) sessions.delete(transport.sessionId);
    };
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (err) {
    console.error("MCP request failed:", err);
    if (!res.headersSent) res.status(500).json({ error: "MCP request failed" });
  }
});
app.get("/mcp", async (req, res) => {
  const id = req.headers["mcp-session-id"];
  const transport = sessions.get(id);
  if (!transport) return res.status(400).json({ error: "Unknown MCP session" });
  await transport.handleRequest(req, res);
});
app.delete("/mcp", async (req, res) => {
  const id = req.headers["mcp-session-id"];
  const transport = sessions.get(id);
  if (!transport) return res.status(404).end();
  await transport.handleRequest(req, res);
});

app.listen(PORT, "0.0.0.0", () => console.log(`Mesh Editor MCP adapter listening on ${PORT}`));
