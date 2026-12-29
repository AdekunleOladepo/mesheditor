import { closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { javascript } from '@codemirror/lang-javascript';
import { json } from '@codemirror/lang-json';
import {
  bracketMatching,
  foldGutter,
  foldKeymap,
  HighlightStyle,
  indentOnInput,
  StreamLanguage,
  syntaxHighlighting,
} from '@codemirror/language';
import { shader } from '@codemirror/legacy-modes/mode/clike';
import { highlightSelectionMatches, searchKeymap } from '@codemirror/search';
import { EditorState, Extension } from '@codemirror/state';
import {
  crosshairCursor,
  drawSelection,
  dropCursor,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
  rectangularSelection,
} from '@codemirror/view';
import { tags } from '@lezer/highlight';
import type { MeshEditorAppHost } from './MeshEditorAppHost';

export type CodeEditorLanguage = 'javascript' | 'json' | 'glsl' | 'text';

export interface OpenCodeEditorModalOptions {
  /** Target textarea element (or its element ID) whose value will be edited and updated on Apply */
  targetTextarea?: HTMLTextAreaElement | string | null;
  /** Optional explicit initial code value (defaults to targetTextarea.value) */
  initialValue?: string;
  /** Dialog header title */
  title?: string;
  /** Syntax highlighting language */
  language?: CodeEditorLanguage;
  /** Optional callback invoked when the user clicks Apply */
  onApply?: (code: string) => void;
  /** Optional callback invoked when the user clicks Cancel or dismisses */
  onCancel?: () => void;
}

const LANGUAGE_LABELS: Record<CodeEditorLanguage, string> = {
  javascript: 'JavaScript',
  json: 'JSON',
  glsl: 'GLSL',
  text: 'Plain Text',
};

const codeEditorHighlightStyle = HighlightStyle.define([
  { tag: [tags.keyword, tags.controlKeyword, tags.definitionKeyword, tags.moduleKeyword], color: 'var(--cm-keyword, #ff7b72)' },
  { tag: [tags.typeName, tags.className, tags.namespace], color: 'var(--cm-type, #ffa657)' },
  { tag: [tags.function(tags.variableName), tags.function(tags.propertyName)], color: 'var(--cm-function, #d2a8ff)' },
  { tag: [tags.string, tags.special(tags.string)], color: 'var(--cm-string, #a5d6ff)' },
  { tag: [tags.number, tags.bool, tags.atom, tags.null], color: 'var(--cm-number, #79c0ff)' },
  { tag: [tags.comment, tags.lineComment, tags.blockComment], color: 'var(--cm-comment, #8b949e)', fontStyle: 'italic' },
  { tag: [tags.propertyName, tags.attributeName], color: 'var(--cm-property, #79c0ff)' },
  { tag: [tags.operator, tags.punctuation, tags.bracket], color: 'var(--cm-operator, #c9d1d9)' },
  { tag: [tags.meta, tags.processingInstruction], color: 'var(--cm-meta, #ffa657)' },
  { tag: [tags.invalid], color: 'var(--danger-color, #f85149)', textDecoration: 'underline wavy' },
]);

const codeEditorBaseTheme = EditorView.theme({
  '&': {
    height: '100%',
    backgroundColor: 'var(--bg-well)',
    color: 'var(--text-primary)',
    fontFamily: "ui-monospace, SFMono-Regular, 'SF Mono', Menlo, Consolas, 'Liberation Mono', monospace",
    fontSize: '13px',
    lineHeight: '1.55',
  },
  '.cm-scroller': {
    overflow: 'auto',
    fontFamily: 'inherit',
  },
  '.cm-content': {
    caretColor: 'var(--accent-color)',
    padding: '12px 0',
    userSelect: 'text',
  },
  '.cm-line': {
    padding: '0 14px',
  },
  '.cm-cursor, .cm-dropCursor': {
    borderLeftColor: 'var(--accent-color)',
    borderLeftWidth: '2px',
  },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': {
    backgroundColor: 'color-mix(in srgb, var(--accent-color) 28%, transparent)',
  },
  '.cm-activeLine': {
    backgroundColor: 'color-mix(in srgb, var(--text-primary) 5%, transparent)',
  },
  '.cm-gutters': {
    backgroundColor: 'var(--bg-panel)',
    color: 'var(--text-muted)',
    borderRight: '1px solid var(--border-color)',
    minWidth: '46px',
  },
  '.cm-activeLineGutter': {
    backgroundColor: 'color-mix(in srgb, var(--accent-color) 14%, transparent)',
    color: 'var(--text-primary)',
  },
  '.cm-foldPlaceholder': {
    backgroundColor: 'var(--bg-surface)',
    border: '1px solid var(--border-color)',
    color: 'var(--text-secondary)',
    borderRadius: '4px',
    padding: '0 4px',
  },
  '.cm-matchingBracket': {
    backgroundColor: 'color-mix(in srgb, var(--accent-color) 22%, transparent)',
    outline: '1px solid color-mix(in srgb, var(--accent-color) 55%, transparent)',
  },
  '.cm-selectionMatch': {
    backgroundColor: 'color-mix(in srgb, var(--warning-color) 20%, transparent)',
  },
  '.cm-panels': {
    backgroundColor: 'var(--bg-panel)',
    color: 'var(--text-primary)',
    borderColor: 'var(--border-color)',
  },
  '.cm-panels.cm-panels-top': {
    borderBottom: '1px solid var(--border-color)',
  },
  '.cm-panels.cm-panels-bottom': {
    borderTop: '1px solid var(--border-color)',
  },
  '.cm-searchMatch': {
    backgroundColor: 'color-mix(in srgb, var(--warning-color) 28%, transparent)',
    outline: '1px solid color-mix(in srgb, var(--warning-color) 65%, transparent)',
  },
  '.cm-searchMatch.cm-searchMatch-selected': {
    backgroundColor: 'color-mix(in srgb, var(--accent-color) 35%, transparent)',
  },
  '.cm-textfield': {
    backgroundColor: 'var(--bg-well)',
    color: 'var(--text-primary)',
    border: '1px solid var(--border-color)',
    borderRadius: '4px',
    padding: '2px 6px',
  },
  '.cm-button': {
    backgroundImage: 'none',
    backgroundColor: 'var(--bg-surface)',
    color: 'var(--text-primary)',
    border: '1px solid var(--border-color)',
    borderRadius: '4px',
    padding: '2px 8px',
    cursor: 'pointer',
  },
  '.cm-button:hover': {
    backgroundColor: 'var(--bg-surface-hover)',
  },
  '&.cm-focused': {
    outline: 'none',
  },
});

function resolveLanguageExtension(lang: CodeEditorLanguage): Extension {
  switch (lang) {
    case 'javascript':
      return javascript({ jsx: false, typescript: false });
    case 'json':
      return json();
    case 'glsl':
      return StreamLanguage.define(shader);
    default:
      return [];
  }
}

export function normalizeCodeEditorLanguage(raw?: string | null): CodeEditorLanguage {
  const value = (raw || '').trim().toLowerCase();
  if (value === 'js' || value === 'javascript' || value === 'ts' || value === 'typescript') {
    return 'javascript';
  }
  if (value === 'json') {
    return 'json';
  }
  if (value === 'glsl' || value === 'shader' || value === 'vert' || value === 'frag') {
    return 'glsl';
  }
  return 'text';
}

/**
 * Reusable large Code Editor Modal powered by CodeMirror 6.
 *
 * Supports JavaScript, GLSL, and JSON syntax highlighting, works inside Shadow DOM
 * Web Components, syncs with Mesh Editor's runtime CSS design tokens, and writes
 * changes back to the originating `<textarea>` only when the user clicks Apply.
 */
export class CodeEditorModalService {
  private isInitialized = false;
  private editorView: EditorView | null = null;
  private activeTextarea: HTMLTextAreaElement | null = null;
  private activeOptions: OpenCodeEditorModalOptions = {};
  private didApply = false;
  private delegatedClickHandler: ((e: Event) => void) | null = null;

  constructor(private readonly app: MeshEditorAppHost) {}

  private getModal(): HTMLDialogElement | null {
    return (
      this.app.getElement<HTMLDialogElement>('codeEditorModal') ||
      (document.getElementById('codeEditorModal') as HTMLDialogElement | null)
    );
  }

  public isOpen(): boolean {
    const modal = this.getModal();
    return Boolean(modal && (modal.open || modal.hasAttribute('open')));
  }

  public init(): void {
    if (this.isInitialized) return;
    this.isInitialized = true;

    const modal = this.getModal();
    const btnApply = this.app.getElement<HTMLButtonElement>('btnApplyCodeEditor');
    const btnCancel = this.app.getElement<HTMLButtonElement>('btnCancelCodeEditor');

    btnApply?.addEventListener('click', () => {
      this.applyAndClose();
    });

    btnCancel?.addEventListener('click', () => {
      this.cancelAndClose();
    });

    modal?.addEventListener('close', () => {
      const returnValue = modal.returnValue;
      modal.returnValue = '';
      const wasApplied = this.didApply || returnValue === 'apply';
      const onCancel = this.activeOptions.onCancel;
      this.destroyEditorView();
      this.activeTextarea = null;
      this.activeOptions = {};
      this.didApply = false;
      if (!wasApplied) {
        onCancel?.();
      }
    });

    // Delegate clicks on any button carrying [data-code-editor-target]
    this.delegatedClickHandler = (event: Event) => {
      const target = event.target as HTMLElement | null;
      const trigger = target?.closest<HTMLElement>('[data-code-editor-target]');
      if (!trigger) return;
      const targetId = trigger.getAttribute('data-code-editor-target');
      if (!targetId) return;
      event.preventDefault();
      event.stopPropagation();
      const lang = normalizeCodeEditorLanguage(trigger.getAttribute('data-code-editor-lang'));
      const title = trigger.getAttribute('data-code-editor-title') || 'Code Editor';
      this.open({
        targetTextarea: targetId,
        language: lang,
        title,
      });
    };
    this.app.rootContainer.addEventListener('click', this.delegatedClickHandler);
  }

  public open(options: OpenCodeEditorModalOptions): boolean {
    this.init();
    const modal = this.getModal();
    const host = this.app.getElement<HTMLElement>('codeEditorHost');
    if (!modal || !host) {
      this.app.showToast('Code Editor dialog is unavailable.', 'warning');
      return false;
    }

    let textarea: HTMLTextAreaElement | null = null;
    if (typeof options.targetTextarea === 'string') {
      textarea = this.app.getElement<HTMLTextAreaElement>(options.targetTextarea);
    } else if (options.targetTextarea instanceof HTMLTextAreaElement) {
      textarea = options.targetTextarea;
    }

    const language = normalizeCodeEditorLanguage(options.language);
    const title = options.title || 'Code Editor';
    const initialCode =
      typeof options.initialValue === 'string'
        ? options.initialValue
        : textarea?.value ?? '';

    this.activeTextarea = textarea;
    this.activeOptions = options;
    this.didApply = false;

    const titleEl = this.app.getElement<HTMLElement>('codeEditorModalTitleText');
    if (titleEl) {
      titleEl.textContent = title;
    }
    const langBadgeEl = this.app.getElement<HTMLElement>('codeEditorLanguageBadge');
    if (langBadgeEl) {
      langBadgeEl.textContent = LANGUAGE_LABELS[language];
    }

    this.destroyEditorView();
    host.textContent = '';

    const updateCursorStatus = (state: EditorState) => {
      const statusEl = this.app.getElement<HTMLElement>('codeEditorCursorStatus');
      if (!statusEl) return;
      const head = state.selection.main.head;
      const line = state.doc.lineAt(head);
      const col = head - line.from + 1;
      statusEl.textContent = `Ln ${line.number}, Col ${col} · ${state.doc.lines} lines`;
    };

    const extensions: Extension[] = [
      lineNumbers(),
      highlightActiveLineGutter(),
      highlightSpecialChars(),
      history(),
      foldGutter(),
      drawSelection(),
      dropCursor(),
      EditorState.allowMultipleSelections.of(true),
      indentOnInput(),
      syntaxHighlighting(codeEditorHighlightStyle),
      bracketMatching(),
      closeBrackets(),
      rectangularSelection(),
      crosshairCursor(),
      highlightActiveLine(),
      highlightSelectionMatches(),
      resolveLanguageExtension(language),
      codeEditorBaseTheme,
      keymap.of([
        ...closeBracketsKeymap,
        ...defaultKeymap,
        ...searchKeymap,
        ...historyKeymap,
        ...foldKeymap,
        indentWithTab,
        {
          key: 'Mod-Enter',
          run: () => {
            this.applyAndClose();
            return true;
          },
        },
      ]),
      EditorView.updateListener.of((update) => {
        if (update.selectionSet || update.docChanged) {
          updateCursorStatus(update.state);
        }
      }),
    ];

    const state = EditorState.create({
      doc: initialCode,
      extensions,
    });

    const rootNode = this.app.rootContainer.getRootNode();
    const cmRoot =
      typeof ShadowRoot !== 'undefined' && rootNode instanceof ShadowRoot
        ? rootNode
        : rootNode instanceof Document
          ? rootNode
          : document;

    this.editorView = new EditorView({
      state,
      parent: host,
      root: cmRoot,
    });

    updateCursorStatus(state);

    if (!modal.open) {
      if (typeof modal.showModal === 'function') {
        modal.showModal();
      } else {
        modal.setAttribute('open', '');
      }
    }

    this.app.refreshIcons(modal);
    requestAnimationFrame(() => {
      this.editorView?.focus();
    });

    return true;
  }

  public getCurrentCode(): string {
    return this.editorView ? this.editorView.state.doc.toString() : '';
  }

  public applyAndClose(): void {
    const modal = this.getModal();
    const nextCode = this.getCurrentCode();
    const targetTextarea = this.activeTextarea;
    const onApply = this.activeOptions.onApply;

    this.didApply = true;

    if (targetTextarea) {
      targetTextarea.value = nextCode;
      targetTextarea.dispatchEvent(new Event('input', { bubbles: true }));
      targetTextarea.dispatchEvent(new Event('change', { bubbles: true }));
    }

    onApply?.(nextCode);

    if (modal && modal.open) {
      if (typeof modal.close === 'function') {
        modal.close('apply');
      } else {
        modal.removeAttribute('open');
        this.destroyEditorView();
      }
    } else {
      this.destroyEditorView();
    }
  }

  public cancelAndClose(): void {
    const modal = this.getModal();
    this.didApply = false;
    if (modal && modal.open) {
      if (typeof modal.close === 'function') {
        modal.close('cancel');
      } else {
        modal.removeAttribute('open');
        this.destroyEditorView();
      }
    } else {
      this.destroyEditorView();
    }
  }

  private destroyEditorView(): void {
    if (this.editorView) {
      this.editorView.destroy();
      this.editorView = null;
    }
  }

  public dispose(): void {
    this.destroyEditorView();
    if (this.delegatedClickHandler) {
      this.app.rootContainer.removeEventListener('click', this.delegatedClickHandler);
      this.delegatedClickHandler = null;
    }
    this.isInitialized = false;
  }
}
