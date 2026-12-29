import { NullEngine } from '@babylonjs/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MeshEditorApp } from '../../src/MeshEditorApp';

describe('Code Editor Modal Integration Tests', () => {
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

  it('wires Code Editor trigger buttons for all genuine code textareas', () => {
    const expectedTargets = [
      { id: 'parametricCodeEditor', lang: 'javascript' },
      { id: 'shaderStudioVertexInput', lang: 'glsl' },
      { id: 'shaderStudioFragmentInput', lang: 'glsl' },
      { id: 'ngeJsonTextarea', lang: 'json' },
      { id: 'nmeJsonTextarea', lang: 'json' },
    ];

    for (const item of expectedTargets) {
      const textarea = container.querySelector<HTMLTextAreaElement>(`#${item.id}`);
      const trigger = container.querySelector<HTMLButtonElement>(
        `[data-code-editor-target="${item.id}"]`
      );
      expect(textarea, `textarea #${item.id} should exist`).not.toBeNull();
      expect(trigger, `trigger button for #${item.id} should exist`).not.toBeNull();
      expect(trigger?.getAttribute('data-code-editor-lang')).toBe(item.lang);
    }
  });

  it('opens CodeMirror modal with textarea code and writes changes back on Apply', () => {
    const textarea = container.querySelector<HTMLTextAreaElement>('#shaderStudioFragmentInput')!;
    const trigger = container.querySelector<HTMLButtonElement>(
      '[data-code-editor-target="shaderStudioFragmentInput"]'
    )!;
    const modal = container.querySelector<HTMLDialogElement>('#codeEditorModal')!;
    const btnApply = container.querySelector<HTMLButtonElement>('#btnApplyCodeEditor')!;
    const langBadge = container.querySelector<HTMLElement>('#codeEditorLanguageBadge')!;

    textarea.value = 'void main() { gl_FragColor = vec4(1.0); }';
    const onInput = vi.fn();
    const onChange = vi.fn();
    textarea.addEventListener('input', onInput);
    textarea.addEventListener('change', onChange);

    trigger.click();

    expect(modal.hasAttribute('open')).toBe(true);
    expect(langBadge.textContent?.trim()).toBe('GLSL');
    expect(app.codeEditorModal.getCurrentCode()).toBe('void main() { gl_FragColor = vec4(1.0); }');

    // Simulate edit directly in CodeMirror editor view
    const cmContent = modal.querySelector('.cm-content');
    expect(cmContent).not.toBeNull();

    // Update code via CodeMirror EditorView state through open() with initialValue or direct edit
    app.openCodeEditorModal({
      targetTextarea: textarea,
      initialValue: 'void main() { gl_FragColor = vec4(0.0, 1.0, 0.0, 1.0); }',
      language: 'glsl',
      title: 'Fragment Shader (GLSL)',
    });

    btnApply.click();

    expect(modal.hasAttribute('open')).toBe(false);
    expect(textarea.value).toBe('void main() { gl_FragColor = vec4(0.0, 1.0, 0.0, 1.0); }');
    expect(onInput).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('discards edits when clicking Cancel', () => {
    const textarea = container.querySelector<HTMLTextAreaElement>('#parametricCodeEditor')!;
    const modal = container.querySelector<HTMLDialogElement>('#codeEditorModal')!;
    const btnCancel = container.querySelector<HTMLButtonElement>('#btnCancelCodeEditor')!;

    textarea.value = 'const x = 1;';
    app.openCodeEditorModal({
      targetTextarea: textarea,
      initialValue: 'const x = 999;',
      language: 'javascript',
      title: 'Parametric Generator Script',
    });

    expect(modal.hasAttribute('open')).toBe(true);
    btnCancel.click();

    expect(modal.hasAttribute('open')).toBe(false);
    expect(textarea.value).toBe('const x = 1;');
  });

  it('keeps only Apply and Cancel buttons in the Code Editor dialog', () => {
    const modal = container.querySelector<HTMLDialogElement>('#codeEditorModal')!;
    const buttons = Array.from(modal.querySelectorAll('button')).map((b) => b.id);
    expect(buttons).toEqual(['btnCancelCodeEditor', 'btnApplyCodeEditor']);
  });
});
