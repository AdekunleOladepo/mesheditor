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
    const r = await fetch(`${MESHEDITOR_URL}/api/mcp/status`, { headers: { authorization: `Bearer ${MESHEDITOR_RELAY_TOKEN}` }, signal: AbortSignal.timeout(30000) });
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
  server.tool("mesheditor_list_tools", "List available Mesh Editor modeling tools. Returns a compact catalogue of tool names and short descriptions; use mesheditor_call_tool with a suitable tool name and arguments to execute one.", {}, async () => {
    const r = await relay("/tools");
    const raw = Array.isArray(r?.tools) ? r.tools : Array.isArray(r?.result?.tools) ? r.result.tools : [];
    const compact = raw.slice(0, 100).map((tool) => ({
      name: String(tool.name || ""),
      description: String(tool.description || "").slice(0, 180)
    })).filter((tool) => tool.name);
    return { content: [{ type: "text", text: JSON.stringify({ count: raw.length, tools: compact }, null, 2) }] };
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


const CHAT_HTML = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Mesh Editor AI</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#101318;color:#edf1f7;font:16px system-ui,sans-serif;min-height:100vh;display:flex;flex-direction:column}
header{padding:16px;border-bottom:1px solid #303744;background:#171c24}h1{font-size:20px;margin:0 0 4px}small{color:#aab4c3}
#log{flex:1;width:min(900px,100%);margin:auto;padding:18px;display:flex;flex-direction:column;gap:12px}
.msg{padding:12px 14px;border-radius:12px;white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.45}.user{background:#25364c;align-self:flex-end;max-width:90%}.ai{background:#1c242e;align-self:stretch}
footer{position:sticky;bottom:0;background:#171c24;border-top:1px solid #303744;padding:12px}
form{width:min(900px,100%);margin:auto;display:flex;gap:8px}textarea{flex:1;resize:vertical;min-height:48px;max-height:160px;background:#0d1117;color:#fff;border:1px solid #465264;border-radius:10px;padding:12px;font:inherit}
button{background:#3679d8;color:white;border:0;border-radius:10px;padding:0 18px;font-weight:600}button:disabled{opacity:.5}
#status{width:min(900px,100%);margin:8px auto 0;color:#aab4c3;font-size:13px;padding:0 2px}
</style></head><body>
<header><h1>Mesh Editor AI</h1><small>Describe changes to your connected 3D scene. Keep Mesh Editor open and connected.</small></header>
<main id="log"><div class="msg ai">Ready. I can inspect your scene, capture the viewport, and use the modeling tools registered by Mesh Editor. Tell me what you'd like to do.</div></main>
<div id="status">Checking AI service…</div>
<footer><form id="form"><textarea id="prompt" placeholder="e.g. Create a red sphere above the ground plane…" required></textarea><button id="send">Send</button></form></footer>
<script>
const log=document.getElementById('log'),form=document.getElementById('form'),promptBox=document.getElementById('prompt'),send=document.getElementById('send'),statusBox=document.getElementById('status');
function add(text,cls){const d=document.createElement('div');d.className='msg '+cls;d.textContent=text;log.appendChild(d);d.scrollIntoView({behavior:'smooth',block:'end'});}
fetch('/chat-status').then(r=>r.json()).then(x=>statusBox.textContent=x.ready?'AI service ready':'Add GROQ_API_KEY in Render environment variables to enable AI.').catch(()=>statusBox.textContent='Could not check service status.');
form.addEventListener('submit',async e=>{e.preventDefault();const message=promptBox.value.trim();if(!message)return;add(message,'user');promptBox.value='';send.disabled=true;statusBox.textContent='Thinking and using Mesh Editor tools if needed…';try{const r=await fetch('/chat',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({message})});const data=await r.json();if(!r.ok)throw new Error(data.error||'Request failed');add(data.reply||'The AI returned no text.','ai');statusBox.textContent='Ready';}catch(err){add('Error: '+err.message,'ai');statusBox.textContent='Request failed';}finally{send.disabled=false;promptBox.focus();}});
</script></body></html>`;
app.get("/", (_req, res) => res.type("html").send(CHAT_HTML));
app.get("/chat-status", (_req, res) => res.json({ ready: Boolean(process.env.GROQ_API_KEY) }));
app.get("/connection-check", async (_req, res) => {
  const check = async (label, url) => {
    try {
      const response = await fetch(url, {
        headers: { authorization: `Bearer ${MESHEDITOR_RELAY_TOKEN}` },
        signal: AbortSignal.timeout(10000)
      });
      const data = await response.json().catch(() => ({}));
      return {
        label,
        httpStatus: response.status,
        ok: response.ok && data.ok !== false,
        details: data
      };
    } catch (error) {
      return {
        label,
        ok: false,
        error: error?.name === "TimeoutError" ? "Timed out" : error.message,
        cause: error?.cause?.message || null,
        causeCode: error?.cause?.code || null
      };
    }
  };
  const [status, tools] = await Promise.all([
    check("editor_status", `${MESHEDITOR_URL}/api/mcp/status`),
    check("registered_tools", `${MESHEDITOR_URL}/api/mcp/relay/tools`)
  ]);
  res.json({
    adapter: "online",
    editorTargetHost: (() => { try { return new URL(MESHEDITOR_URL).host; } catch { return "invalid MESHEDITOR_URL"; } })(),
    groqConfigured: Boolean(process.env.GROQ_API_KEY),
    editorStatus: status,
    registeredTools: tools
  });
});
app.post("/chat", async (req, res) => {
  try {
    const groqKey = process.env.GROQ_API_KEY || "";
    if (!groqKey) return res.status(503).json({ error: "AI is not configured yet. Add GROQ_API_KEY to the adapter service environment variables in Render." });
    const message = String(req.body?.message || "").trim();
    if (!message || message.length > 12000) return res.status(400).json({ error: "Enter a message up to 12,000 characters." });
    const serverUrl = `https://${req.get("host")}/mcp`;
    const response = await fetch("https://api.groq.com/openai/v1/responses", {
      method: "POST",
      headers: { "authorization": `Bearer ${groqKey}`, "content-type": "application/json" },
      body: JSON.stringify({
        model: "openai/gpt-oss-120b",
        input: [
          { role: "developer", content: "You are the user's Mesh Editor modeling assistant. Use the connected Mesh Editor MCP tools to inspect and modify the live 3D scene when requested. Before making destructive or irreversible changes, explain the action and ask the user to confirm. Prefer registered modeling tools over custom code. Never claim an action succeeded unless the tool result confirms it. Keep responses concise." },
          { role: "user", content: message }
        ],
        tools: [{
          type: "mcp",
          server_label: "mesheditor",
          server_description: "Inspect and control the user's currently connected Mesh Editor 3D scene. Can read scene information, capture viewport screenshots, and execute registered modeling tools.",
          server_url: serverUrl,
          headers: { "Authorization": `Bearer ${MCP_TOKEN}` },
          require_approval: "never"
        }],
        stream: false
      }),
      signal: AbortSignal.timeout(120000)
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      console.error("Groq API error:", response.status, JSON.stringify(data).slice(0, 2000));
      return res.status(502).json({ error: data?.error?.message || `Groq API returned HTTP ${response.status}` });
    }
    const reply = (data.output || []).filter(x => x.type === "message").flatMap(x => x.content || []).filter(x => x.type === "output_text").map(x => x.text).join("\\n").trim();
    return res.json({ reply: reply || "The request completed, but the model returned no text. Check the tool activity in the Groq response logs." });
  } catch (err) {
    console.error("Chat request failed:", err);
    return res.status(500).json({ error: err?.name === "TimeoutError" ? "The request timed out. Check that Mesh Editor is connected and try again." : "The AI request failed. Check the adapter logs." });
  }
});
