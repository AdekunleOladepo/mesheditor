import type { MeshEditorAppHost } from './MeshEditorAppHost';

type RelayConfig = { url: string; token: string; enabled?: boolean };

const RELAY_CONFIG_KEY = 'mesheditor_remote_mcp';

export class MCPRelayService {
  private readonly app: MeshEditorAppHost;
  private bridgeBaseUrl: string | null = null;
  private clientId: string;
  private connected = false;
  private disposed = false;
  private streamController: AbortController | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectDelayMs = 4000;
  private lastStreamActivityAt = 0;
  private streamWatchdogTimer: ReturnType<typeof setInterval> | null = null;
  private config: RelayConfig = { url: '', token: '' };

  constructor(app: MeshEditorAppHost) {
    this.app = app;
    this.clientId = `mesheditor-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  }

  private setConnected(value: boolean, message?: string): void {
    this.connected = value;
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('mesheditor:remote-mcp-status', { detail: { connected: value, message } }));
    }
  }

  public isConnected(): boolean { return this.connected; }
  public getBridgeBaseUrl(): string | null { return this.bridgeBaseUrl; }

  public start(): void {
    if (this.disposed || typeof window === 'undefined') return;
    this.readConfig();
    window.addEventListener('mesheditor:remote-mcp-config', this.onConfigChanged as EventListener);
    // Mobile browsers often suspend long-lived SSE streams while backgrounded.
    // Re-probe automatically when the tab becomes active or network returns.
    window.addEventListener('online', this.onBrowserWake);
    window.addEventListener('pageshow', this.onBrowserWake);
    document.addEventListener('visibilitychange', this.onVisibilityChange);
    this.streamWatchdogTimer = setInterval(() => this.checkStreamHealth(), 20000);
    void this.tryConnect();
  }

  public dispose(): void {
    this.disposed = true;
    this.connected = false;
    if (typeof window !== 'undefined') {
      window.removeEventListener('mesheditor:remote-mcp-config', this.onConfigChanged as EventListener);
      window.removeEventListener('online', this.onBrowserWake);
      window.removeEventListener('pageshow', this.onBrowserWake);
      document.removeEventListener('visibilitychange', this.onVisibilityChange);
    }
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    if (this.streamWatchdogTimer) clearInterval(this.streamWatchdogTimer);
    this.streamWatchdogTimer = null;
    this.streamController?.abort();
    this.streamController = null;
  }

  private onBrowserWake = (): void => {
    if (this.disposed || this.config.enabled === false) return;
    const streamFresh = this.lastStreamActivityAt > 0 && Date.now() - this.lastStreamActivityAt < 65000;
    if (this.connected && this.streamController && !this.streamController.signal.aborted && streamFresh) return;
    this.reconnectDelayMs = 1000;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    this.streamController?.abort();
    this.streamController = null;
    void this.tryConnect();
  };

  private checkStreamHealth(): void {
    if (this.disposed || this.config.enabled === false || typeof document === 'undefined') return;
    if (document.visibilityState !== 'visible' || !this.streamController) return;
    if (this.lastStreamActivityAt > 0 && Date.now() - this.lastStreamActivityAt > 65000) {
      this.setConnected(false, 'Connection stalled · reconnecting…');
      this.streamController.abort();
    }
  }

  private onVisibilityChange = (): void => {
    if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
      this.onBrowserWake();
    }
  };

  private onConfigChanged = (event: CustomEvent<RelayConfig>): void => {
    this.config = {
      url: String(event.detail?.url || '').trim().replace(/\/+$/, ''),
      token: String(event.detail?.token || '').trim(),
      enabled: event.detail?.enabled !== false,
    };
    this.stopStream();
    this.reconnectDelayMs = 1000;
    void this.tryConnect();
  };

  private readConfig(): void {
    try {
      const raw = window.localStorage.getItem(RELAY_CONFIG_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        this.config = {
          url: String(parsed?.url || '').trim().replace(/\/+$/, ''),
          token: String(parsed?.token || '').trim(),
          enabled: parsed?.enabled !== false,
        };
      }
    } catch { /* ignore invalid saved settings */ }
  }

  private getCandidateBaseUrls(): string[] {
    if (this.config.enabled === false) return [];
    if (this.config.url) return [this.config.url];
    const urls: string[] = [];
    if (window.location?.origin && /^https?:/i.test(window.location.origin) &&
        /localhost|127\.0\.0\.1/i.test(window.location.hostname)) {
      urls.push(window.location.origin);
    }
    urls.push('http://localhost:8787');
    return Array.from(new Set(urls));
  }

  private headers(extra: Record<string, string> = {}): Record<string, string> {
    return {
      Accept: 'application/json',
      ...(this.config.token ? { Authorization: `Bearer ${this.config.token}` } : {}),
      ...extra,
    };
  }

  private async probeBridge(): Promise<string | null> {
    for (const base of this.getCandidateBaseUrls()) {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 5000);
        const res = await fetch(`${base}/api/mcp/status`, {
          method: 'GET', headers: this.headers(), signal: controller.signal,
        });
        clearTimeout(timer);
        if (res.ok) return base;
      } catch { /* try next candidate */ }
    }
    return null;
  }

  private scheduleReconnect(): void {
    if (this.disposed || this.reconnectTimer) return;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.tryConnect();
    }, this.reconnectDelayMs);
    this.reconnectDelayMs = Math.min(this.reconnectDelayMs * 1.5, 30000);
  }

  private stopStream(): void {
    this.setConnected(false, 'Disconnected');
    this.streamController?.abort();
    this.streamController = null;
    this.lastStreamActivityAt = 0;
    this.bridgeBaseUrl = null;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
  }

  private async tryConnect(): Promise<void> {
    if (this.disposed || this.streamController || this.config.enabled === false) return;
    this.setConnected(false, 'Connecting…');
    const base = await this.probeBridge();
    if (!base || this.disposed) {
      this.scheduleReconnect();
      return;
    }
    this.bridgeBaseUrl = base;
    this.reconnectDelayMs = 4000;
    const controller = new AbortController();
    this.streamController = controller;
    try {
      const response = await fetch(
        `${base}/api/mcp/relay/events?clientId=${encodeURIComponent(this.clientId)}`,
        { method: 'GET', headers: { ...this.headers(), Accept: 'text/event-stream' }, signal: controller.signal }
      );
      if (!response.ok || !response.body) {
        throw new Error(`Relay stream failed (${response.status}).`);
      }
      this.lastStreamActivityAt = Date.now();
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      while (!this.disposed && !controller.signal.aborted) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
        let boundary: number;
        while ((boundary = buffer.indexOf('\n\n')) >= 0) {
          const block = buffer.slice(0, boundary);
          buffer = buffer.slice(boundary + 2);
          this.handleSseBlock(block);
        }
      }
      if (!this.disposed && !controller.signal.aborted) throw new Error('Relay stream closed.');
    } catch {
      // Abort is expected when settings change or the app is disposed.
    } finally {
      if (this.streamController === controller) {
        this.streamController = null;
        this.setConnected(false, 'Connection lost · reconnecting…');
        this.scheduleReconnect();
      }
    }
  }

  private handleSseBlock(block: string): void {
    let eventName = 'message';
    const data: string[] = [];
    for (const line of block.split('\n')) {
      if (line.startsWith('event:')) eventName = line.slice(6).trim();
      else if (line.startsWith('data:')) data.push(line.slice(5).trimStart());
    }
    if (eventName === 'connected') {
      this.setConnected(true, 'Connected');
      void this.registerTools();
    } else if (eventName === 'command') {
      void this.handleCommandEvent({ data: data.join('\n') } as MessageEvent);
    }
  }

  private async registerTools(): Promise<void> {
    if (!this.bridgeBaseUrl || this.disposed) return;
    try {
      const aiAgent = this.app.service?.aiAgent;
      const openAiTools = aiAgent?.toolRegistry?.getOpenAITools?.() || [];
      const tools = openAiTools.map((t: any) => ({
        name: t?.function?.name || '',
        description: t?.function?.description || '',
        inputSchema: t?.function?.parameters || { type: 'object', properties: {} },
      })).filter((t: any) => Boolean(t.name));
      await fetch(`${this.bridgeBaseUrl}/api/mcp/relay/register`, {
        method: 'POST',
        headers: this.headers({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          clientId: this.clientId,
          title: typeof document !== 'undefined' ? document.title || 'Mesh Editor' : 'Mesh Editor',
          tools,
        }),
      });
    } catch { /* re-register after reconnect */ }
  }

  private async handleCommandEvent(ev: MessageEvent): Promise<void> {
    let payload: { requestId?: string; command?: string; args?: any };
    try { payload = JSON.parse(ev.data || '{}'); } catch { return; }
    const requestId = payload?.requestId;
    const command = String(payload?.command || '').trim();
    const args = payload?.args || {};
    if (!requestId || !command) return;
    try {
      const result = await this.executeRelayCommand(command, args);
      await this.postCommandResult(requestId, { ok: true, result });
    } catch (err: any) {
      await this.postCommandResult(requestId, { ok: false, error: err?.message || String(err) });
    }
  }

  private async executeRelayCommand(command: string, args: any): Promise<any> {
    const service = this.app.service;
    const aiAgent = service?.aiAgent;
    if (!service || !aiAgent) throw new Error('Mesh Editor service is not initialized.');
    if (command === 'get_scene_info') {
      // Keep remote inspection predictable and cheap. The full AI scene summary
      // performs geometry diagnostics and can stall on large scenes; remote
      // callers only need a compact inventory to understand the current scene.
      const scene = service.getScene?.() || service.scene;
      const meshes = (scene?.meshes || [])
        .filter((mesh: any) => mesh && !mesh.isDisposed?.() && !service.isEditorHelper?.(mesh))
        .slice(0, 80)
        .map((mesh: any) => {
          let vertices = 0;
          let triangles = 0;
          try {
            vertices = mesh.getTotalVertices?.() || 0;
            triangles = Math.floor((mesh.getTotalIndices?.() || 0) / 3);
          } catch { /* skip unavailable geometry stats */ }
          return {
            name: mesh.name || mesh.id || 'Unnamed mesh',
            type: mesh.getClassName?.() || 'Mesh',
            position: {
              x: Number(mesh.position?.x?.toFixed?.(3) ?? 0),
              y: Number(mesh.position?.y?.toFixed?.(3) ?? 0),
              z: Number(mesh.position?.z?.toFixed?.(3) ?? 0),
            },
            vertices,
            triangles,
            material: mesh.material?.name || null,
          };
        });
      return {
        summaryMode: 'fast',
        totalMeshes: meshes.length,
        truncated: (scene?.meshes || []).filter((mesh: any) => mesh && !mesh.isDisposed?.() && !service.isEditorHelper?.(mesh)).length > meshes.length,
        selectedMesh: null,
        meshes,
        note: 'Fast inventory only; expensive topology and Z-fighting diagnostics were intentionally skipped.',
      };
    }
    if (command === 'capture_viewport_screenshot') {
      const scene = service.getScene?.();
      scene?.render();
      const dataUrl = aiAgent.captureViewportDataUrl?.();
      if (!dataUrl) throw new Error('Failed to capture viewport screenshot.');
      return { mimeType: 'image/png', dataUrl };
    }
    if (command === 'undo') {
      service.undo?.(); this.refreshEditorUI(); return { status: 'ok', action: 'undo' };
    }
    if (command === 'redo') {
      service.redo?.(); this.refreshEditorUI(); return { status: 'ok', action: 'redo' };
    }
    if (command === 'execute_tool_batch') {
      const steps = Array.isArray(args?.steps) ? args.steps : [];
      if (steps.length < 1 || steps.length > 12) {
        throw new Error('A modelling batch must contain between 1 and 12 steps.');
      }
      const results: Array<{ index: number; toolName: string; ok: boolean; output?: any; error?: string }> = [];
      for (let index = 0; index < steps.length; index += 1) {
        const step = steps[index] || {};
        const toolName = String(step.toolName || '').trim();
        if (!toolName || !aiAgent.toolRegistry?.has(toolName)) {
          results.push({ index, toolName: toolName || 'unknown', ok: false, error: 'Tool is not registered in this editor session.' });
          break;
        }
        if (typeof aiAgent.isToolEnabled === 'function' && !aiAgent.isToolEnabled(toolName)) {
          results.push({ index, toolName, ok: false, error: 'This tool is disabled by the current AI tool settings or pipeline. Enable it in Mesh Editor AI settings and reconnect.' });
          break;
        }
        try {
          const output = await aiAgent.executeToolCall(toolName, step.arguments || {});
          results.push({ index, toolName, ok: true, output });
        } catch (err: any) {
          results.push({ index, toolName, ok: false, error: err?.message || String(err) });
          break;
        }
      }
      this.refreshEditorUI();
      return {
        status: results.every((item) => item.ok) ? 'ok' : 'partial',
        completed: results.filter((item) => item.ok).length,
        requested: steps.length,
        results,
      };
    }
    if (command === 'execute_tool') {
      const toolName = String(args?.toolName || args?.name || '').trim();
      const toolArgs = args?.arguments ?? args?.args ?? {};
      if (!toolName) throw new Error('Missing "toolName" for execute_tool.');
      if (!aiAgent.toolRegistry?.has(toolName)) throw new Error(`Tool "${toolName}" is not registered in this editor session.`);
      if (typeof aiAgent.isToolEnabled === 'function' && !aiAgent.isToolEnabled(toolName)) {
        throw new Error(`Tool "${toolName}" is disabled by the current AI tool settings or pipeline. Enable it in Mesh Editor AI settings and reconnect.`);
      }
      const rawOutput = await aiAgent.executeToolCall(toolName, toolArgs);
      this.refreshEditorUI();
      return { toolName, output: rawOutput };
    }
    if (aiAgent.toolRegistry?.has(command)) {
      if (typeof aiAgent.isToolEnabled === 'function' && !aiAgent.isToolEnabled(command)) {
        throw new Error(`Tool "${command}" is disabled by the current AI tool settings or pipeline. Enable it in Mesh Editor AI settings and reconnect.`);
      }
      const rawOutput = await aiAgent.executeToolCall(command, args);
      this.refreshEditorUI();
      return { toolName: command, output: rawOutput };
    }
    throw new Error(`Unknown Mesh Editor relay command: "${command}"`);
  }

  private refreshEditorUI(): void {
    try {
      const anyApp = this.app as any;
      anyApp.updateOutliner?.();
      anyApp.updatePropertiesUI?.();
      anyApp.service?.getScene?.()?.render();
    } catch { /* ignore UI refresh issues */ }
  }

  private async postCommandResult(
    requestId: string,
    payload: { ok: boolean; result?: any; error?: string }
  ): Promise<void> {
    if (!this.bridgeBaseUrl) return;
    try {
      await fetch(`${this.bridgeBaseUrl}/api/mcp/relay/result`, {
        method: 'POST',
        headers: this.headers({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ requestId, ...payload }),
      });
    } catch { /* ignore */ }
  }
}
