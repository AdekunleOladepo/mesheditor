import { NullEngine } from '@babylonjs/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MeshEditorApp } from '../../src/MeshEditorApp';
import {
  AIUsageHistoryStore,
  computeAIUsageCost,
  resolveAIProviderLabel,
  resolveAIUsageFeatureLabel,
} from '../../src/services/AIUsageHistoryStore';
import { normalizeCanvasColor } from '../../src/services/AIUsageDashboardModalService';

describe('AI Usage History & Dashboard Integration Tests', () => {
  let container: HTMLElement;
  let engine: NullEngine;
  let app: MeshEditorApp;

  beforeEach(() => {
    localStorage.clear();
    container = document.createElement('div');
    container.id = 'test-host';
    document.body.appendChild(container);

    engine = new NullEngine();
    app = new MeshEditorApp({
      container,
      engine,
    });
  });

  afterEach(() => {
    app.dispose();
    container.remove();
  });

  it('computes token cost accurately only when pricing is configured', () => {
    expect(computeAIUsageCost(1000, 500)).toBeNull();
    expect(computeAIUsageCost(1000, 500, 0, 0)).toBeNull();

    const cost = computeAIUsageCost(500_000, 100_000, 3.0, 15.0);
    expect(cost).not.toBeNull();
    expect(cost!.inputCostUsd).toBeCloseTo(1.5, 6);
    expect(cost!.outputCostUsd).toBeCloseTo(1.5, 6);
    expect(cost!.totalCostUsd).toBeCloseTo(3.0, 6);
  });

  it('resolves provider labels and feature labels cleanly', () => {
    expect(resolveAIUsageFeatureLabel('shader_studio')).toBe('Shader Studio');
    expect(resolveAIUsageFeatureLabel('custom_workflow')).toBe('Custom Workflow');
    expect(
      resolveAIProviderLabel({
        protocol: 'anthropic',
        baseUrl: 'https://api.anthropic.com/v1',
        model: 'claude-sonnet-4-5',
      })
    ).toMatch(/Anthropic|Claude/i);
  });

  it('records token usage and cost automatically at the lowest LLM layer (callChatCompletions)', async () => {
    const aiAgent = app.service.aiAgent;
    await aiAgent.usageHistoryStore.clear();

    aiAgent.saveConfig({
      protocol: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      apiKey: 'sk-test-usage',
      model: 'gpt-4.1',
      inputTokenPricePerMillion: 2.0,
      outputTokenPricePerMillion: 8.0,
    });

    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        model: 'gpt-4.1',
        choices: [{ message: { role: 'assistant', content: 'Shader ready!' } }],
        usage: {
          prompt_tokens: 1200,
          completion_tokens: 300,
          total_tokens: 1500,
        },
      }),
    });
    (aiAgent as any).customFetch = mockFetch;

    const reply = await aiAgent.sendPlainChat(
      [{ role: 'user', content: 'Write a glow shader' }],
      undefined,
      'shader_studio'
    );
    expect(reply).toBe('Shader ready!');

    // Wait for async store persistence microtask
    await new Promise((r) => setTimeout(r, 10));

    const entries = aiAgent.usageHistoryStore.getEntries();
    expect(entries).toHaveLength(1);
    expect(entries[0].feature).toBe('shader_studio');
    expect(entries[0].featureLabel).toBe('Shader Studio');
    expect(entries[0].model).toBe('gpt-4.1');
    expect(entries[0].inputTokens).toBe(1200);
    expect(entries[0].outputTokens).toBe(300);
    expect(entries[0].totalTokens).toBe(1500);
    expect(entries[0].inputCostUsd).toBeCloseTo((1200 / 1_000_000) * 2.0, 8);
    expect(entries[0].outputCostUsd).toBeCloseTo((300 / 1_000_000) * 8.0, 8);
    expect(entries[0].totalCostUsd).toBeCloseTo(
      (1200 / 1_000_000) * 2.0 + (300 / 1_000_000) * 8.0,
      8
    );
  });

  it('places AI Usage Dashboard button next to Settings and renders KPIs & table when opened', async () => {
    const btnDashboard = container.querySelector<HTMLButtonElement>('#btnAIUsageDashboard');
    const btnSettings = container.querySelector<HTMLButtonElement>('#btnSettings');
    const modal = container.querySelector<HTMLDialogElement>('#aiUsageDashboardModal');

    expect(btnDashboard).not.toBeNull();
    expect(btnSettings).not.toBeNull();
    expect(btnDashboard?.nextElementSibling).toBe(btnSettings);
    expect(modal).not.toBeNull();

    const store = app.service.aiAgent.usageHistoryStore;
    await store.clear();
    await store.record({
      timestamp: Date.now() - 60_000,
      feature: 'ai_agent',
      provider: 'OpenAI',
      protocol: 'openai',
      model: 'gpt-4.1',
      inputTokens: 4000,
      outputTokens: 1000,
      inputPricePerMillion: 2,
      outputPricePerMillion: 8,
      inputCostUsd: 0.008,
      outputCostUsd: 0.008,
      totalCostUsd: 0.016,
    });
    await store.record({
      timestamp: Date.now(),
      feature: 'parametric_generator',
      provider: 'Anthropic',
      protocol: 'anthropic',
      model: 'claude-sonnet-4-5',
      inputTokens: 2500,
      outputTokens: 500,
    });

    await app.openAIUsageDashboardModal();

    expect(modal?.hasAttribute('open')).toBe(true);
    expect(container.querySelector('#aiUsageEmptyState')?.hasAttribute('hidden')).toBe(true);
    expect(container.querySelector('#aiUsageKpiTotalTokens')?.textContent).toBe('8,000');
    expect(container.querySelector('#aiUsageKpiRequests')?.textContent).toBe('2');
    expect(container.querySelector('#aiUsageKpiCost')?.textContent).toBe('$0.0160');

    const rows = container.querySelectorAll('#aiUsageRecentTableBody tr');
    expect(rows.length).toBe(2);

    const csv = store.exportAsCsv();
    expect(csv).toContain('parametric_generator');
    expect(csv).toContain('claude-sonnet-4-5');
    expect(csv).toContain('0.016000');
  });

  it('supports isolated AIUsageHistoryStore export & clear without IndexedDB', async () => {
    const store = new AIUsageHistoryStore({ dbName: 'test_ai_usage_isolated_db' });
    await store.record({
      timestamp: 1700000000000,
      feature: 'help_coach',
      provider: 'Gemini',
      protocol: 'gemini',
      model: 'gemini-2.5-flash',
      inputTokens: 500,
      outputTokens: 250,
    });
    expect(store.getEntries()).toHaveLength(1);
    expect(JSON.parse(store.exportAsJson())).toHaveLength(1);
    await store.clear();
    expect(store.getEntries()).toHaveLength(0);
  });

  it('normalizes modern CSS theme colors so Chart.js never receives unresolved light-dark() or color-mix() strings', () => {
    expect(normalizeCanvasColor('#2f81f7')).toBe('#2f81f7');
    expect(normalizeCanvasColor('rgb(47, 129, 247)')).toBe('rgb(47, 129, 247)');
    expect(normalizeCanvasColor('rgba(47, 129, 247, 0.5)')).toBe('rgba(47, 129, 247, 0.5)');
    expect(normalizeCanvasColor('color(srgb 0.1843 0.5059 0.9686)')).toBe('rgb(47, 129, 247)');
    expect(normalizeCanvasColor('color(srgb 0.9412 0.9647 0.9882 / 0.15)')).toBe('rgba(240, 246, 252, 0.15)');

    // Unresolved CSS functions must be rejected so palette falls back to valid Canvas colors instead of black
    expect(normalizeCanvasColor('light-dark(#0969da, #2f81f7)')).toBeNull();
    expect(normalizeCanvasColor('color-mix(in srgb, var(--text-primary) 68%, var(--bg-primary))')).toBeNull();
    expect(normalizeCanvasColor('var(--ui-accent-dark)')).toBeNull();

    // When container has raw light-dark() CSS variables, getThemePalette must never return light-dark() or black
    app.rootContainer.style.setProperty('--accent-color', 'light-dark(#0969da, #2f81f7)');
    app.rootContainer.style.setProperty('--text-secondary', 'color-mix(in srgb, #f0f6fc 68%, #0b0e14)');
    const palette = (app.aiUsageDashboardModal as any).getThemePalette();
    expect(palette.accent).not.toContain('light-dark');
    expect(palette.accent).toBe('#2f81f7');
    expect(palette.textSecondary).not.toContain('color-mix');

    // When a custom plain hex accent color is set, palette picks it up cleanly
    app.rootContainer.style.setProperty('--accent-color', '#ff6600');
    const customPalette = (app.aiUsageDashboardModal as any).getThemePalette();
    expect(customPalette.accent).toBe('#ff6600');
    expect(customPalette.inputBar).toBe('#ff6600');
  });
});
