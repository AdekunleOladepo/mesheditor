import { AI_PROTOCOL_INFO, findMatchingPreset, resolveProtocol } from '../ai/LLMProviderAdapter';
import type { AIAgentEndpointConfig, AIAgentProtocol } from '../types';

export interface AIUsageHistoryEntry {
  id?: number;
  timestamp: number;
  feature: string;
  featureLabel: string;
  provider: string;
  protocol: AIAgentProtocol;
  model: string;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  inputPricePerMillion?: number;
  outputPricePerMillion?: number;
  inputCostUsd?: number;
  outputCostUsd?: number;
  totalCostUsd?: number;
}

export interface AIUsageCostBreakdown {
  inputPricePerMillion: number;
  outputPricePerMillion: number;
  inputCostUsd: number;
  outputCostUsd: number;
  totalCostUsd: number;
}

export interface AIUsageHistoryStoreOptions {
  dbName?: string;
  storeName?: string;
  maxEntries?: number;
}

export type AIUsageHistoryListener = (entry: AIUsageHistoryEntry | null) => void;

const DB_NAME = 'mesheditor_ai_usage_db';
const DB_VERSION = 1;
const STORE_NAME = 'usage_history';
const DEFAULT_MAX_ENTRIES = 10000;

export const AI_USAGE_FEATURE_LABELS: Record<string, string> = {
  ai_agent: 'AI 3D Agent',
  shader_studio: 'Shader Studio',
  shader_export: 'Shader Exporter',
  parametric_generator: 'Parametric Generator',
  asset_pack: 'Asset Pack Generator',
  material_ai: 'Material AI',
  help_coach: 'Help Assistant',
  game_readiness: 'Game Readiness Review',
  smart_rigging: 'AI Smart Rigging',
  animation_ai: 'AI Animation',
  plain_chat: 'AI Chat Helper',
  vision_chat: 'AI Vision Helper',
  llm_chat: 'LLM Request',
};

export function resolveAIUsageFeatureLabel(feature?: string): string {
  const key = (feature || '').trim().toLowerCase();
  if (!key) return AI_USAGE_FEATURE_LABELS.llm_chat;
  if (AI_USAGE_FEATURE_LABELS[key]) {
    return AI_USAGE_FEATURE_LABELS[key];
  }
  return key
    .split(/[_-]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

export function resolveAIProviderLabel(config: Partial<AIAgentEndpointConfig>): string {
  const protocol = resolveProtocol(config as AIAgentEndpointConfig);
  const preset = findMatchingPreset(config);
  if (preset) {
    return preset.shortLabel || preset.label;
  }
  const baseUrl = (config.baseUrl || '').trim();
  if (baseUrl) {
    try {
      const parsed = new URL(baseUrl);
      if (parsed.hostname && parsed.hostname !== 'localhost' && parsed.hostname !== '127.0.0.1') {
        return parsed.hostname.replace(/^api\./i, '');
      }
      if (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1') {
        return `Local (${parsed.port || '80'})`;
      }
    } catch {
      // Ignore malformed relative URLs
    }
  }
  return AI_PROTOCOL_INFO[protocol]?.shortBadge || protocol;
}

export function computeAIUsageCost(
  inputTokens: number,
  outputTokens: number,
  inputPricePerMillion?: number,
  outputPricePerMillion?: number
): AIUsageCostBreakdown | null {
  const inputPrice =
    typeof inputPricePerMillion === 'number' &&
    Number.isFinite(inputPricePerMillion) &&
    inputPricePerMillion > 0
      ? inputPricePerMillion
      : 0;
  const outputPrice =
    typeof outputPricePerMillion === 'number' &&
    Number.isFinite(outputPricePerMillion) &&
    outputPricePerMillion > 0
      ? outputPricePerMillion
      : 0;

  if (inputPrice <= 0 && outputPrice <= 0) {
    return null;
  }

  const safeIn = Math.max(0, Number.isFinite(inputTokens) ? inputTokens : 0);
  const safeOut = Math.max(0, Number.isFinite(outputTokens) ? outputTokens : 0);
  const inputCostUsd = (safeIn / 1_000_000) * inputPrice;
  const outputCostUsd = (safeOut / 1_000_000) * outputPrice;

  return {
    inputPricePerMillion: inputPrice,
    outputPricePerMillion: outputPrice,
    inputCostUsd,
    outputCostUsd,
    totalCostUsd: inputCostUsd + outputCostUsd,
  };
}

/**
 * IndexedDB-backed persistent store for AI token usage and optional estimated costs.
 * Maintains an in-memory cache for fast synchronous dashboard reads and falls back
 * gracefully when IndexedDB is unavailable.
 */
export class AIUsageHistoryStore {
  private entries: AIUsageHistoryEntry[] = [];
  private initPromise: Promise<AIUsageHistoryEntry[]> | null = null;
  private db: IDBDatabase | null = null;
  private readonly dbName: string;
  private readonly storeName: string;
  private readonly maxEntries: number;
  private readonly listeners = new Set<AIUsageHistoryListener>();

  constructor(options: AIUsageHistoryStoreOptions = {}) {
    this.dbName = options.dbName || DB_NAME;
    this.storeName = options.storeName || STORE_NAME;
    this.maxEntries = options.maxEntries || DEFAULT_MAX_ENTRIES;
  }

  public subscribe(listener: AIUsageHistoryListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notifyListeners(entry: AIUsageHistoryEntry | null): void {
    for (const listener of this.listeners) {
      try {
        listener(entry);
      } catch (err) {
        console.warn('[AIUsageHistoryStore] Listener error:', err);
      }
    }
  }

  public async init(): Promise<AIUsageHistoryEntry[]> {
    if (this.initPromise) {
      return this.initPromise;
    }
    this.initPromise = this.loadFromIndexedDB();
    return this.initPromise;
  }

  public getEntries(): AIUsageHistoryEntry[] {
    return this.entries;
  }

  public async record(
    input: Omit<AIUsageHistoryEntry, 'id' | 'totalTokens' | 'featureLabel'> & {
      totalTokens?: number;
      featureLabel?: string;
    }
  ): Promise<AIUsageHistoryEntry | null> {
    const safeIn = Math.max(0, Math.round(Number(input.inputTokens) || 0));
    const safeOut = Math.max(0, Math.round(Number(input.outputTokens) || 0));
    if (safeIn === 0 && safeOut === 0) {
      return null;
    }

    await this.init();

    const feature = (input.feature || 'llm_chat').trim().toLowerCase() || 'llm_chat';
    const entry: AIUsageHistoryEntry = {
      timestamp: typeof input.timestamp === 'number' && Number.isFinite(input.timestamp) ? input.timestamp : Date.now(),
      feature,
      featureLabel: input.featureLabel || resolveAIUsageFeatureLabel(feature),
      provider: (input.provider || 'Unknown').trim() || 'Unknown',
      protocol: input.protocol,
      model: (input.model || 'unknown').trim() || 'unknown',
      inputTokens: safeIn,
      outputTokens: safeOut,
      totalTokens: typeof input.totalTokens === 'number' ? Math.max(0, Math.round(input.totalTokens)) : safeIn + safeOut,
      ...(typeof input.inputPricePerMillion === 'number' && Number.isFinite(input.inputPricePerMillion)
        ? { inputPricePerMillion: input.inputPricePerMillion }
        : {}),
      ...(typeof input.outputPricePerMillion === 'number' && Number.isFinite(input.outputPricePerMillion)
        ? { outputPricePerMillion: input.outputPricePerMillion }
        : {}),
      ...(typeof input.inputCostUsd === 'number' && Number.isFinite(input.inputCostUsd)
        ? { inputCostUsd: input.inputCostUsd }
        : {}),
      ...(typeof input.outputCostUsd === 'number' && Number.isFinite(input.outputCostUsd)
        ? { outputCostUsd: input.outputCostUsd }
        : {}),
      ...(typeof input.totalCostUsd === 'number' && Number.isFinite(input.totalCostUsd)
        ? { totalCostUsd: input.totalCostUsd }
        : {}),
    };

    const insertedId = await this.persistEntry(entry);
    if (insertedId !== undefined) {
      entry.id = insertedId;
    }
    this.entries.push(entry);

    if (this.entries.length > this.maxEntries) {
      const overflow = this.entries.splice(0, this.entries.length - this.maxEntries);
      for (const old of overflow) {
        if (old.id !== undefined) {
          await this.deleteEntryById(old.id);
        }
      }
    }

    this.notifyListeners(entry);
    return entry;
  }

  public async clear(): Promise<void> {
    await this.init();
    this.entries = [];
    const db = await this.openDatabase();
    if (db) {
      await new Promise<void>((resolve) => {
        try {
          const tx = db.transaction(this.storeName, 'readwrite');
          tx.objectStore(this.storeName).clear();
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
        } catch {
          resolve();
        }
      });
    }
    this.notifyListeners(null);
  }

  public exportAsJson(entries: AIUsageHistoryEntry[] = this.entries): string {
    return JSON.stringify(entries, null, 2);
  }

  public exportAsCsv(entries: AIUsageHistoryEntry[] = this.entries): string {
    const headers = [
      'timestamp',
      'isoDate',
      'feature',
      'featureLabel',
      'provider',
      'protocol',
      'model',
      'inputTokens',
      'outputTokens',
      'totalTokens',
      'inputPricePerMillion',
      'outputPricePerMillion',
      'inputCostUsd',
      'outputCostUsd',
      'totalCostUsd',
    ];
    const escapeCell = (val: unknown): string => {
      if (val === undefined || val === null) return '';
      const str = String(val);
      if (/[",\n\r]/.test(str)) {
        return `"${str.replace(/"/g, '""')}"`;
      }
      return str;
    };
    const rows = entries.map((e) =>
      [
        e.timestamp,
        new Date(e.timestamp).toISOString(),
        e.feature,
        e.featureLabel,
        e.provider,
        e.protocol,
        e.model,
        e.inputTokens,
        e.outputTokens,
        e.totalTokens,
        e.inputPricePerMillion ?? '',
        e.outputPricePerMillion ?? '',
        e.inputCostUsd !== undefined ? e.inputCostUsd.toFixed(6) : '',
        e.outputCostUsd !== undefined ? e.outputCostUsd.toFixed(6) : '',
        e.totalCostUsd !== undefined ? e.totalCostUsd.toFixed(6) : '',
      ]
        .map(escapeCell)
        .join(',')
    );
    return [headers.join(','), ...rows].join('\n');
  }

  private openDatabase(): Promise<IDBDatabase | null> {
    if (typeof indexedDB === 'undefined') {
      return Promise.resolve(null);
    }
    if (this.db) {
      return Promise.resolve(this.db);
    }
    return new Promise((resolve) => {
      try {
        const req = indexedDB.open(this.dbName, DB_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(this.storeName)) {
            const store = db.createObjectStore(this.storeName, {
              keyPath: 'id',
              autoIncrement: true,
            });
            store.createIndex('timestamp', 'timestamp', { unique: false });
            store.createIndex('feature', 'feature', { unique: false });
            store.createIndex('provider', 'provider', { unique: false });
            store.createIndex('model', 'model', { unique: false });
          }
        };
        req.onsuccess = () => {
          this.db = req.result;
          this.db.onclose = () => {
            this.db = null;
          };
          resolve(this.db);
        };
        req.onerror = () => {
          resolve(null);
        };
      } catch {
        resolve(null);
      }
    });
  }

  private async loadFromIndexedDB(): Promise<AIUsageHistoryEntry[]> {
    const db = await this.openDatabase();
    if (!db) return this.entries;

    return new Promise((resolve) => {
      try {
        const tx = db.transaction(this.storeName, 'readonly');
        const store = tx.objectStore(this.storeName);
        const req = store.getAll();
        req.onsuccess = () => {
          const rows = Array.isArray(req.result) ? (req.result as AIUsageHistoryEntry[]) : [];
          rows.sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));
          const trimmed = rows.slice(-this.maxEntries);
          this.entries = trimmed;
          resolve(this.entries);
        };
        req.onerror = () => resolve(this.entries);
      } catch {
        resolve(this.entries);
      }
    });
  }

  private async persistEntry(entry: AIUsageHistoryEntry): Promise<number | undefined> {
    const db = await this.openDatabase();
    if (!db) return undefined;

    return new Promise((resolve) => {
      try {
        const tx = db.transaction(this.storeName, 'readwrite');
        const store = tx.objectStore(this.storeName);
        const req = store.add(entry);
        req.onsuccess = () => {
          resolve(typeof req.result === 'number' ? req.result : undefined);
        };
        req.onerror = () => resolve(undefined);
      } catch {
        resolve(undefined);
      }
    });
  }

  private async deleteEntryById(id: number): Promise<void> {
    const db = await this.openDatabase();
    if (!db) return;

    return new Promise((resolve) => {
      try {
        const tx = db.transaction(this.storeName, 'readwrite');
        tx.objectStore(this.storeName).delete(id);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }
}
