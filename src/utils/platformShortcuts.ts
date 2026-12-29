/**
 * Platform-aware keyboard shortcut detection and formatting helpers.
 * Displays Apple symbols (⌘, ⇧, ⌥, ⌃) on macOS and standard Control/Shift/Alt labels on Windows & Linux.
 */

export function isMacPlatform(): boolean {
  if (typeof window !== 'undefined') {
    const electronPlatform = (window as any).meshEditorElectron?.platform;
    if (typeof electronPlatform === 'string' && electronPlatform.length > 0) {
      return electronPlatform === 'darwin';
    }
  }
  if (typeof navigator !== 'undefined') {
    const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
    const platform = nav.userAgentData?.platform || nav.platform || nav.userAgent || '';
    return /mac|darwin|iphone|ipad|ipod/i.test(platform);
  }
  return false;
}

export function formatPrimaryModifier(isMac: boolean = isMacPlatform()): string {
  return isMac ? 'Cmd' : 'Ctrl';
}

export function formatPrimaryShortcut(
  key: string,
  options?: { shift?: boolean; alt?: boolean; symbol?: boolean; isMac?: boolean }
): string {
  const isMac = options?.isMac ?? isMacPlatform();
  const shift = Boolean(options?.shift);
  const alt = Boolean(options?.alt);

  if (isMac) {
    if (options?.symbol) {
      return `${alt ? '⌥' : ''}${shift ? '⇧' : ''}⌘${key}`;
    }
    const parts: string[] = ['Cmd'];
    if (shift) parts.push('Shift');
    if (alt) parts.push('Option');
    parts.push(key);
    return parts.join('+');
  }

  const parts: string[] = ['Ctrl'];
  if (alt) parts.push('Alt');
  if (shift) parts.push('Shift');
  parts.push(key);
  return parts.join('+');
}

/**
 * Formats a compact shortcut badge (such as '⌘S', '⇧⌘S', '⇧Z', '⌥A', 'Ctrl+Shift+S')
 * for the active operating system.
 */
export function formatPlatformShortcut(shortcut: string, isMac: boolean = isMacPlatform()): string {
  if (!shortcut) return shortcut;
  const trimmed = shortcut.trim();
  if (!trimmed) return trimmed;

  // Handle combined dual-platform labels like "Cmd+S / Ctrl+S" or "Cmd+Shift+Z / Cmd+Y"
  if (trimmed.includes(' / ')) {
    const parts = trimmed.split(/\s*\/\s*/);
    if (parts.length === 2) {
      const [first, second] = parts;
      if (/\bCmd\b/i.test(first) && /\bCtrl\b/i.test(second)) {
        return isMac ? first : second;
      }
      if (/\bCtrl\b/i.test(first) && /\bCmd\b/i.test(second)) {
        return isMac ? second : first;
      }
      if (/\bCmd\+Shift\+Z\b/i.test(first) && /\bCmd\+Y\b/i.test(second)) {
        return isMac ? 'Cmd+Shift+Z' : 'Ctrl+Y';
      }
    }
  }

  if (isMac) {
    // Preserve Apple symbol shortcuts on macOS; normalize explicit "Cmd/Ctrl+..." to "Cmd+..."
    return trimmed
      .replace(/\b(?:Cmd\/Ctrl|Ctrl\/Cmd)\+/gi, 'Cmd+')
      .replace(/\b(?:Cmd\/Ctrl|Ctrl\/Cmd)\b/gi, 'Cmd');
  }

  // On Windows / Linux: translate Apple modifier glyphs (⌘, ⌃, ⌥, ⇧) into Ctrl/Alt/Shift+
  if (/[⌘⇧⌥⌃]/.test(trimmed)) {
    const hasCtrl = trimmed.includes('⌘') || trimmed.includes('⌃');
    const hasAlt = trimmed.includes('⌥');
    const hasShift = trimmed.includes('⇧');
    const keyPart = trimmed.replace(/[⌘⇧⌥⌃]/g, '').replace(/^\++/, '').trim();
    const parts: string[] = [];
    if (hasCtrl) parts.push('Ctrl');
    if (hasAlt) parts.push('Alt');
    if (hasShift) parts.push('Shift');
    if (keyPart) parts.push(keyPart);
    return parts.join('+');
  }

  // Translate textual Mac shortcuts ("Cmd+...", "Shift+Cmd+...", "Option+Cmd+...", "Cmd/Ctrl+...") to Ctrl on Windows/Linux
  return trimmed
    .replace(/\b(?:Cmd\/Ctrl|Ctrl\/Cmd)\+/gi, 'Ctrl+')
    .replace(/\b(?:Cmd\/Ctrl|Ctrl\/Cmd)\b/gi, 'Ctrl')
    .replace(/\b(?:Option|Alt)\+Cmd\+/gi, 'Ctrl+Alt+')
    .replace(/\bCmd\+(?:Option|Alt)\+/gi, 'Ctrl+Alt+')
    .replace(/\bShift\+Cmd\+/gi, 'Ctrl+Shift+')
    .replace(/\bCmd\+Shift\+/gi, 'Ctrl+Shift+')
    .replace(/\bCmd\+/gi, 'Ctrl+')
    .replace(/\bCmd\b/g, 'Ctrl');
}

/**
 * Localizes shortcut mentions inside tooltips, placeholders, and help text for the current OS.
 */
export function localizeShortcutHintText(text: string, isMac: boolean = isMacPlatform()): string {
  if (!text) return text;
  let result = text;

  // Dual-OS parenthetical or inline pairs like "Cmd+O / Ctrl+O", "Shift+Cmd+S / Ctrl+Shift+S",
  // "Option+Cmd+N / Ctrl+Alt+N", or "Cmd+Shift+Z / Ctrl+Y"
  result = result.replace(
    /\b((?:(?:Option|Alt|Shift)\+)*Cmd(?:\+(?:Option|Alt|Shift))*(?:\+[A-Za-z0-9]+)?)\s*\/\s*((?:Ctrl|Alt|Shift)(?:\+[A-Za-z0-9]+)*)\b/g,
    (_match, macExpr, winExpr) => (isMac ? macExpr : winExpr)
  );

  // Paired slash modifiers like "Cmd/Ctrl+V", "Ctrl/Cmd+Z", "Cmd / Ctrl"
  result = result.replace(/\b(?:Cmd\s*\/\s*Ctrl|Ctrl\s*\/\s*Cmd)\+/g, isMac ? 'Cmd+' : 'Ctrl+');
  result = result.replace(/\b(?:Cmd\s*\/\s*Ctrl|Ctrl\s*\/\s*Cmd)\b/g, isMac ? 'Cmd' : 'Ctrl');

  if (!isMac) {
    result = result
      .replace(/\b(?:Option|Alt)\+Cmd\+/g, 'Ctrl+Alt+')
      .replace(/\bCmd\+(?:Option|Alt)\+/g, 'Ctrl+Alt+')
      .replace(/\bShift\+Cmd\+/g, 'Ctrl+Shift+')
      .replace(/\bCmd\+Shift\+/g, 'Ctrl+Shift+')
      .replace(/\bCmd\+/g, 'Ctrl+')
      .replace(/\bShift\/Cmd\b/g, 'Shift/Ctrl')
      .replace(/\bShift or Cmd\b/g, 'Shift or Ctrl');
  }

  return result;
}

/**
 * Applies OS-appropriate shortcut labels to all `.shortcut-tag` badges, `title` tooltips,
 * and `placeholder` strings inside a DOM subtree. Safe to invoke repeatedly.
 */
export function applyPlatformShortcutsToDOM(
  root: ParentNode | null | undefined,
  isMac: boolean = isMacPlatform()
): void {
  if (!root) return;

  const shortcutTags = root.querySelectorAll<HTMLElement>('.shortcut-tag, kbd');
  shortcutTags.forEach((el) => {
    const raw = el.getAttribute('data-shortcut-raw') ?? el.textContent ?? '';
    if (!el.hasAttribute('data-shortcut-raw')) {
      el.setAttribute('data-shortcut-raw', raw);
    }
    const formatted = formatPlatformShortcut(raw, isMac);
    if (el.textContent !== formatted) {
      el.textContent = formatted;
    }
  });

  const titledEls = root.querySelectorAll<HTMLElement>('[title]');
  titledEls.forEach((el) => {
    const rawTitle = el.getAttribute('data-title-raw') ?? el.getAttribute('title') ?? '';
    if (!/(?:Cmd|Ctrl|⌘|⇧|⌥|⌃)/.test(rawTitle)) return;
    if (!el.hasAttribute('data-title-raw')) {
      el.setAttribute('data-title-raw', rawTitle);
    }
    const localized = localizeShortcutHintText(rawTitle, isMac);
    if (el.getAttribute('title') !== localized) {
      el.setAttribute('title', localized);
    }
  });

  const placeholderEls = root.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('[placeholder]');
  placeholderEls.forEach((el) => {
    const rawPlaceholder = el.getAttribute('data-placeholder-raw') ?? el.getAttribute('placeholder') ?? '';
    if (!/(?:Cmd|Ctrl|⌘)/.test(rawPlaceholder)) return;
    if (!el.hasAttribute('data-placeholder-raw')) {
      el.setAttribute('data-placeholder-raw', rawPlaceholder);
    }
    const localized = localizeShortcutHintText(rawPlaceholder, isMac);
    if (el.getAttribute('placeholder') !== localized) {
      el.setAttribute('placeholder', localized);
    }
  });
}
