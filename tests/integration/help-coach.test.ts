import { MeshBuilder, NullEngine } from '@babylonjs/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MeshEditorApp } from '../../src/MeshEditorApp';
import { HELP_COACH_PROMPT_TARGETS } from '../../src/services/HelpCoachService';

describe('AI Help Coach Integration Tests', () => {
  let container: HTMLDivElement;
  let engine: NullEngine;
  let app: MeshEditorApp;

  beforeEach(() => {
    localStorage.clear();
    container = document.createElement('div');
    container.id = 'test-help-coach-host';
    document.body.appendChild(container);
    engine = new NullEngine();
    app = new MeshEditorApp({
      container,
      engine,
      layoutMode: 'dock',
      autoShowHelpOnFirstVisit: false,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    if (app) {
      app.dispose();
    }
    container.remove();
  });

  it('builds a dynamic system prompt containing all registered editor tools, prompt targets, workflows, and live scene context', () => {
    const box = MeshBuilder.CreateBox('Hero_Shield', { size: 2 }, app.service.scene);
    app.service.selectMesh(box);

    app.openHelpModal('ask-ai');
    const prompt = app.helpModals.helpCoach.buildSystemPrompt(
      'How do I make a parametric bridge and compress it for Godot?'
    );

    expect(prompt).toContain('Hero_Shield');
    expect(prompt).toContain('dialog-ai-agent');
    expect(prompt).toContain('dialog-parametric-generator');
    expect(prompt).toContain('dialog-game-readiness');
    expect(prompt).toContain('dialog-shader-studio');
    expect(prompt).toContain('[PROMPTABLE:');
    expect(prompt).toContain('RELEVANT CURATED WORKFLOWS:');

    // Every prompt target dialogId exists in registered editor tools
    for (const target of HELP_COACH_PROMPT_TARGETS) {
      expect(app.getToolByDialogId(target.dialogId)).toBeDefined();
    }
  });

  it('switches cleanly between embedded Help Modal tab and non-modal Floating AI Help Coach while preserving chat state', async () => {
    vi.spyOn(app.service.aiAgent, 'isAIConfigured').mockReturnValue(false);
    app.openHelpModal('ask-ai');
    const modalHost = container.querySelector('#helpCoachModalHost') as HTMLElement;
    const floatingHost = container.querySelector('#helpCoachFloatingHost') as HTMLElement;
    const floatingDialog = container.querySelector('#helpCoachDialog') as HTMLElement;

    expect(modalHost.querySelector('#helpCoachApp')).not.toBeNull();
    expect(app.isFloatingHelpCoachOpen()).toBe(false);

    // Ask an offline question (no AI configured) and verify local matches appear
    const input = modalHost.querySelector('#helpCoachInput') as HTMLTextAreaElement;
    input.value = 'How do I compress and export a model?';
    const sendBtn = modalHost.querySelector('#btnHelpCoachSend') as HTMLButtonElement;
    sendBtn.click();

    await vi.waitFor(() => {
      expect(modalHost.textContent).toContain('How do I compress and export a model?');
      expect(modalHost.textContent).toContain('Local Match');
    });

    // Pop out to floating coach
    const floatBtn = modalHost.querySelector('#btnHelpCoachPinFloating') as HTMLButtonElement;
    floatBtn.click();

    expect(app.isHelpModalOpen()).toBe(false);
    expect(app.isFloatingHelpCoachOpen()).toBe(true);
    expect(floatingHost.querySelector('#helpCoachApp')).not.toBeNull();
    expect(floatingHost.textContent).toContain('How do I compress and export a model?');
    expect(
      floatingDialog.classList.contains('is-open') ||
        floatingDialog.hasAttribute('open') ||
        floatingDialog.matches(':popover-open')
    ).toBe(true);

    // Collapse & expand floating coach
    const collapseBtn = floatingDialog.querySelector('#btnCollapseHelpCoach') as HTMLButtonElement;
    collapseBtn.click();
    expect(floatingDialog.classList.contains('is-collapsed')).toBe(true);
    collapseBtn.click();
    expect(floatingDialog.classList.contains('is-collapsed')).toBe(false);

    // Dock back into Help Hub
    const dockBtn = floatingDialog.querySelector('#btnDockHelpCoach') as HTMLButtonElement;
    dockBtn.click();
    expect(app.isFloatingHelpCoachOpen()).toBe(false);
    expect(app.isHelpModalOpen()).toBe(true);
    expect(modalHost.querySelector('#helpCoachApp')).not.toBeNull();
    expect(modalHost.textContent).toContain('How do I compress and export a model?');
  });

  it('executes structured AI responses: Insert Prompt, Insert & Run, sub-tab switching, step completion, and UI spotlight', async () => {
    vi.spyOn(app.service.aiAgent, 'isAIConfigured').mockReturnValue(true);
    vi.spyOn(app.service.aiAgent, 'sendPlainChat').mockResolvedValue(
      JSON.stringify({
        summary: 'Use **AI Material Assist** and **AI Parametric Generator** for this workflow.',
        steps: [
          {
            title: 'Generate Parametric Bridge',
            detail: 'Create a bridge blueprint with live sliders.',
            actions: [
              {
                type: 'prefill_prompt',
                label: 'Bridge Blueprint',
                dialogId: 'dialog-parametric-generator',
                prompt: 'A modular wooden arch bridge with sliders for length, arch height, and plank count',
                allowRun: true,
              },
            ],
          },
          {
            title: 'Create Weathered Wood Material',
            detail: 'Switch to Material AI tab and generate a PBR oak finish.',
            actions: [
              {
                type: 'prefill_prompt',
                label: 'Oak Material Prompt',
                dialogId: 'dialog-material',
                mode: 'create',
                prompt: 'Weathered medieval oak planks with subtle moss and iron bolts',
                allowRun: true,
              },
            ],
          },
        ],
        actions: [
          {
            type: 'highlight_ui',
            label: 'Show Export Menu',
            selector: '#dropdownFile',
          },
        ],
        tips: ['Run Game-Readiness Review before exporting to GLB.'],
      })
    );

    // Intercept run button clicks to verify Insert Prompt vs Insert & Run cleanly
    const parametricRunSpy = vi.fn();
    const materialRunSpy = vi.fn();
    const parametricRunBtn = container.querySelector('#btnParametricGenerateAI') as HTMLButtonElement;
    const materialRunBtn = container.querySelector('#btnAiMaterialGenerate') as HTMLButtonElement;
    parametricRunBtn.addEventListener('click', (e) => {
      e.stopImmediatePropagation();
      parametricRunSpy();
    }, true);
    materialRunBtn.addEventListener('click', (e) => {
      e.stopImmediatePropagation();
      materialRunSpy();
    }, true);

    app.openHelpModal('ask-ai');
    const modalHost = container.querySelector('#helpCoachModalHost') as HTMLElement;
    const input = modalHost.querySelector('#helpCoachInput') as HTMLTextAreaElement;
    input.value = 'Build a wooden bridge with sliders and mossy oak material';
    (modalHost.querySelector('#btnHelpCoachSend') as HTMLButtonElement).click();

    await vi.waitFor(() => {
      expect(modalHost.textContent).toContain('Generate Parametric Bridge');
      expect(modalHost.textContent).toContain('Create Weathered Wood Material');
    });

    // Step 1: Click "Insert Prompt" (auto-run = 0) -> floats coach, opens Parametric Generator, prefills input, does NOT click Run
    const insertOnlyBtn = modalHost.querySelector(
      '[data-coach-action-exec="1"][data-step-idx="0"][data-coach-auto-run="0"]'
    ) as HTMLButtonElement;
    expect(insertOnlyBtn).not.toBeNull();
    insertOnlyBtn.click();

    expect(app.isFloatingHelpCoachOpen()).toBe(true);
    expect(app.isHelpModalOpen()).toBe(false);
    expect(app.isDialogOpen('dialog-parametric-generator')).toBe(true);
    expect((container.querySelector('#parametricPromptInput') as HTMLTextAreaElement).value).toBe(
      'A modular wooden arch bridge with sliders for length, arch height, and plank count'
    );
    expect(parametricRunSpy).not.toHaveBeenCalled();

    // Step 1 should be marked done in the floating coach checklist
    const floatingHost = container.querySelector('#helpCoachFloatingHost') as HTMLElement;
    const firstStepEl = floatingHost.querySelectorAll('.help-coach-step')[0];
    expect(firstStepEl.classList.contains('is-done')).toBe(true);

    // Step 2: Click "Insert & Run" (auto-run = 1) -> opens Material dialog, activates AI tab, fills prompt, clicks Run!
    const insertAndRunBtn = floatingHost.querySelector(
      '[data-coach-action-exec="1"][data-step-idx="1"][data-coach-auto-run="1"]'
    ) as HTMLButtonElement;
    expect(insertAndRunBtn).not.toBeNull();
    insertAndRunBtn.click();

    expect(app.isDialogOpen('dialog-material')).toBe(true);
    expect(container.querySelector('#matTabAI')?.getAttribute('aria-selected')).toBe('true');
    expect((container.querySelector('#aiMaterialPromptInput') as HTMLTextAreaElement).value).toBe(
      'Weathered medieval oak planks with subtle moss and iron bolts'
    );
    expect(materialRunSpy).toHaveBeenCalledTimes(1);

    // Standalone action: Show in UI spotlight
    const dropdownFile = container.querySelector('#dropdownFile') as HTMLElement;
    vi.spyOn(dropdownFile, 'getBoundingClientRect').mockReturnValue({
      left: 80,
      top: 10,
      width: 60,
      height: 28,
      right: 140,
      bottom: 38,
      x: 80,
      y: 10,
      toJSON: () => ({}),
    } as DOMRect);

    const spotlightBtn = floatingHost.querySelector(
      '[data-coach-action-exec="1"][data-step-idx=""]'
    ) as HTMLButtonElement;
    expect(spotlightBtn).not.toBeNull();
    spotlightBtn.click();

    const spotlight = container.querySelector('#helpTourSpotlight') as HTMLElement;
    const badge = container.querySelector('#helpSpotlightBadge') as HTMLElement;
    expect(spotlight.style.display).toBe('block');
    expect(badge.style.display).toBe('inline-flex');
    expect(badge.textContent).toContain('Show Export Menu');
  });

  it('supports prefilling Asset Pack theme and secondary requested items list', () => {
    const ok = app.helpModals.helpCoach.executeAction(
      {
        type: 'prefill_prompt',
        label: 'Medieval Tavern Pack',
        dialogId: 'dialog-asset-pack',
        prompt: 'Stylized medieval tavern props with weathered oak and forged iron',
        secondaryText: 'wooden barrel, iron lantern, tavern mug, treasure chest',
        allowRun: false,
      },
      { autoRun: false }
    );

    expect(ok).toBe(true);
    expect(app.isDialogOpen('dialog-asset-pack')).toBe(true);
    expect((container.querySelector('#assetPackThemeInput') as HTMLTextAreaElement).value).toBe(
      'Stylized medieval tavern props with weathered oak and forged iron'
    );
    expect((container.querySelector('#assetPackRequestedItemsInput') as HTMLTextAreaElement).value).toBe(
      'wooden barrel, iron lantern, tavern mug, treasure chest'
    );
  });

  it('launches floating AI Help Coach directly from individual tool help popups', () => {
    app.showToolHelp('dialog-voxel-painter');
    const askCoachBtn = container.querySelector('#btnAskCoachToolHelp') as HTMLButtonElement;
    expect(askCoachBtn).not.toBeNull();
    askCoachBtn.click();

    expect(app.isFloatingHelpCoachOpen()).toBe(true);
    const input = container.querySelector('#helpCoachInput') as HTMLTextAreaElement;
    expect(input.value).toContain('Voxel Painter');
  });
});
