import {
  ArcElement,
  BarController,
  BarElement,
  CategoryScale,
  Chart,
  DoughnutController,
  Filler,
  Legend,
  LinearScale,
  LineController,
  LineElement,
  PointElement,
  Tooltip,
} from 'chart.js';
import type { AIUsageHistoryEntry } from './AIUsageHistoryStore';
import type { MeshEditorAppHost } from './MeshEditorAppHost';

Chart.register(
  BarController,
  BarElement,
  DoughnutController,
  ArcElement,
  LineController,
  LineElement,
  PointElement,
  CategoryScale,
  LinearScale,
  Tooltip,
  Legend,
  Filler
);

export type AIUsageTimeRange = '24h' | '7d' | '30d' | 'all';
export type AIUsageMetricMode = 'tokens' | 'cost';

interface ThemeChartPalette {
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  borderColor: string;
  gridColor: string;
  panelBg: string;
  accent: string;
  inputBar: string;
  outputBar: string;
  series: string[];
}

function formatCompactNumber(value: number): string {
  if (!Number.isFinite(value)) return '0';
  const abs = Math.abs(value);
  if (abs >= 1_000_000) return `${(value / 1_000_000).toFixed(2)}M`;
  if (abs >= 10_000) return `${(value / 1_000).toFixed(1)}K`;
  return Math.round(value).toLocaleString();
}

function formatUsd(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '$0.00';
  if (value < 0.0001) return '< $0.0001';
  if (value < 0.1) return `$${value.toFixed(4)}`;
  if (value < 1) return `$${value.toFixed(3)}`;
  return `$${value.toFixed(2)}`;
}

function formatTimestampShort(ts: number): string {
  try {
    const d = new Date(ts);
    return d.toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Normalizes a CSS color string into a format guaranteed to be parsed by Canvas 2D
 * and Chart.js (`@kurkle/color`), rejecting unresolved `light-dark()` / `color-mix()` / `var()`
 * expressions and converting CSS Color 4 `color(srgb r g b [/ a])` to `rgb(...)` / `rgba(...)`.
 */
export function normalizeCanvasColor(raw: string | null | undefined): string | null {
  const trimmed = (raw || '').trim();
  if (!trimmed) return null;

  if (/\b(?:light-dark|color-mix|var)\s*\(/i.test(trimmed)) {
    return null;
  }

  const srgbMatch = trimmed.match(
    /^color\(\s*srgb\s+([+-]?\d*\.?\d+(?:e[+-]?\d+)?%?)\s+([+-]?\d*\.?\d+(?:e[+-]?\d+)?%?)\s+([+-]?\d*\.?\d+(?:e[+-]?\d+)?%?)(?:\s*\/\s*([+-]?\d*\.?\d+(?:e[+-]?\d+)?%?))?\s*\)$/i
  );
  if (srgbMatch) {
    const parseChannel = (token: string): number => {
      const n = parseFloat(token);
      if (!Number.isFinite(n)) return 0;
      const frac = token.endsWith('%') ? n / 100 : n;
      return Math.max(0, Math.min(255, Math.round(frac * 255)));
    };
    const r = parseChannel(srgbMatch[1]);
    const g = parseChannel(srgbMatch[2]);
    const b = parseChannel(srgbMatch[3]);
    if (srgbMatch[4] !== undefined) {
      const rawA = parseFloat(srgbMatch[4]);
      const a = Number.isFinite(rawA)
        ? Math.max(0, Math.min(1, srgbMatch[4].endsWith('%') ? rawA / 100 : rawA))
        : 1;
      return a >= 0.999 ? `rgb(${r}, ${g}, ${b})` : `rgba(${r}, ${g}, ${b}, ${Number(a.toFixed(3))})`;
    }
    return `rgb(${r}, ${g}, ${b})`;
  }

  if (/^(?:#[0-9a-f]{3,8}|(?:rgb|rgba|hsl|hsla)\s*\()/i.test(trimmed)) {
    return trimmed;
  }

  return null;
}

/**
 * Interactive AI Usage Dashboard modal backed by IndexedDB (`AIUsageHistoryStore`)
 * and Chart.js visualizations. Shows token & cost trends over time, breakdowns by
 * feature and model/provider, KPI summary cards, and a filterable activity table.
 */
export class AIUsageDashboardModalService {
  private isInitialized = false;
  private activeRange: AIUsageTimeRange = '30d';
  private activeMetric: AIUsageMetricMode = 'tokens';
  private activeFeatureFilter = 'all';
  private activeModelFilter = 'all';
  private clearConfirmArmed = false;
  private clearConfirmTimer: ReturnType<typeof setTimeout> | null = null;

  private timelineChart: Chart | null = null;
  private featureChart: Chart | null = null;
  private modelChart: Chart | null = null;
  private unsubscribeStore: (() => void) | null = null;

  constructor(private readonly app: MeshEditorAppHost) {}

  private getModal(): HTMLDialogElement | null {
    return (
      this.app.getElement<HTMLDialogElement>('aiUsageDashboardModal') ||
      (document.getElementById('aiUsageDashboardModal') as HTMLDialogElement | null)
    );
  }

  public isOpen(): boolean {
    const modal = this.getModal();
    return Boolean(modal && (modal.open || modal.hasAttribute('open')));
  }

  public init(): void {
    if (this.isInitialized) return;
    this.isInitialized = true;

    const btnOpen = this.app.getElement<HTMLButtonElement>('btnAIUsageDashboard');
    const modal = this.getModal();
    const btnClose = this.app.getElement<HTMLButtonElement>('btnCloseAIUsageDashboard');
    const btnRefresh = this.app.getElement<HTMLButtonElement>('btnAIUsageRefresh');
    const btnExportCsv = this.app.getElement<HTMLButtonElement>('btnAIUsageExportCsv');
    const btnExportJson = this.app.getElement<HTMLButtonElement>('btnAIUsageExportJson');
    const btnClear = this.app.getElement<HTMLButtonElement>('btnAIUsageClear');
    const btnOpenPricingSettings = this.app.getElement<HTMLButtonElement>('btnAIUsageOpenPricing');
    const btnEmptyOpenSettings = this.app.getElement<HTMLButtonElement>('btnAIUsageEmptySettings');
    const featureSelect = this.app.getElement<HTMLSelectElement>('aiUsageFeatureFilter');
    const modelSelect = this.app.getElement<HTMLSelectElement>('aiUsageModelFilter');

    btnOpen?.addEventListener('click', () => {
      void this.open();
    });

    btnClose?.addEventListener('click', () => {
      this.close();
    });

    btnRefresh?.addEventListener('click', () => {
      void this.refresh();
    });

    btnExportCsv?.addEventListener('click', () => {
      this.exportFiltered('csv');
    });

    btnExportJson?.addEventListener('click', () => {
      this.exportFiltered('json');
    });

    btnClear?.addEventListener('click', () => {
      void this.handleClearClick(btnClear);
    });

    const openAISettings = () => {
      this.close();
      this.app.openSettingsModal('ai');
    };
    btnOpenPricingSettings?.addEventListener('click', openAISettings);
    btnEmptyOpenSettings?.addEventListener('click', openAISettings);

    // Time range segmented buttons
    modal?.querySelectorAll<HTMLButtonElement>('[data-ai-usage-range]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const range = btn.getAttribute('data-ai-usage-range') as AIUsageTimeRange | null;
        if (!range) return;
        this.activeRange = range;
        this.syncFilterControlsUI();
        this.renderDashboard();
      });
    });

    // Metric mode segmented buttons (Tokens / Cost)
    modal?.querySelectorAll<HTMLButtonElement>('[data-ai-usage-metric]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const metric = btn.getAttribute('data-ai-usage-metric') as AIUsageMetricMode | null;
        if (!metric) return;
        this.activeMetric = metric;
        this.syncFilterControlsUI();
        this.renderDashboard();
      });
    });

    featureSelect?.addEventListener('change', () => {
      this.activeFeatureFilter = featureSelect.value || 'all';
      this.renderDashboard();
    });

    modelSelect?.addEventListener('change', () => {
      this.activeModelFilter = modelSelect.value || 'all';
      this.renderDashboard();
    });

    // Safari fallback for <dialog closedby="any"> (pointerdown + pointerup outside modal rect)
    if (modal && typeof HTMLDialogElement !== 'undefined' && !('closedBy' in HTMLDialogElement.prototype)) {
      let pressedOutside = false;
      const isOutside = (e: PointerEvent): boolean => {
        const rect = modal.getBoundingClientRect();
        return e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom;
      };
      modal.addEventListener('pointerdown', (e) => {
        pressedOutside = isOutside(e);
      });
      modal.addEventListener('pointerup', (e) => {
        if (pressedOutside && isOutside(e)) {
          this.close();
        }
        pressedOutside = false;
      });
    }

    modal?.addEventListener('close', () => {
      modal.returnValue = '';
      this.resetClearConfirmation();
      this.destroyCharts();
    });

    // Live refresh if a new AI call completes while the dashboard is open
    const store = this.app.service?.aiAgent?.usageHistoryStore;
    if (store) {
      this.unsubscribeStore = store.subscribe(() => {
        if (this.isOpen()) {
          this.renderDashboard();
        }
      });
    }
  }

  public async open(): Promise<void> {
    this.init();
    const modal = this.getModal();
    if (!modal) {
      this.app.showToast('AI Usage Dashboard dialog is unavailable.', 'warning');
      return;
    }

    this.resetClearConfirmation();
    await this.app.service?.aiAgent?.usageHistoryStore?.init();

    if (!modal.open) {
      if (typeof modal.showModal === 'function') {
        modal.showModal();
      } else {
        modal.setAttribute('open', '');
      }
    }

    this.syncFilterControlsUI();
    this.renderDashboard();
    this.app.refreshIcons(modal);
  }

  public close(): void {
    const modal = this.getModal();
    this.resetClearConfirmation();
    if (modal && modal.open) {
      if (typeof modal.close === 'function') {
        modal.close();
      } else {
        modal.removeAttribute('open');
        this.destroyCharts();
      }
    } else {
      this.destroyCharts();
    }
  }

  public async refresh(): Promise<void> {
    await this.app.service?.aiAgent?.usageHistoryStore?.init();
    this.renderDashboard();
  }

  private resetClearConfirmation(): void {
    this.clearConfirmArmed = false;
    if (this.clearConfirmTimer !== null) {
      clearTimeout(this.clearConfirmTimer);
      this.clearConfirmTimer = null;
    }
    const btnClear = this.app.getElement<HTMLButtonElement>('btnAIUsageClear');
    if (btnClear) {
      btnClear.classList.remove('is-confirm-armed');
      const labelEl = btnClear.querySelector('span');
      if (labelEl) labelEl.textContent = 'Clear';
      btnClear.title = 'Clear all saved AI usage history';
    }
  }

  private async handleClearClick(btnClear: HTMLButtonElement): Promise<void> {
    const store = this.app.service?.aiAgent?.usageHistoryStore;
    if (!store) return;

    if (!this.clearConfirmArmed) {
      this.clearConfirmArmed = true;
      btnClear.classList.add('is-confirm-armed');
      const labelEl = btnClear.querySelector('span');
      if (labelEl) labelEl.textContent = 'Confirm Clear?';
      btnClear.title = 'Click again within 4 seconds to permanently erase all saved usage history';
      this.clearConfirmTimer = setTimeout(() => {
        this.resetClearConfirmation();
      }, 4000);
      return;
    }

    this.resetClearConfirmation();
    await store.clear();
    this.activeFeatureFilter = 'all';
    this.activeModelFilter = 'all';
    this.renderDashboard();
    this.app.showToast('AI usage history cleared.', 'info');
  }

  private exportFiltered(format: 'csv' | 'json'): void {
    const store = this.app.service?.aiAgent?.usageHistoryStore;
    if (!store) return;
    const filtered = this.getFilteredEntries();
    if (filtered.length === 0) {
      this.app.showToast('No usage entries to export for the current filter.', 'info');
      return;
    }
    const stamp = new Date().toISOString().slice(0, 10);
    if (format === 'csv') {
      const csv = store.exportAsCsv(filtered);
      this.app.triggerDownloadBlob(
        new Blob([csv], { type: 'text/csv;charset=utf-8' }),
        `mesheditor-ai-usage-${stamp}.csv`
      );
    } else {
      const json = store.exportAsJson(filtered);
      this.app.triggerDownloadBlob(
        new Blob([json], { type: 'application/json;charset=utf-8' }),
        `mesheditor-ai-usage-${stamp}.json`
      );
    }
    this.app.showToast(`Exported ${filtered.length} AI usage entries as ${format.toUpperCase()}.`, 'success');
  }

  private syncFilterControlsUI(): void {
    const modal = this.getModal();
    if (!modal) return;
    modal.querySelectorAll<HTMLButtonElement>('[data-ai-usage-range]').forEach((btn) => {
      const active = btn.getAttribute('data-ai-usage-range') === this.activeRange;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    modal.querySelectorAll<HTMLButtonElement>('[data-ai-usage-metric]').forEach((btn) => {
      const active = btn.getAttribute('data-ai-usage-metric') === this.activeMetric;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
  }

  private getRangeCutoffMs(): number {
    const now = Date.now();
    switch (this.activeRange) {
      case '24h':
        return now - 24 * 60 * 60 * 1000;
      case '7d':
        return now - 7 * 24 * 60 * 60 * 1000;
      case '30d':
        return now - 30 * 24 * 60 * 60 * 1000;
      case 'all':
      default:
        return 0;
    }
  }

  private getAllEntries(): AIUsageHistoryEntry[] {
    return this.app.service?.aiAgent?.usageHistoryStore?.getEntries() || [];
  }

  private getRangeEntries(): AIUsageHistoryEntry[] {
    const cutoff = this.getRangeCutoffMs();
    const all = this.getAllEntries();
    if (cutoff <= 0) return all;
    return all.filter((e) => e.timestamp >= cutoff);
  }

  private getFilteredEntries(): AIUsageHistoryEntry[] {
    return this.getRangeEntries().filter((e) => {
      if (this.activeFeatureFilter !== 'all' && e.feature !== this.activeFeatureFilter) {
        return false;
      }
      const modelKey = `${e.provider}::${e.model}`;
      if (this.activeModelFilter !== 'all' && modelKey !== this.activeModelFilter) {
        return false;
      }
      return true;
    });
  }

  private populateFilterDropdowns(rangeEntries: AIUsageHistoryEntry[]): void {
    const featureSelect = this.app.getElement<HTMLSelectElement>('aiUsageFeatureFilter');
    const modelSelect = this.app.getElement<HTMLSelectElement>('aiUsageModelFilter');

    if (featureSelect) {
      const featureMap = new Map<string, string>();
      for (const e of rangeEntries) {
        if (!featureMap.has(e.feature)) {
          featureMap.set(e.feature, e.featureLabel || e.feature);
        }
      }
      const sorted = Array.from(featureMap.entries()).sort((a, b) => a[1].localeCompare(b[1]));
      if (this.activeFeatureFilter !== 'all' && !featureMap.has(this.activeFeatureFilter)) {
        this.activeFeatureFilter = 'all';
      }
      featureSelect.innerHTML =
        `<option value="all">All Features (${sorted.length})</option>` +
        sorted
          .map(
            ([key, label]) =>
              `<option value="${escapeHtml(key)}"${key === this.activeFeatureFilter ? ' selected' : ''}>${escapeHtml(label)}</option>`
          )
          .join('');
    }

    if (modelSelect) {
      const modelMap = new Map<string, string>();
      for (const e of rangeEntries) {
        const key = `${e.provider}::${e.model}`;
        if (!modelMap.has(key)) {
          modelMap.set(key, `${e.provider} · ${e.model}`);
        }
      }
      const sorted = Array.from(modelMap.entries()).sort((a, b) => a[1].localeCompare(b[1]));
      if (this.activeModelFilter !== 'all' && !modelMap.has(this.activeModelFilter)) {
        this.activeModelFilter = 'all';
      }
      modelSelect.innerHTML =
        `<option value="all">All Models (${sorted.length})</option>` +
        sorted
          .map(
            ([key, label]) =>
              `<option value="${escapeHtml(key)}"${key === this.activeModelFilter ? ' selected' : ''}>${escapeHtml(label)}</option>`
          )
          .join('');
    }
  }

  private getThemePalette(): ThemeChartPalette {
    const probeHost = this.getModal() || this.app.rootContainer;
    const style =
      typeof getComputedStyle === 'function' && probeHost
        ? getComputedStyle(probeHost)
        : null;
    const rootStyle =
      typeof getComputedStyle === 'function' &&
      this.app.rootContainer &&
      this.app.rootContainer !== probeHost
        ? getComputedStyle(this.app.rootContainer)
        : null;

    const isTransparent = (val: string): boolean => {
      const compact = val.toLowerCase().replace(/\s+/g, '');
      return (
        compact === 'transparent' ||
        compact === 'rgba(0,0,0,0)' ||
        compact === 'rgb(0,0,0,0)' ||
        compact === 'rgb(000/0)'
      );
    };

    let probe: HTMLSpanElement | null = null;
    if (probeHost && typeof document !== 'undefined' && typeof getComputedStyle === 'function') {
      probe = document.createElement('span');
      probe.style.position = 'absolute';
      probe.style.visibility = 'hidden';
      probe.style.pointerEvents = 'none';
      probeHost.appendChild(probe);
    }

    const read = (prop: string, fallback: string): string => {
      if (probe) {
        probe.style.backgroundColor = '';
        probe.style.backgroundColor = `var(${prop}, ${fallback})`;
        const computed = getComputedStyle(probe).backgroundColor?.trim();
        if (computed) {
          const normalized = normalizeCanvasColor(computed);
          if (normalized && !isTransparent(normalized)) {
            return normalized;
          }
        }
      }

      const raw =
        style?.getPropertyValue(prop)?.trim() ||
        rootStyle?.getPropertyValue(prop)?.trim();
      const normalizedRaw = normalizeCanvasColor(raw);
      if (normalizedRaw && !isTransparent(normalizedRaw)) {
        return normalizedRaw;
      }

      return fallback;
    };

    try {
      const accent = read('--accent-color', '#2f81f7');
      const success = read('--success-color', '#3fb950');
      const warning = read('--warning-color', '#d29922');
      const danger = read('--danger-color', '#f85149');
      return {
        textPrimary: read('--text-primary', '#f0f6fc'),
        textSecondary: read('--text-secondary', '#8b949e'),
        textMuted: read('--text-muted', '#6e7681'),
        borderColor: read('--border-color', 'rgba(240, 246, 252, 0.12)'),
        gridColor: 'rgba(139, 148, 158, 0.16)',
        panelBg: read('--bg-panel', '#161b22'),
        accent,
        inputBar: accent,
        outputBar: '#a371f7',
        series: [accent, '#a371f7', success, warning, '#39c5cf', '#f778ba', danger],
      };
    } finally {
      probe?.remove();
    }
  }

  public renderDashboard(): void {
    const allEntries = this.getAllEntries();
    const rangeEntries = this.getRangeEntries();
    this.populateFilterDropdowns(rangeEntries);
    const entries = this.getFilteredEntries();

    const emptyState = this.app.getElement<HTMLElement>('aiUsageEmptyState');
    const contentWrap = this.app.getElement<HTMLElement>('aiUsageContentWrap');
    const hasAnyData = allEntries.length > 0;

    if (emptyState) emptyState.hidden = hasAnyData;
    if (contentWrap) contentWrap.hidden = !hasAnyData;

    if (!hasAnyData) {
      this.destroyCharts();
      return;
    }

    this.renderKPIs(entries);
    this.renderCharts(entries);
    this.renderRecentTable(entries);
  }

  private renderKPIs(entries: AIUsageHistoryEntry[]): void {
    let totalInput = 0;
    let totalOutput = 0;
    let totalCost = 0;
    let pricedCount = 0;
    const featureTotals = new Map<string, { label: string; tokens: number }>();
    const modelSet = new Set<string>();
    const providerSet = new Set<string>();

    for (const e of entries) {
      totalInput += e.inputTokens;
      totalOutput += e.outputTokens;
      if (typeof e.totalCostUsd === 'number' && Number.isFinite(e.totalCostUsd)) {
        totalCost += e.totalCostUsd;
        pricedCount += 1;
      }
      const prev = featureTotals.get(e.feature) || { label: e.featureLabel || e.feature, tokens: 0 };
      prev.tokens += e.totalTokens;
      featureTotals.set(e.feature, prev);
      modelSet.add(e.model);
      providerSet.add(e.provider);
    }

    const totalTokens = totalInput + totalOutput;
    const reqCount = entries.length;
    const avgTokens = reqCount > 0 ? Math.round(totalTokens / reqCount) : 0;

    const totalTokensEl = this.app.getElement<HTMLElement>('aiUsageKpiTotalTokens');
    const totalTokensSubEl = this.app.getElement<HTMLElement>('aiUsageKpiTotalTokensSub');
    if (totalTokensEl) totalTokensEl.textContent = formatCompactNumber(totalTokens);
    if (totalTokensSubEl) {
      totalTokensSubEl.textContent = `In ${formatCompactNumber(totalInput)} · Out ${formatCompactNumber(totalOutput)}`;
    }

    const reqEl = this.app.getElement<HTMLElement>('aiUsageKpiRequests');
    const reqSubEl = this.app.getElement<HTMLElement>('aiUsageKpiRequestsSub');
    if (reqEl) reqEl.textContent = reqCount.toLocaleString();
    if (reqSubEl) reqSubEl.textContent = `Avg ${formatCompactNumber(avgTokens)} tokens / req`;

    const costEl = this.app.getElement<HTMLElement>('aiUsageKpiCost');
    const costSubEl = this.app.getElement<HTMLElement>('aiUsageKpiCostSub');
    const pricingBtn = this.app.getElement<HTMLButtonElement>('btnAIUsageOpenPricing');
    if (pricedCount > 0) {
      if (costEl) costEl.textContent = formatUsd(totalCost);
      if (costSubEl) {
        costSubEl.textContent =
          pricedCount === reqCount
            ? `Across all ${pricedCount} priced calls`
            : `${pricedCount} of ${reqCount} calls have pricing`;
      }
      if (pricingBtn) pricingBtn.hidden = true;
    } else {
      if (costEl) costEl.textContent = '—';
      if (costSubEl) costSubEl.textContent = 'No token prices recorded';
      if (pricingBtn) pricingBtn.hidden = false;
    }

    const topFeature = Array.from(featureTotals.values()).sort((a, b) => b.tokens - a.tokens)[0];
    const topEl = this.app.getElement<HTMLElement>('aiUsageKpiTopFeature');
    const topSubEl = this.app.getElement<HTMLElement>('aiUsageKpiTopFeatureSub');
    if (topEl) topEl.textContent = topFeature ? topFeature.label : '—';
    if (topSubEl) {
      topSubEl.textContent = `${modelSet.size} model${modelSet.size === 1 ? '' : 's'} · ${providerSet.size} provider${providerSet.size === 1 ? '' : 's'}`;
    }
  }

  private renderCharts(entries: AIUsageHistoryEntry[]): void {
    this.destroyCharts();
    const palette = this.getThemePalette();
    const isCost = this.activeMetric === 'cost';

    const timelineTitleEl = this.app.getElement<HTMLElement>('aiUsageTimelineTitle');
    if (timelineTitleEl) {
      timelineTitleEl.textContent = isCost ? 'Estimated Cost Over Time (USD)' : 'Token Usage Over Time';
    }
    const featureTitleEl = this.app.getElement<HTMLElement>('aiUsageFeatureTitle');
    if (featureTitleEl) {
      featureTitleEl.textContent = isCost ? 'Cost by Feature (USD)' : 'Tokens by Feature';
    }
    const modelTitleEl = this.app.getElement<HTMLElement>('aiUsageModelTitle');
    if (modelTitleEl) {
      modelTitleEl.textContent = isCost ? 'Cost by Model (USD)' : 'Tokens by Model';
    }

    this.renderTimelineChart(entries, palette, isCost);
    this.renderFeatureChart(entries, palette, isCost);
    this.renderModelChart(entries, palette, isCost);
  }

  private renderTimelineChart(
    entries: AIUsageHistoryEntry[],
    palette: ThemeChartPalette,
    isCost: boolean
  ): void {
    const canvas = this.app.getElement<HTMLCanvasElement>('aiUsageTimelineCanvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const bucketMap = new Map<string, { label: string; input: number; output: number }>();
    const useHourly = this.activeRange === '24h';
    const now = new Date();

    const makeHourKey = (d: Date) =>
      `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}-${d.getHours()}`;
    const makeDayKey = (d: Date) =>
      `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

    if (useHourly) {
      for (let i = 23; i >= 0; i--) {
        const d = new Date(now.getTime() - i * 3600 * 1000);
        const key = makeHourKey(d);
        bucketMap.set(key, {
          label: d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }),
          input: 0,
          output: 0,
        });
      }
    } else if (this.activeRange === '7d' || this.activeRange === '30d') {
      const days = this.activeRange === '7d' ? 7 : 30;
      for (let i = days - 1; i >= 0; i--) {
        const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
        const key = makeDayKey(d);
        bucketMap.set(key, {
          label: d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }),
          input: 0,
          output: 0,
        });
      }
    }

    for (const e of entries) {
      const d = new Date(e.timestamp);
      const key = useHourly ? makeHourKey(d) : makeDayKey(d);
      let bucket = bucketMap.get(key);
      if (!bucket) {
        bucket = {
          label: useHourly
            ? d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
            : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }),
          input: 0,
          output: 0,
        };
        bucketMap.set(key, bucket);
      }
      if (isCost) {
        bucket.input += e.inputCostUsd || 0;
        bucket.output += e.outputCostUsd || 0;
      } else {
        bucket.input += e.inputTokens;
        bucket.output += e.outputTokens;
      }
    }

    const sortedKeys =
      this.activeRange === 'all'
        ? Array.from(bucketMap.keys()).sort()
        : Array.from(bucketMap.keys());
    const labels = sortedKeys.map((k) => bucketMap.get(k)!.label);
    const inputValues = sortedKeys.map((k) => bucketMap.get(k)!.input);
    const outputValues = sortedKeys.map((k) => bucketMap.get(k)!.output);

    this.timelineChart = new Chart(ctx, {
      type: 'bar',
      data: {
        labels,
        datasets: [
          {
            label: isCost ? 'Input Cost ($)' : 'Input Tokens',
            data: inputValues,
            backgroundColor: palette.inputBar,
            borderRadius: 3,
            stack: 'usage',
          },
          {
            label: isCost ? 'Output Cost ($)' : 'Output Tokens',
            data: outputValues,
            backgroundColor: palette.outputBar,
            borderRadius: 3,
            stack: 'usage',
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: {
            position: 'top',
            align: 'end',
            labels: {
              color: palette.textSecondary,
              boxWidth: 10,
              boxHeight: 10,
              font: { size: 11 },
            },
          },
          tooltip: {
            callbacks: {
              label: (context) => {
                const v = Number(context.raw) || 0;
                return `${context.dataset.label}: ${isCost ? formatUsd(v) : v.toLocaleString()}`;
              },
            },
          },
        },
        scales: {
          x: {
            stacked: true,
            grid: { display: false },
            ticks: {
              color: palette.textMuted,
              maxRotation: 0,
              autoSkip: true,
              maxTicksLimit: 10,
              font: { size: 10.5 },
            },
          },
          y: {
            stacked: true,
            beginAtZero: true,
            grid: { color: palette.gridColor },
            ticks: {
              color: palette.textMuted,
              font: { size: 10.5 },
              callback: (val) => {
                const n = Number(val);
                return isCost ? formatUsd(n) : formatCompactNumber(n);
              },
            },
          },
        },
      },
    });
  }

  private renderFeatureChart(
    entries: AIUsageHistoryEntry[],
    palette: ThemeChartPalette,
    isCost: boolean
  ): void {
    const canvas = this.app.getElement<HTMLCanvasElement>('aiUsageFeatureCanvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const grouped = new Map<string, { label: string; input: number; output: number }>();
    for (const e of entries) {
      const existing = grouped.get(e.feature) || {
        label: e.featureLabel || e.feature,
        input: 0,
        output: 0,
      };
      if (isCost) {
        existing.input += e.inputCostUsd || 0;
        existing.output += e.outputCostUsd || 0;
      } else {
        existing.input += e.inputTokens;
        existing.output += e.outputTokens;
      }
      grouped.set(e.feature, existing);
    }

    const sorted = Array.from(grouped.values())
      .sort((a, b) => b.input + b.output - (a.input + a.output))
      .slice(0, 8);

    this.featureChart = new Chart(ctx, {
      type: 'bar',
      data: {
        labels: sorted.map((s) => s.label),
        datasets: [
          {
            label: isCost ? 'Input ($)' : 'Input',
            data: sorted.map((s) => s.input),
            backgroundColor: palette.inputBar,
            borderRadius: 3,
            stack: 'feature',
          },
          {
            label: isCost ? 'Output ($)' : 'Output',
            data: sorted.map((s) => s.output),
            backgroundColor: palette.outputBar,
            borderRadius: 3,
            stack: 'feature',
          },
        ],
      },
      options: {
        indexAxis: 'y',
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: {
            display: false,
          },
          tooltip: {
            callbacks: {
              label: (context) => {
                const v = Number(context.raw) || 0;
                return `${context.dataset.label}: ${isCost ? formatUsd(v) : v.toLocaleString()}`;
              },
            },
          },
        },
        scales: {
          x: {
            stacked: true,
            beginAtZero: true,
            grid: { color: palette.gridColor },
            ticks: {
              color: palette.textMuted,
              font: { size: 10.5 },
              callback: (val) => {
                const n = Number(val);
                return isCost ? formatUsd(n) : formatCompactNumber(n);
              },
            },
          },
          y: {
            stacked: true,
            grid: { display: false },
            ticks: {
              color: palette.textPrimary,
              font: { size: 11 },
            },
          },
        },
      },
    });
  }

  private renderModelChart(
    entries: AIUsageHistoryEntry[],
    palette: ThemeChartPalette,
    isCost: boolean
  ): void {
    const canvas = this.app.getElement<HTMLCanvasElement>('aiUsageModelCanvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const grouped = new Map<string, number>();
    for (const e of entries) {
      const label = `${e.provider} · ${e.model}`;
      const val = isCost ? e.totalCostUsd || 0 : e.totalTokens;
      grouped.set(label, (grouped.get(label) || 0) + val);
    }

    const sorted = Array.from(grouped.entries()).sort((a, b) => b[1] - a[1]);
    const top = sorted.slice(0, 6);
    if (sorted.length > 6) {
      const otherTotal = sorted.slice(6).reduce((acc, [, v]) => acc + v, 0);
      top.push(['Other models', otherTotal]);
    }

    this.modelChart = new Chart(ctx, {
      type: 'doughnut',
      data: {
        labels: top.map(([label]) => label),
        datasets: [
          {
            data: top.map(([, v]) => v),
            backgroundColor: top.map((_, idx) => palette.series[idx % palette.series.length]),
            borderColor: palette.panelBg,
            borderWidth: 2,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        cutout: '62%',
        plugins: {
          legend: {
            position: 'right',
            labels: {
              color: palette.textSecondary,
              boxWidth: 10,
              boxHeight: 10,
              padding: 10,
              font: { size: 11 },
            },
          },
          tooltip: {
            callbacks: {
              label: (context) => {
                const v = Number(context.raw) || 0;
                const total = top.reduce((acc, [, n]) => acc + n, 0);
                const pct = total > 0 ? ((v / total) * 100).toFixed(1) : '0.0';
                return `${context.label}: ${isCost ? formatUsd(v) : v.toLocaleString()} (${pct}%)`;
              },
            },
          },
        },
      },
    });
  }

  private renderRecentTable(entries: AIUsageHistoryEntry[]): void {
    const tbody = this.app.getElement<HTMLElement>('aiUsageRecentTableBody');
    const countBadge = this.app.getElement<HTMLElement>('aiUsageRecentCount');
    if (!tbody) return;

    const recent = [...entries].reverse().slice(0, 100);
    if (countBadge) {
      countBadge.textContent =
        entries.length > 100
          ? `Showing latest 100 of ${entries.length.toLocaleString()}`
          : `${entries.length.toLocaleString()} call${entries.length === 1 ? '' : 's'}`;
    }

    if (recent.length === 0) {
      tbody.innerHTML =
        '<tr><td colspan="7" class="ai-usage-table-empty">No matching calls in this time range.</td></tr>';
      return;
    }

    tbody.innerHTML = recent
      .map((e) => {
        const costText =
          typeof e.totalCostUsd === 'number' && Number.isFinite(e.totalCostUsd)
            ? formatUsd(e.totalCostUsd)
            : '—';
        return `<tr>
          <th scope="row">${escapeHtml(formatTimestampShort(e.timestamp))}</th>
          <td><span class="ai-usage-feature-pill">${escapeHtml(e.featureLabel || e.feature)}</span></td>
          <td class="ai-usage-model-cell" title="${escapeHtml(`${e.provider} / ${e.model}`)}">${escapeHtml(e.provider)} <span class="ai-usage-model-sep">·</span> <code>${escapeHtml(e.model)}</code></td>
          <td class="ai-usage-num">${e.inputTokens.toLocaleString()}</td>
          <td class="ai-usage-num">${e.outputTokens.toLocaleString()}</td>
          <td class="ai-usage-num ai-usage-num-strong">${e.totalTokens.toLocaleString()}</td>
          <td class="ai-usage-num">${escapeHtml(costText)}</td>
        </tr>`;
      })
      .join('');
  }

  private destroyCharts(): void {
    if (this.timelineChart) {
      this.timelineChart.destroy();
      this.timelineChart = null;
    }
    if (this.featureChart) {
      this.featureChart.destroy();
      this.featureChart = null;
    }
    if (this.modelChart) {
      this.modelChart.destroy();
      this.modelChart = null;
    }
  }

  public dispose(): void {
    this.resetClearConfirmation();
    this.destroyCharts();
    if (this.unsubscribeStore) {
      this.unsubscribeStore();
      this.unsubscribeStore = null;
    }
    this.isInitialized = false;
  }
}
