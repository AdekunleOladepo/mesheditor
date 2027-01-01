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
    signal: AbortSignal.timeout(options.timeoutMs || 30000)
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
  server.tool("mesheditor_list_tools", "Return a compact list of modeling tool names available in the connected Mesh Editor session.", {}, async () => {
    const r = await relay("/tools");
    const raw = Array.isArray(r?.tools) ? r.tools : Array.isArray(r?.result?.tools) ? r.result.tools : [];
    const names = raw.map((tool) => String(tool.name || "")).filter(Boolean).slice(0, 40);
    return { content: [{ type: "text", text: JSON.stringify({ count: raw.length, toolNames: names }) }] };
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
  server.tool("mesheditor_build_scene", "Create a group of objects in one sequential batch. Supply planJson as a JSON string containing an array of steps. Each step must have toolName and arguments, for example [{\"toolName\":\"modeler_create_primitive\",\"arguments\":{\"type\":\"sphere\",\"name\":\"Snowman_Body\",\"options\":{\"diameter\":1},\"position\":{\"x\":0,\"y\":0.5,\"z\":0},\"color\":\"#ffffff\"}}]. Stops at the first failed step.", {
    planJson: z.string().min(2)
  }, async ({ planJson }) => {
    let steps;
    try { steps = JSON.parse(planJson); }
    catch { throw new Error("planJson must contain valid JSON."); }
    if (!Array.isArray(steps) || steps.length < 1 || steps.length > 12) {
      throw new Error("planJson must contain between 1 and 12 modelling steps.");
    }
    const parsedSteps = steps.map((step, index) => {
      if (!step || typeof step !== "object" || Array.isArray(step) || typeof step.toolName !== "string" || !step.toolName.trim()) {
        throw new Error("Step " + (index + 1) + " needs a valid toolName.");
      }
      const args = step.arguments === undefined ? {} : step.arguments;
      if (!args || typeof args !== "object" || Array.isArray(args)) {
        throw new Error("Step " + (index + 1) + " arguments must be a JSON object.");
      }
      return { toolName: step.toolName.trim(), arguments: args };
    });
    const r = await relay("/command", { method: "POST", body: JSON.stringify({
      command: "execute_tool_batch", args: { steps: parsedSteps }
    }), timeoutMs: 90000 });
    return { content: [{ type: "text", text: JSON.stringify(r?.result ?? r, null, 2) }] };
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
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="theme-color" content="#090e18"><title>Mesh Editor Studio</title>
<style>
:root{color-scheme:dark;--bg:#090e18;--panel:#111a29;--panel2:#162235;--line:#26364d;--muted:#91a2ba;--text:#edf4ff;--blue:#5a9cff;--cyan:#61d6d0;--green:#62d7a2;--red:#ff7888}
*{box-sizing:border-box}body{margin:0;min-height:100dvh;background:radial-gradient(ellipse at 50% -20%,#1a3150 0%,transparent 55%),var(--bg);color:var(--text);font:15px/1.5 Inter,ui-sans-serif,system-ui,-apple-system,Segoe UI,sans-serif;display:flex;flex-direction:column}
header{position:sticky;top:0;z-index:5;background:#0b1320ed;backdrop-filter:blur(18px);border-bottom:1px solid var(--line);padding:13px 16px}
.head{width:min(920px,100%);margin:auto;display:flex;align-items:center;gap:12px}.brand{width:42px;height:42px;border-radius:14px;display:grid;place-items:center;background:linear-gradient(145deg,#397ee7,#23b8b5);box-shadow:0 8px 25px #2675d844;font-size:21px;font-weight:800}.brand span{filter:drop-shadow(0 1px 2px #123)}.brandcopy{min-width:0;flex:1}.brandcopy h1{font-size:16px;letter-spacing:.2px;margin:0;font-weight:750}.brandcopy p{margin:1px 0 0;color:var(--muted);font-size:12px}.connection{display:flex;align-items:center;gap:7px;border:1px solid var(--line);background:#111d2c;padding:7px 10px;border-radius:999px;font-size:11px;color:#b9c9dc;white-space:nowrap}.dot{width:7px;height:7px;border-radius:50%;background:#e0a64e;box-shadow:0 0 0 3px #e0a64e22}.connection.online .dot{background:var(--green);box-shadow:0 0 0 3px #62d7a222}.connection.offline .dot{background:var(--red);box-shadow:0 0 0 3px #ff788822}
main{width:min(920px,100%);margin:0 auto;flex:1;padding:24px 16px 28px;display:flex;flex-direction:column;gap:15px}.welcome{border:1px solid #29425f;background:linear-gradient(135deg,#15263b,#111b2a 65%);border-radius:20px;padding:19px;box-shadow:0 16px 40px #0002}.eyebrow{font-size:10px;letter-spacing:1.5px;text-transform:uppercase;color:#7fc9e9;font-weight:750}.welcome h2{font-size:22px;line-height:1.2;margin:8px 0}.welcome p{margin:0;color:#aebed2;font-size:13px;max-width:620px}.quick{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:9px;margin-top:17px}.quick button{min-height:66px;text-align:left;padding:11px 12px;background:#1b2d43;border:1px solid #314b69;border-radius:13px;color:#eaf3ff;cursor:pointer;font:inherit;font-size:12px;transition:.15s}.quick button:active{transform:scale(.98);background:#243d59}.quick b{display:block;font-size:13px;margin-bottom:2px}.quick span{color:#9fb2ca;font-size:11px}
#log{display:flex;flex-direction:column;gap:13px}.msgrow{display:flex;gap:9px;align-items:flex-end;max-width:92%}.msgrow.user{align-self:flex-end;flex-direction:row-reverse}.avatar{width:29px;height:29px;flex:0 0 29px;border-radius:10px;display:grid;place-items:center;background:#1d3853;color:#8ed7ef;font-size:12px;font-weight:800}.user .avatar{background:#244b83;color:#dceaff}.bubble{min-width:0;padding:12px 14px;border:1px solid var(--line);border-radius:16px 16px 16px 5px;background:var(--panel);white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.55;font-size:14px}.user .bubble{background:linear-gradient(135deg,#24558c,#1d426e);border-color:#376da4;border-radius:16px 16px 5px 16px}.meta{display:block;margin-top:6px;color:#8194ad;font-size:10px}.user .meta{text-align:right;color:#b8cde7}.typing{display:inline-flex;gap:5px;align-items:center;padding:5px 2px}.typing i{width:6px;height:6px;border-radius:50%;background:#80baff;animation:pulse 1s infinite ease-in-out}.typing i:nth-child(2){animation-delay:.15s}.typing i:nth-child(3){animation-delay:.3s}@keyframes pulse{0%,60%,100%{opacity:.35;transform:translateY(0)}30%{opacity:1;transform:translateY(-4px)}}
footer{position:sticky;bottom:0;z-index:5;background:#0b1320ed;backdrop-filter:blur(18px);border-top:1px solid var(--line);padding:12px 16px calc(12px + env(safe-area-inset-bottom))}.composer{width:min(920px,100%);margin:auto;border:1px solid #344963;background:#111c2b;border-radius:17px;padding:8px;display:flex;align-items:flex-end;gap:8px;box-shadow:0 12px 32px #0004}.composer:focus-within{border-color:#5797e8;box-shadow:0 0 0 3px #5797e822}.composer textarea{flex:1;min-width:0;resize:none;max-height:140px;min-height:42px;border:0;outline:0;background:transparent;color:var(--text);font:inherit;padding:9px 8px}.composer textarea::placeholder{color:#778ba5}.send{height:42px;min-width:72px;border:0;border-radius:12px;background:linear-gradient(135deg,#438df0,#2869ca);color:white;font-weight:750;font-size:13px;cursor:pointer}.send:disabled{opacity:.45;cursor:wait}.footnote{width:min(920px,100%);margin:7px auto 0;padding:0 4px;color:#72849c;font-size:10px;display:flex;justify-content:space-between}.footnote kbd{font:inherit;color:#a8bad0;background:#1a293c;border:1px solid #2d4059;border-radius:4px;padding:1px 4px}
@media(max-width:520px){header{padding:11px 12px}.head{gap:9px}.brand{width:38px;height:38px;border-radius:12px}.brandcopy h1{font-size:14px}.brandcopy p{font-size:10px}.connection{font-size:10px;padding:6px 8px}main{padding:17px 12px 20px}.welcome{padding:16px;border-radius:17px}.welcome h2{font-size:20px}.quick{gap:7px}.quick button{min-height:62px;padding:9px}.msgrow{max-width:100%}.avatar{width:26px;height:26px;flex-basis:26px}.bubble{font-size:13px;padding:11px 12px}footer{padding-left:10px;padding-right:10px}.send{min-width:62px}.footnote{font-size:9px}}
</style></head><body>
<header><div class="head"><div class="brand"><span>⬡</span></div><div class="brandcopy"><h1>Mesh Editor Studio</h1><p>AI modelling workspace</p></div><div id="connection" class="connection"><i class="dot"></i><span id="connectionText">Checking…</span></div></div></header>
<main><section class="welcome" id="welcome"><div class="eyebrow">Your 3D co-pilot</div><h2>What are we building today?</h2><p>Ask the AI to inspect your live scene, capture the viewport, or create and edit geometry. Keep Mesh Editor open with its relay showing Connected.</p><div class="quick">
<button type="button" data-prompt="Inspect my current scene and summarize the objects and their positions. Do not change anything."><b>◉ Inspect scene</b><span>Objects, positions and scene overview</span></button>
<button type="button" data-prompt="Capture the current Mesh Editor viewport and describe what is visible."><b>▣ Viewport snapshot</b><span>Look at the current model</span></button>
<button type="button" data-prompt="List the available modeling tools by category. Keep the list concise."><b>⌘ Modeling tools</b><span>See what the editor can do</span></button>
<button type="button" data-prompt="Help me plan a clean 3D model for my idea before making any changes."><b>✦ Plan a model</b><span>Discuss the design first</span></button>
</div></section><section id="log" aria-live="polite"></section></main>
<footer><form class="composer" id="form"><textarea id="prompt" rows="1" placeholder="Describe what you want to create or change…" required></textarea><button class="send" id="send" type="submit">Send ↗</button></form><div class="footnote"><span>AI can make changes to your live scene</span><span><kbd>Enter</kbd> send · <kbd>Shift + Enter</kbd> new line</span></div></footer>
<script>
const log=document.getElementById('log'),form=document.getElementById('form'),promptBox=document.getElementById('prompt'),send=document.getElementById('send'),connection=document.getElementById('connection'),connectionText=document.getElementById('connectionText'),welcome=document.getElementById('welcome');
function time(){return new Date().toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'});}
function add(text,who){const row=document.createElement('div');row.className='msgrow '+who;const av=document.createElement('div');av.className='avatar';av.textContent=who==='user'?'YOU':'AI';const bubble=document.createElement('div');bubble.className='bubble';bubble.textContent=text;const meta=document.createElement('span');meta.className='meta';meta.textContent=time();bubble.appendChild(meta);row.append(av,bubble);log.appendChild(row);row.scrollIntoView({behavior:'smooth',block:'end'});return row;}
function showTyping(){const row=document.createElement('div');row.className='msgrow';row.id='typing';const av=document.createElement('div');av.className='avatar';av.textContent='AI';const bubble=document.createElement('div');bubble.className='bubble';bubble.innerHTML='<span class="typing"><i></i><i></i><i></i></span> Working with your scene…';row.append(av,bubble);log.appendChild(row);row.scrollIntoView({behavior:'smooth',block:'end'});return row;}
async function checkStatus(){try{const r=await fetch('/chat-status',{cache:'no-store'});const x=await r.json();connection.className='connection '+(x.ready?'online':'offline');connectionText.textContent=x.ready?'AI ready':'AI not configured';}catch{connection.className='connection offline';connectionText.textContent='Service unavailable';}}
document.querySelectorAll('[data-prompt]').forEach(b=>b.addEventListener('click',()=>{promptBox.value=b.dataset.prompt;promptBox.focus();promptBox.dispatchEvent(new Event('input'));}));
promptBox.addEventListener('input',()=>{promptBox.style.height='auto';promptBox.style.height=Math.min(promptBox.scrollHeight,140)+'px';});
promptBox.addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();form.requestSubmit();}});
form.addEventListener('submit',async e=>{e.preventDefault();const message=promptBox.value.trim();if(!message||send.disabled)return;welcome.hidden=true;add(message,'user');promptBox.value='';promptBox.style.height='auto';send.disabled=true;send.textContent='…';const typing=showTyping();try{const r=await fetch('/chat',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({message})});const data=await r.json();typing.remove();if(!r.ok)throw new Error(data.error||'Request failed');add(data.reply||'The AI returned no text.','assistant');}catch(err){typing.remove();add('I could not complete that request. '+err.message,'assistant');}finally{send.disabled=false;send.textContent='Send ↗';promptBox.focus();}});
checkStatus();setInterval(checkStatus,30000);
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
          { role: "developer", content: `You are the user's FAST Mesh Editor modeling assistant. Prioritize speed and direct action. For simple requests such as "draw a ball", "create a cube", or "make a cylinder", call exactly ONE appropriate primitive/modeling tool with sensible defaults; do not inspect the scene first, do not take screenshots, do not plan aloud, do not research, and do not run verification unless the tool fails. For simple primitive requests, use modeler_create_primitive directly. For multi-part objects or assemblies (for example a snowman, robot, house, or furniture), plan the parts briefly and call mesheditor_build_scene ONCE with sequential steps; provide planJson as one compact JSON string containing an array of steps; each step has toolName and arguments with the primitive type, name, options, position and color; use modeler_create_primitive for each part and keep total steps at 12 or fewer. Do not call scene inspection first. Do not split a batch across separate tool calls. For complex requests, use at most 3 tool calls unless the user explicitly asks for detailed iterative refinement. Never call get_scene_info unless the user asks about the current scene or the requested edit genuinely depends on existing objects. Never call screenshots unless the user asks to see/inspect the viewport. Keep simple-task replies to one short sentence. Ask before destructive actions. Never claim success unless the tool result confirms it.` },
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
        stream: false,
        max_tool_calls: 3,
        parallel_tool_calls: false,
        max_output_tokens: 2000
      }),
      signal: AbortSignal.timeout(100000)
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
