import type { RecentFileEntry } from '../adapters/PlatformAdapter';
import type { MeshEditorApp } from '../MeshEditorApp';
import type { MeshEditorAppHost } from './MeshEditorAppHost';

const RECENT_STORAGE_KEY = 'mesheditor_recent_files_v1';
const RECENT_IDB_NAME = 'mesheditor_recent_files_db';
const RECENT_IDB_STORE = 'files';
const MAX_BROWSER_RECENT_FILES = 10;
const MAX_BROWSER_CACHE_BYTES = 25 * 1024 * 1024; // 25 MiB per cached local file batch

interface StoredBrowserRecentEntry extends RecentFileEntry {
  source: 'idb' | 'url';
}

interface StoredFileRecord {
  id: string;
  files: Array<{
    name: string;
    type: string;
    lastModified: number;
    blob: Blob;
    correctName?: string;
  }>;
}

/**
 * Manages the "File -> Open Recent" collapsible flyout submenu across both
 * Electron (native disk paths backed by electron/main.js) and standalone
 * Browser sessions (URLs + IndexedDB-cached local files).
 */
export class RecentFilesService {
  private entries: RecentFileEntry[] = [];
  private entryListeners: Set<(entries: readonly RecentFileEntry[]) => void> = new Set();
  private unsubscribeAdapter?: () => void;
  private hoverTimer: ReturnType<typeof setTimeout> | null = null;
  private bridgeCleanup: (() => void) | null = null;
  private wired = false;
  private focusgroupWired = false;
  private openEnterPending = false;
  private pointerTriggerActive = false;

  constructor(private readonly app: MeshEditorAppHost) {}

  private getApp(): MeshEditorApp {
    return this.app as unknown as MeshEditorApp;
  }

  public init(): void {
    this.setupSubmenuInteractions();
    this.bindAdapter();
    void this.refresh();
  }

  public bindAdapter(): void {
    if (this.unsubscribeAdapter) {
      this.unsubscribeAdapter();
      this.unsubscribeAdapter = undefined;
    }
    const app = this.getApp();
    if (app.adapter?.onRecentFilesChanged) {
      this.unsubscribeAdapter = app.adapter.onRecentFilesChanged((entries) => {
        this.entries = Array.isArray(entries) ? entries : [];
        this.renderMenu();
      });
    }
  }

  public dispose(): void {
    this.clearHoverTimer();
    this.bridgeCleanup?.();
    this.bridgeCleanup = null;
    this.entryListeners.clear();
    if (this.unsubscribeAdapter) {
      this.unsubscribeAdapter();
      this.unsubscribeAdapter = undefined;
    }
  }

  public getEntries(): readonly RecentFileEntry[] {
    return this.entries;
  }

  public onEntriesChanged(listener: (entries: readonly RecentFileEntry[]) => void): () => void {
    this.entryListeners.add(listener);
    return () => {
      this.entryListeners.delete(listener);
    };
  }

  private notifyEntriesChanged(): void {
    for (const listener of this.entryListeners) {
      try {
        listener(this.entries);
      } catch (err) {
        console.warn('[RecentFilesService] Entry change listener failed:', err);
      }
    }
  }

  public async refresh(): Promise<void> {
    const app = this.getApp();
    if (app.adapter?.getRecentFiles) {
      try {
        this.entries = await app.adapter.getRecentFiles();
      } catch {
        this.entries = [];
      }
    } else {
      this.entries = this.loadBrowserRecentEntries();
    }
    this.renderMenu();
  }

  public async recordLoadedSource(info: { name: string; files?: File[]; url?: string }): Promise<void> {
    const app = this.getApp();
    // In Electron mode, the main process tracks real disk paths authoritatively.
    if (app.adapter?.getRecentFiles) {
      await this.refresh();
      return;
    }

    const name = (info.name || '').trim();
    if (!name) return;

    const existing = this.loadBrowserRecentEntries();
    let newEntry: StoredBrowserRecentEntry | null = null;

    if (info.url && /^https?:|^\.\.?\/|^\//i.test(info.url)) {
      const id = `url:${info.url}`;
      newEntry = {
        id,
        name,
        url: info.url,
        timestamp: Date.now(),
        source: 'url',
      };
    } else if (info.files && info.files.length > 0) {
      const totalBytes = info.files.reduce((sum, f) => sum + (f.size || 0), 0);
      if (totalBytes <= MAX_BROWSER_CACHE_BYTES) {
        const id = `local:${name.toLowerCase()}`;
        const saved = await this.saveBrowserFileBatch(id, info.files);
        if (saved) {
          newEntry = {
            id,
            name,
            timestamp: Date.now(),
            source: 'idb',
          };
        }
      }
    }

    if (!newEntry) return;

    const deduped = [newEntry, ...existing.filter((item) => item.id !== newEntry!.id)];
    const kept = deduped.slice(0, MAX_BROWSER_RECENT_FILES);
    const evicted = deduped.slice(MAX_BROWSER_RECENT_FILES);
    for (const old of evicted) {
      if (old.source === 'idb') {
        void this.deleteBrowserFileBatch(old.id);
      }
    }

    this.saveBrowserRecentEntries(kept);
    this.entries = kept;
    this.renderMenu();
  }

  public async clear(): Promise<void> {
    const app = this.getApp();
    if (app.adapter?.clearRecentFiles) {
      await app.adapter.clearRecentFiles();
    } else {
      const existing = this.loadBrowserRecentEntries();
      for (const entry of existing) {
        if (entry.source === 'idb') {
          void this.deleteBrowserFileBatch(entry.id);
        }
      }
      this.saveBrowserRecentEntries([]);
    }
    this.entries = [];
    this.renderMenu();
    this.app.showToast('Cleared recent files.', 'info');
  }

  public async openEntry(entry: RecentFileEntry): Promise<void> {
    const app = this.getApp();
    if (app.isAIGenerating) return;

    if (app.adapter?.openRecentFile) {
      const handled = await app.adapter.openRecentFile(entry, app);
      if (handled) {
        await this.refresh();
        return;
      }
    }

    if (entry.url) {
      await app.service.loadFromUrl(entry.url, entry.name);
      return;
    }

    const record = await this.readBrowserFileBatch(entry.id);
    if (!record || !record.files || record.files.length === 0) {
      // Remove stale entry
      const next = this.loadBrowserRecentEntries().filter((item) => item.id !== entry.id);
      this.saveBrowserRecentEntries(next);
      this.entries = next;
      this.renderMenu();
      this.app.showToast(`Recent file "${entry.name}" is no longer cached in this browser.`, 'warning');
      return;
    }

    const files = record.files.map((item) => {
      const f = new File([item.blob], item.name, {
        type: item.type || 'application/octet-stream',
        lastModified: item.lastModified || Date.now(),
      });
      if (item.correctName) {
        (f as any).correctName = item.correctName;
      }
      return f;
    });
    await app.service.loadFiles(files);
  }

  public isSubmenuOpen(): boolean {
    const submenu = this.getSubmenuEl();
    if (!submenu) return false;
    if (submenu.dataset.popoverOpen === 'true') return true;
    if (this.supportsNativePopover()) {
      try {
        return submenu.matches(':popover-open');
      } catch {
        return false;
      }
    }
    return false;
  }

  public closeSubmenu(options: { restoreFocus?: boolean; fromPointer?: boolean } = {}): void {
    this.clearHoverTimer();
    this.bridgeCleanup?.();
    this.bridgeCleanup = null;

    const submenu = this.getSubmenuEl();
    const trigger = this.getTriggerEl();
    if (submenu) {
      delete submenu.dataset.popoverOpen;
      delete submenu.dataset.bridge;
      delete submenu.dataset.placement;
      if (this.supportsNativePopover() && typeof (submenu as any).hidePopover === 'function') {
        try {
          if (submenu.matches(':popover-open')) {
            (submenu as any).hidePopover();
          }
        } catch {
          // Ignore if already hidden
        }
      }
    }
    if (trigger) {
      trigger.setAttribute('aria-expanded', 'false');
      if (options.restoreFocus) {
        this.focusElement(trigger, !!options.fromPointer);
      }
    }
  }

  public openSubmenu(options: { enter?: boolean } = {}): void {
    const submenu = this.getSubmenuEl();
    const trigger = this.getTriggerEl();
    if (!submenu || !trigger) return;

    this.renderMenu();
    this.openEnterPending = !!options.enter;

    const useNativeAnchor = this.supportsNativeAnchorPositioning();
    submenu.dataset.anchorMode = useNativeAnchor ? 'native' : 'js';

    if (this.supportsNativePopover() && typeof (submenu as any).showPopover === 'function') {
      try {
        if (!this.isSubmenuOpen()) {
          (submenu as any).showPopover({ source: trigger });
        } else if (options.enter) {
          this.openEnterPending = false;
          this.focusFirstSubmenuItem();
        }
        trigger.setAttribute('aria-expanded', 'true');
        if (!useNativeAnchor) {
          this.positionSubmenu(submenu, trigger);
        }
        return;
      } catch {
        // Fallback below
      }
    }

    submenu.dataset.popoverOpen = 'true';
    trigger.setAttribute('aria-expanded', 'true');
    if (!useNativeAnchor) {
      this.positionSubmenu(submenu, trigger);
    }
    if (this.openEnterPending) {
      this.openEnterPending = false;
      this.focusFirstSubmenuItem();
    }
  }

  public renderMenu(): void {
    this.notifyEntriesChanged();
    const list = this.getListEl();
    if (!list) return;

    list.innerHTML = '';

    if (this.entries.length === 0) {
      const emptyBtn = document.createElement('button');
      emptyBtn.type = 'button';
      emptyBtn.className = 'dropdown-item recent-file-empty';
      emptyBtn.disabled = true;
      emptyBtn.setAttribute('aria-disabled', 'true');
      emptyBtn.innerHTML = '<span class="btn-label">No recent files</span>';
      list.appendChild(emptyBtn);
      return;
    }

    const useFallbackRoles = !this.supportsNativeFocusgroup();

    for (const entry of this.entries) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'dropdown-item recent-file-item';
      if (useFallbackRoles) {
        btn.setAttribute('role', 'menuitem');
      }
      btn.title = entry.path || entry.url || entry.name;

      const ext = (entry.name.split('.').pop() || '').toLowerCase();
      const iconName = ext === 'babylon' ? 'layers' : 'box';
      const parentLabel = this.formatEntryLocation(entry);

      const iconSpan = document.createElement('span');
      iconSpan.className = 'btn-icon';
      iconSpan.innerHTML = `<i class="app-icon" data-lucide="${iconName}"></i>`;

      const textWrap = document.createElement('span');
      textWrap.className = 'recent-file-text';

      const nameSpan = document.createElement('span');
      nameSpan.className = 'recent-file-name';
      nameSpan.textContent = entry.name;
      textWrap.appendChild(nameSpan);

      if (parentLabel) {
        const subSpan = document.createElement('span');
        subSpan.className = 'recent-file-path';
        subSpan.textContent = parentLabel;
        textWrap.appendChild(subSpan);
      }

      btn.appendChild(iconSpan);
      btn.appendChild(textWrap);

      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.app.closeAllDropdowns();
        void this.openEntry(entry);
      });

      list.appendChild(btn);
    }

    const divider = document.createElement('hr');
    divider.className = 'dropdown-divider';
    divider.setAttribute('aria-hidden', 'true');
    list.appendChild(divider);

    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.id = 'btnClearRecentFiles';
    clearBtn.className = 'dropdown-item btn-danger';
    if (useFallbackRoles) {
      clearBtn.setAttribute('role', 'menuitem');
    }
    clearBtn.innerHTML =
      '<span class="btn-icon"><i class="app-icon" data-lucide="trash-2"></i></span><span class="btn-label">Clear Recent</span>';
    clearBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.app.closeAllDropdowns();
      void this.clear();
    });
    list.appendChild(clearBtn);

    this.app.refreshIcons();
  }

  private setupSubmenuInteractions(): void {
    if (this.wired) return;
    const trigger = this.getTriggerEl();
    const submenu = this.getSubmenuEl();
    const list = this.getListEl();
    const fileMenu = this.app.getElement('menuFile') || document.getElementById('menuFile');
    if (!trigger || !submenu || !list || !fileMenu) return;

    this.wired = true;
    const canHover = () =>
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(hover: hover)').matches;

    if (!this.focusgroupWired && !this.supportsNativeFocusgroup()) {
      this.focusgroupWired = true;
      list.setAttribute('role', 'menu');
      list.addEventListener(
        'keydown',
        (event: KeyboardEvent) => {
          if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
          const items = this.getEnabledSubmenuItems();
          if (items.length === 0) return;
          const current = items.indexOf(document.activeElement as HTMLElement);
          const nextIndex =
            event.key === 'Home'
              ? 0
              : event.key === 'End'
                ? items.length - 1
                : current < 0
                  ? 0
                  : (current + (event.key === 'ArrowUp' ? -1 : 1) + items.length) % items.length;
          event.preventDefault();
          event.stopImmediatePropagation();
          this.focusElement(items[nextIndex], false);
        },
        true
      );
    }

    submenu.addEventListener('toggle', (event: Event) => {
      const toggleEv = event as ToggleEvent;
      if (toggleEv.newState === 'open') {
        trigger.setAttribute('aria-expanded', 'true');
        if (!this.supportsNativeAnchorPositioning()) {
          this.positionSubmenu(submenu, trigger);
        }
        if (this.openEnterPending) {
          this.openEnterPending = false;
          this.focusFirstSubmenuItem();
        }
      } else {
        this.openEnterPending = false;
        this.bridgeCleanup?.();
        this.bridgeCleanup = null;
        trigger.setAttribute('aria-expanded', 'false');
      }
    });

    trigger.addEventListener('pointerdown', () => {
      this.pointerTriggerActive = true;
      setTimeout(() => {
        this.pointerTriggerActive = false;
      }, 0);
    });

    trigger.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (this.isSubmenuOpen()) {
        this.closeSubmenu();
      } else {
        this.openSubmenu({ enter: !this.pointerTriggerActive });
      }
    });

    trigger.addEventListener('pointerenter', () => {
      if (!canHover()) return;
      this.clearHoverTimer();
      this.hoverTimer = setTimeout(() => {
        this.hoverTimer = null;
        if (!this.isSubmenuOpen()) {
          this.openSubmenu({ enter: false });
        }
      }, 90);
    });

    trigger.addEventListener('pointerleave', (e: PointerEvent) => {
      this.clearHoverTimer();
      if (!canHover() || !this.isSubmenuOpen()) return;
      this.startSafeTriangleBridge(submenu, e);
    });

    trigger.addEventListener('keydown', (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        e.stopPropagation();
        this.openSubmenu({ enter: true });
      } else if (e.key === 'Escape' && this.isSubmenuOpen()) {
        e.preventDefault();
        e.stopPropagation();
        this.closeSubmenu({ restoreFocus: true });
      }
    });

    submenu.addEventListener('keydown', (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft' || e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        this.closeSubmenu({ restoreFocus: true });
      }
    });

    // Close submenu when hovering sibling items in #menuFile (outside the bridge)
    fileMenu.addEventListener('pointermove', (e: PointerEvent) => {
      if (!canHover() || !this.isSubmenuOpen()) return;
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (target === trigger || trigger.contains(target) || submenu.contains(target)) return;
      const item = target.closest('.dropdown-item');
      if (item && item !== trigger) {
        const hit = document.elementFromPoint(e.clientX, e.clientY);
        if (hit && submenu.contains(hit)) return;
        this.closeSubmenu();
      }
    });

    // Refresh list whenever the File menu opens
    const btnDropdownFile = this.app.getElement('btnDropdownFile') || document.getElementById('btnDropdownFile');
    btnDropdownFile?.addEventListener('click', () => {
      void this.refresh();
    });
  }

  private startSafeTriangleBridge(submenu: HTMLElement, event: PointerEvent): void {
    this.bridgeCleanup?.();
    const rect = submenu.getBoundingClientRect();
    const isLeft = event.clientX < rect.left;
    if (!isLeft && event.clientX <= rect.right) return; // Below placement has no side edge

    submenu.style.setProperty('--pointer-x', `${event.clientX - rect.left}px`);
    submenu.style.setProperty('--pointer-y', `${event.clientY - rect.top}px`);
    submenu.dataset.bridge = '';

    let lastX = event.clientX;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const stop = () => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      submenu.removeEventListener('pointermove', onMove);
      submenu.removeAttribute('data-bridge');
      this.bridgeCleanup = null;
    };

    const onMove = (moveEv: PointerEvent) => {
      if (moveEv.target !== submenu || (isLeft ? moveEv.clientX < lastX : moveEv.clientX > lastX)) {
        stop();
        return;
      }
      lastX = moveEv.clientX;
      if (timer) clearTimeout(timer);
      timer = setTimeout(stop, 300);
    };

    timer = setTimeout(stop, 300);
    submenu.addEventListener('pointermove', onMove);
    this.bridgeCleanup = stop;
  }

  private positionSubmenu(submenu: HTMLElement, trigger: HTMLElement): void {
    if (typeof window === 'undefined') return;
    const triggerRect = trigger.getBoundingClientRect();
    const menuRect = submenu.getBoundingClientRect();
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 720;
    const pad = 8;
    const gap = 2;

    delete submenu.dataset.placement;
    submenu.style.maxWidth = '';

    const menuW = menuRect.width || 250;
    const menuH = menuRect.height || 180;
    const fitsRight = triggerRect.right + gap + menuW <= vw - pad;
    const flipLeft = triggerRect.left - gap - menuW;
    const fitsLeft = flipLeft >= pad;

    if (fitsRight || fitsLeft) {
      const left = fitsRight ? triggerRect.right + gap : flipLeft;
      let top = triggerRect.top - 5;
      if (top + menuH > vh - pad) {
        top = Math.max(pad, vh - menuH - pad);
      }
      top = Math.max(pad, top);
      submenu.style.left = `${Math.round(left)}px`;
      submenu.style.top = `${Math.round(top)}px`;
      return;
    }

    submenu.dataset.placement = 'below';
    const maxW = Math.max(160, vw - pad * 2 - 16);
    submenu.style.maxWidth = `${maxW}px`;
    const clampedWidth = Math.min(menuW, maxW);
    const left = Math.max(pad, Math.min(triggerRect.left + 16, vw - clampedWidth - pad));
    let top = triggerRect.bottom + 5;
    if (top + menuH > vh - pad) {
      top = Math.max(pad, vh - menuH - pad);
    }
    submenu.style.left = `${Math.round(left)}px`;
    submenu.style.top = `${Math.round(top)}px`;
  }

  private getEnabledSubmenuItems(): HTMLElement[] {
    const list = this.getListEl();
    if (!list) return [];
    return Array.from(list.querySelectorAll('button.dropdown-item')).filter((btn) => {
      const el = btn as HTMLButtonElement;
      return !el.disabled && el.getAttribute('aria-disabled') !== 'true';
    }) as HTMLElement[];
  }

  private focusFirstSubmenuItem(): void {
    const items = this.getEnabledSubmenuItems();
    if (items.length > 0) {
      this.focusElement(items[0], false);
    }
  }

  private focusElement(el: HTMLElement, withoutRing: boolean): void {
    try {
      if (withoutRing) {
        (el as any).focus({ preventScroll: true, focusVisible: false });
      } else {
        el.focus({ preventScroll: true });
      }
    } catch {
      try {
        el.focus();
      } catch {
        // Ignore in detached DOM
      }
    }
  }

  public formatEntryLocation(entry: RecentFileEntry): string {
    if (entry.path) {
      const normalized = entry.path.replace(/\\/g, '/');
      const idx = normalized.lastIndexOf('/');
      if (idx > 0) {
        const dir = normalized.slice(0, idx);
        const parts = dir.split('/').filter(Boolean);
        return parts.length > 2 ? `.../${parts.slice(-2).join('/')}` : dir;
      }
    }
    if (entry.url) {
      try {
        const parsed = new URL(entry.url, typeof window !== 'undefined' ? window.location.href : 'http://localhost');
        return parsed.hostname || entry.url;
      } catch {
        return entry.url;
      }
    }
    return '';
  }

  private clearHoverTimer(): void {
    if (this.hoverTimer) {
      clearTimeout(this.hoverTimer);
      this.hoverTimer = null;
    }
  }

  private getTriggerEl(): HTMLElement | null {
    return this.app.getElement('btnOpenRecentMenu') || document.getElementById('btnOpenRecentMenu');
  }

  private getSubmenuEl(): HTMLElement | null {
    return this.app.getElement('menuFileRecent') || document.getElementById('menuFileRecent');
  }

  private getListEl(): HTMLElement | null {
    return this.app.getElement('menuFileRecentList') || document.getElementById('menuFileRecentList');
  }

  private supportsNativePopover(): boolean {
    return typeof HTMLElement !== 'undefined' && Object.hasOwn(HTMLElement.prototype, 'popover');
  }

  private supportsNativeAnchorPositioning(): boolean {
    return (
      typeof CSS !== 'undefined' &&
      typeof CSS.supports === 'function' &&
      CSS.supports('position-area: block-end') &&
      typeof ToggleEvent !== 'undefined' &&
      'source' in ToggleEvent.prototype
    );
  }

  private supportsNativeFocusgroup(): boolean {
    return typeof HTMLElement !== 'undefined' && 'focusGroup' in HTMLElement.prototype;
  }

  private loadBrowserRecentEntries(): StoredBrowserRecentEntry[] {
    try {
      const raw = localStorage.getItem(RECENT_STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed
        .filter((item) => item && typeof item.id === 'string' && typeof item.name === 'string')
        .slice(0, MAX_BROWSER_RECENT_FILES);
    } catch {
      return [];
    }
  }

  private saveBrowserRecentEntries(entries: StoredBrowserRecentEntry[]): void {
    try {
      localStorage.setItem(RECENT_STORAGE_KEY, JSON.stringify(entries.slice(0, MAX_BROWSER_RECENT_FILES)));
    } catch {
      // Ignore quota / storage errors
    }
  }

  private openBrowserDB(): Promise<IDBDatabase | null> {
    if (typeof indexedDB === 'undefined') return Promise.resolve(null);
    return new Promise((resolve) => {
      try {
        const req = indexedDB.open(RECENT_IDB_NAME, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(RECENT_IDB_STORE)) {
            db.createObjectStore(RECENT_IDB_STORE, { keyPath: 'id' });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }

  private async saveBrowserFileBatch(id: string, files: File[]): Promise<boolean> {
    const db = await this.openBrowserDB();
    if (!db) return false;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(RECENT_IDB_STORE, 'readwrite');
        const store = tx.objectStore(RECENT_IDB_STORE);
        const record: StoredFileRecord = {
          id,
          files: files.map((f) => ({
            name: f.name,
            type: f.type,
            lastModified: f.lastModified,
            blob: f,
            correctName: (f as any).correctName,
          })),
        };
        store.put(record);
        tx.oncomplete = () => {
          db.close();
          resolve(true);
        };
        tx.onerror = () => {
          db.close();
          resolve(false);
        };
      } catch {
        db.close();
        resolve(false);
      }
    });
  }

  private async readBrowserFileBatch(id: string): Promise<StoredFileRecord | null> {
    const db = await this.openBrowserDB();
    if (!db) return null;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(RECENT_IDB_STORE, 'readonly');
        const store = tx.objectStore(RECENT_IDB_STORE);
        const req = store.get(id);
        req.onsuccess = () => {
          db.close();
          resolve((req.result as StoredFileRecord) || null);
        };
        req.onerror = () => {
          db.close();
          resolve(null);
        };
      } catch {
        db.close();
        resolve(null);
      }
    });
  }

  private async deleteBrowserFileBatch(id: string): Promise<void> {
    const db = await this.openBrowserDB();
    if (!db) return;
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(RECENT_IDB_STORE, 'readwrite');
        tx.objectStore(RECENT_IDB_STORE).delete(id);
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => {
          db.close();
          resolve();
        };
      } catch {
        db.close();
        resolve();
      }
    });
  }
}
