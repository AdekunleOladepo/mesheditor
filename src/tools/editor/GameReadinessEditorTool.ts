import { AbstractEditorTool } from './AbstractEditorTool';
import {
  AIGameReadinessCritique,
  analyzeGameReadiness,
  applyAllSafeGameReadinessFixes,
  applyGameReadinessAutoFix,
  GameReadinessProfileId,
  GameReadinessReport,
  ReadinessAutoFixId,
  runAIGameReadinessReview,
} from '../../gameReadiness';

/**
 * AI Game-Readiness Review & Auto-Fix Editor Tool.
 *
 * Combines instant deterministic game-engine preflight checks (triangle budgets, draw calls,
 * texture VRAM, UV coverage, pivot grounding, negative scaling, degenerate/non-manifold topology,
 * normals, Z-fighting) with 1-click Auto-Fixes and multimodal AI Visual & Technical Art Critique.
 */
export class GameReadinessEditorTool extends AbstractEditorTool {
  public readonly name = 'game_readiness';
  public readonly dialogId = 'dialog-game-readiness';
  public readonly triggerButtonId = 'btnToggleGameReadiness';
  public readonly menuId = 'menuTools';
  public readonly menuLabel = 'AI Game-Readiness Review';
  public readonly category = 'Generic';
  public readonly icon = 'shield-check';
  public readonly order = 9.5;
  public readonly defaultOpen = true;
  public readonly isExclusive3DTool = false;

  public readonly description =
    'Audit 3D assets against game-engine budgets (Mobile/WebGL, Unity/Godot, PC/Console, VR, UGC), apply 1-click Auto-Fixes, and run multimodal AI Visual Critique.';

  public readonly helpText = `
<h4><i class="app-icon" data-lucide="shield-check"></i> Overview</h4>
<p>The <strong>AI Game-Readiness Review</strong> inspects your 3D scene for common game-engine bottlenecks and geometry errors, giving you a <strong>0–100 Readiness Score</strong> with 1-click automated fixes and optional AI visual critique.</p>

<h4><i class="app-icon" data-lucide="wrench"></i> Automated Checks &amp; 1-Click Fixes</h4>
<ul>
  <li><strong>Triangle &amp; Draw-Call Budgets:</strong> Compare scene counts against Mobile/WebGL, Unity/Godot, PC/Console, VR/WebXR, or UGC profiles, with 1-click QEM decimation and same-material mesh batching.</li>
  <li><strong>Textures &amp; GPU VRAM:</strong> Flags oversized or non-power-of-two textures and optimizes them to WebP at your target resolution.</li>
  <li><strong>Topology, UVs &amp; Transforms:</strong> Detects missing UVs, negative scaling, degenerate faces, non-manifold edges, bad normals, Z-fighting overlaps, and ungrounded pivots.</li>
  <li><strong>AI Visual Critique:</strong> Sends a 4-angle + wireframe render alongside the audit metrics to your configured AI model for silhouette, proportion, and engine-specific advice — complete with 1-click <em>Fix with AI Agent</em> buttons.</li>
</ul>
`.trim();

  private appRef: any = null;
  private isBound = false;
  private profileId: GameReadinessProfileId = 'indie_pc';
  private lastReport: GameReadinessReport | null = null;
  private lastCritique: AIGameReadinessCritique | null = null;
  private aiAbortController: AbortController | null = null;

  public onOpen(app: any): void {
    this.appRef = app;
    this.ensureBound(app);
    this.runAudit(app);
    app.refreshIcons?.(this.getEl(app, this.dialogId) || undefined);
  }

  public onMaximize(app: any): void {
    this.appRef = app;
    this.ensureBound(app);
    this.runAudit(app);
  }

  public onUpdateUI(app: any): void {
    this.appRef = app;
    if (this.isActive(app)) {
      this.runAudit(app, { checkZFighting: false });
    }
  }

  public isActive(app: any): boolean {
    const dlg = this.getEl(app, this.dialogId);
    return !!(dlg && dlg.style.display !== 'none');
  }

  /** Exposed for testing and SDK access */
  public getLastReport(): GameReadinessReport | null {
    return this.lastReport;
  }

  public getLastCritique(): AIGameReadinessCritique | null {
    return this.lastCritique;
  }

  public setProfile(app: any, profileId: GameReadinessProfileId): GameReadinessReport {
    this.profileId = profileId;
    const sel = this.getEl<HTMLSelectElement>(app, 'gameReadinessProfileSelect');
    if (sel) sel.value = profileId;
    return this.runAudit(app);
  }

  public runAudit(
    app: any,
    options: { checkZFighting?: boolean } = {}
  ): GameReadinessReport {
    this.appRef = app;
    this.ensureBound(app);
    const report = analyzeGameReadiness(app.service, this.profileId, options);
    this.lastReport = report;
    this.renderReport(app, report);
    return report;
  }

  private getEl<T extends HTMLElement = HTMLElement>(app: any, id: string): T | null {
    if (typeof app?.getElement === 'function') {
      const found = app.getElement(id) as T | null;
      if (found) return found;
    }
    if (typeof document !== 'undefined') {
      return document.getElementById(id) as T | null;
    }
    return null;
  }

  private ensureBound(app: any): void {
    if (this.isBound) return;
    const dialog = this.getEl(app, this.dialogId);
    if (!dialog) return;
    this.isBound = true;

    const profileSelect = this.getEl<HTMLSelectElement>(app, 'gameReadinessProfileSelect');
    profileSelect?.addEventListener('change', () => {
      this.profileId = (profileSelect.value as GameReadinessProfileId) || 'indie_pc';
      this.runAudit(app);
    });

    this.getEl(app, 'btnGameReadinessRefresh')?.addEventListener('click', () => {
      this.runAudit(app, { checkZFighting: true });
      app.showToast?.('Game-Readiness audit updated.', 'info');
    });

    this.getEl(app, 'btnGameReadinessFixAll')?.addEventListener('click', async () => {
      const report = this.lastReport || this.runAudit(app);
      const results = await applyAllSafeGameReadinessFixes(app.service, report);
      app.updateOutliner?.();
      app.updateMeshGUI?.();
      app.updateMaterialGUI?.();
      app.updateSceneGUI?.();
      this.runAudit(app, { checkZFighting: true });
      if (results.length > 0) {
        app.showToast?.(`Applied ${results.length} automated game-readiness fix(es).`, 'success');
      } else {
        app.showToast?.('No safe automated fixes were needed.', 'info');
      }
    });

    this.getEl(app, 'btnGameReadinessAIReview')?.addEventListener('click', () => {
      void this.handleRunAIReview(app);
    });

    this.getEl(app, 'btnGameReadinessStopAI')?.addEventListener('click', () => {
      this.aiAbortController?.abort();
      this.aiAbortController = null;
      this.syncAIRunningUI(app, false);
    });
  }

  private async handleRunAIReview(app: any): Promise<void> {
    const report = this.runAudit(app, { checkZFighting: true });
    if (report.stats.meshCount === 0) {
      app.showToast?.('Add or import a 3D model before running AI Visual Review.', 'warning');
      return;
    }

    this.aiAbortController?.abort();
    const controller = new AbortController();
    this.aiAbortController = controller;
    this.syncAIRunningUI(app, true);

    const useVision =
      this.getEl<HTMLInputElement>(app, 'gameReadinessUseVisionCheck')?.checked !== false;
    const notes = this.getEl<HTMLInputElement>(app, 'gameReadinessNotesInput')?.value || '';

    try {
      const critique = await runAIGameReadinessReview(app, report, {
        includeVision: useVision,
        customNotes: notes,
        signal: controller.signal,
      });
      this.lastCritique = critique;
      this.renderAICritique(app, critique);
      app.showToast?.('AI Game-Readiness review complete.', 'success');
    } catch (err: any) {
      if (err?.name === 'AbortError') return;
      app.showToast?.(`AI Review failed: ${err?.message || err}`, 'error');
    } finally {
      if (this.aiAbortController === controller) {
        this.aiAbortController = null;
      }
      this.syncAIRunningUI(app, false);
    }
  }

  private syncAIRunningUI(app: any, running: boolean): void {
    const btn = this.getEl<HTMLButtonElement>(app, 'btnGameReadinessAIReview');
    const stopBtn = this.getEl<HTMLButtonElement>(app, 'btnGameReadinessStopAI');
    if (btn) btn.disabled = running;
    if (stopBtn) stopBtn.style.display = running ? 'inline-flex' : 'none';
  }

  private renderReport(app: any, report: GameReadinessReport): void {
    const gradeEl = this.getEl(app, 'gameReadinessGradeBadge');
    const scoreTextEl = this.getEl(app, 'gameReadinessScoreText');
    const engineHintEl = this.getEl(app, 'gameReadinessEngineHint');
    const trisEl = this.getEl(app, 'grKpiTris');
    const callsEl = this.getEl(app, 'grKpiCalls');
    const vramEl = this.getEl(app, 'grKpiVram');
    const boundsEl = this.getEl(app, 'grKpiBounds');
    const summaryEl = this.getEl(app, 'gameReadinessCheckSummary');
    const listEl = this.getEl(app, 'gameReadinessChecksList');

    if (gradeEl) {
      gradeEl.textContent = report.stats.meshCount === 0 ? '—' : report.grade;
      gradeEl.className = `gr-grade-badge grade-${report.stats.meshCount === 0 ? 'neutral' : report.grade.toLowerCase()}`;
    }
    if (scoreTextEl) {
      scoreTextEl.textContent =
        report.stats.meshCount === 0
          ? 'No Meshes in Scene'
          : `Score ${report.score} / 100`;
    }
    if (engineHintEl) engineHintEl.textContent = report.profile.targetEngineHint;
    if (trisEl) trisEl.textContent = `${report.stats.totalTriangles.toLocaleString()} tris`;
    if (callsEl) callsEl.textContent = `${report.stats.drawCalls} calls`;
    if (vramEl) vramEl.textContent = `${report.stats.estimatedVramMB} MB VRAM`;
    if (boundsEl) {
      boundsEl.textContent = `${report.stats.boundsWidth}×${report.stats.boundsHeight}×${report.stats.boundsDepth}m`;
    }

    const errors = report.checks.filter((c) => c.status === 'error').length;
    const warnings = report.checks.filter((c) => c.status === 'warning').length;
    const passes = report.checks.filter((c) => c.status === 'pass').length;
    if (summaryEl) {
      summaryEl.textContent = `${errors} errors · ${warnings} warnings · ${passes} passed`;
    }

    if (!listEl) return;
    listEl.textContent = '';

    // Sort errors first, then warnings, then passing checks
    const severityRank = { error: 0, warning: 1, pass: 2 };
    const sorted = [...report.checks].sort((a, b) => severityRank[a.status] - severityRank[b.status]);

    for (const check of sorted) {
      const card = document.createElement('div');
      card.className = `gr-check-card is-${check.status}`;

      const header = document.createElement('div');
      header.className = 'gr-check-header';

      const titleWrap = document.createElement('div');
      titleWrap.className = 'gr-check-title-wrap';

      const badge = document.createElement('span');
      badge.className = `gr-status-dot is-${check.status}`;
      badge.textContent = check.status === 'pass' ? '✓' : check.status === 'warning' ? '!' : '✕';

      const title = document.createElement('strong');
      title.className = 'gr-check-title';
      title.textContent = check.title;

      titleWrap.appendChild(badge);
      titleWrap.appendChild(title);
      header.appendChild(titleWrap);

      if (check.metricValue) {
        const metric = document.createElement('span');
        metric.className = 'gr-metric-pill';
        metric.textContent = check.metricValue;
        header.appendChild(metric);
      }

      card.appendChild(header);

      const summary = document.createElement('div');
      summary.className = 'gr-check-summary';
      summary.textContent = check.summary;
      card.appendChild(summary);

      if (check.details) {
        const details = document.createElement('div');
        details.className = 'tool-sublabel';
        details.style.marginTop = '2px';
        details.textContent = check.details;
        card.appendChild(details);
      }

      if (check.autoFixId || check.aiFixPrompt || check.affectedMeshes.length > 0) {
        const actions = document.createElement('div');
        actions.className = 'gr-check-actions';

        if (check.autoFixId) {
          const fixBtn = document.createElement('button');
          fixBtn.type = 'button';
          fixBtn.className = 'tool-btn tool-btn-secondary tool-btn-sm gr-fix-btn';
          fixBtn.textContent = check.autoFixLabel || 'Auto-Fix';
          fixBtn.addEventListener('click', async () => {
            await this.runSingleFix(app, check.autoFixId!);
          });
          actions.appendChild(fixBtn);
        }

        if (check.aiFixPrompt) {
          const aiBtn = document.createElement('button');
          aiBtn.type = 'button';
          aiBtn.className = 'tool-btn tool-btn-secondary tool-btn-sm gr-ai-fix-btn';
          aiBtn.textContent = 'Fix with AI Agent';
          aiBtn.addEventListener('click', () => {
            this.dispatchPromptToAIAgent(app, check.aiFixPrompt!, check.affectedMeshes);
          });
          actions.appendChild(aiBtn);
        }

        if (check.affectedMeshes.length > 0 && check.status !== 'pass') {
          const selBtn = document.createElement('button');
          selBtn.type = 'button';
          selBtn.className = 'tool-btn tool-btn-secondary tool-btn-sm gr-select-btn';
          selBtn.textContent = `Select (${check.affectedMeshes.length})`;
          selBtn.addEventListener('click', () => {
            const nodes = check.affectedMeshes
              .map((name) => app.service.scene.getMeshByName(name))
              .filter((m: any) => m && !m.isDisposed());
            if (nodes.length > 0) {
              app.service.selectNodes(nodes, false);
              app.service.focusOnSelected?.();
            }
          });
          actions.appendChild(selBtn);
        }

        if (actions.childElementCount > 0) {
          card.appendChild(actions);
        }
      }

      listEl.appendChild(card);
    }
  }

  private renderAICritique(app: any, critique: AIGameReadinessCritique): void {
    const card = this.getEl(app, 'gameReadinessAICard');
    const badge = this.getEl(app, 'gameReadinessAIBadge');
    const verdictEl = this.getEl(app, 'gameReadinessAIVerdict');
    const strengthsEl = this.getEl(app, 'gameReadinessAIStrengths');
    const issuesEl = this.getEl(app, 'gameReadinessAIIssues');
    const tipsEl = this.getEl(app, 'gameReadinessAITips');
    if (!card) return;

    card.style.display = 'flex';
    if (badge) badge.textContent = critique.usedVision ? '4-View Vision' : 'Metrics Only';
    if (verdictEl) verdictEl.textContent = critique.overallVerdict;

    if (strengthsEl) {
      strengthsEl.textContent = '';
      for (const s of critique.strengths) {
        const item = document.createElement('div');
        item.className = 'gr-ai-strength-item';
        item.textContent = `✓ ${s}`;
        strengthsEl.appendChild(item);
      }
    }

    if (issuesEl) {
      issuesEl.textContent = '';
      for (const issue of critique.prioritizedIssues) {
        const row = document.createElement('div');
        row.className = `gr-ai-issue-item is-${issue.severity}`;

        const heading = document.createElement('strong');
        heading.textContent = issue.title;
        row.appendChild(heading);

        if (issue.explanation) {
          const exp = document.createElement('div');
          exp.className = 'gr-check-summary';
          exp.textContent = issue.explanation;
          row.appendChild(exp);
        }
        if (issue.suggestedFix) {
          const sug = document.createElement('div');
          sug.className = 'tool-sublabel';
          sug.textContent = `Fix: ${issue.suggestedFix}`;
          row.appendChild(sug);
        }

        if (issue.autoFixPrompt) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'tool-btn tool-btn-secondary tool-btn-sm gr-ai-fix-btn';
          btn.style.marginTop = '5px';
          btn.textContent = 'Fix with AI Agent';
          btn.addEventListener('click', () => {
            this.dispatchPromptToAIAgent(app, issue.autoFixPrompt!, issue.affectedMeshes);
          });
          row.appendChild(btn);
        }

        issuesEl.appendChild(row);
      }
    }

    if (tipsEl) {
      tipsEl.textContent = '';
      for (const tip of critique.engineTips) {
        const div = document.createElement('div');
        div.className = 'gr-ai-tip-item';
        div.textContent = `• ${tip}`;
        tipsEl.appendChild(div);
      }
    }

    app.refreshIcons?.(card);
  }

  private async runSingleFix(app: any, fixId: ReadinessAutoFixId): Promise<void> {
    const res = await applyGameReadinessAutoFix(app.service, fixId, this.profileId);
    app.updateOutliner?.();
    app.updateMeshGUI?.();
    app.updateMaterialGUI?.();
    app.updateSceneGUI?.();
    this.runAudit(app, { checkZFighting: true });
    app.showToast?.(res.summary, res.applied ? 'success' : 'info');
  }

  private dispatchPromptToAIAgent(app: any, prompt: string, affectedMeshes: string[]): void {
    if (affectedMeshes.length > 0) {
      const nodes = affectedMeshes
        .map((name) => app.service.scene.getMeshByName(name))
        .filter((m: any) => m && !m.isDisposed());
      if (nodes.length > 0) {
        app.service.selectNodes(nodes, false);
      }
    }
    app.toggleDialog?.('dialog-ai-agent', true);
    const modeSelect = this.getEl<HTMLSelectElement>(app, 'aiActionModeSelect');
    if (modeSelect) modeSelect.value = 'create_or_update';
    const promptEl = this.getEl<HTMLTextAreaElement>(app, 'aiPromptInput');
    if (promptEl) promptEl.value = prompt;
    void app.runAIAgentPrompt?.(prompt);
  }
}
