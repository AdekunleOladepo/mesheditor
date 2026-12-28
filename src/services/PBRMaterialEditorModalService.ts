import { Color3, Material, PBRMaterial, StandardMaterial, Texture } from '@babylonjs/core';
import {
  applyCanonicalPbrPreset,
  attachPbrTextureSetToMaterial,
  CANONICAL_MATERIAL_PRESETS,
  generatePbrTextureSet,
  ProceduralTextureType,
} from '../tools/textureUtils';
import type { MeshEditorAppHost } from './MeshEditorAppHost';

export interface OpenPBRMaterialModalOptions {
  /** Optional custom dialog title */
  title?: string;
  /** If true and no existing material is passed/found, creates a new PBRMaterial in the scene library */
  createIfMissing?: boolean;
  /** Default name when creating a new PBR material */
  defaultName?: string;
  /** Callback invoked when the user confirms changes (Done) */
  onApplied?: (material: PBRMaterial) => void;
  /** Callback invoked when the user cancels */
  onCancelled?: () => void;
}

interface PBRModalSnapshot {
  name: string;
  albedoHex: string;
  emissiveHex: string;
  emissiveIntensity: number;
  metallic: number;
  roughness: number;
  alpha: number;
  clearcoatEnabled: boolean;
  clearcoatIntensity: number;
  bumpLevel: number;
  backFaceCulling: boolean;
  twoSidedLighting: boolean;
  wireframe: boolean;
  uScale: number;
  vScale: number;
}

const PROCEDURAL_PATTERN_OPTIONS: readonly { value: ProceduralTextureType; label: string }[] = [
  { value: 'stone', label: 'Stone Masonry' },
  { value: 'brick', label: 'Brick Wall' },
  { value: 'wood', label: 'Wood Grain' },
  { value: 'bark', label: 'Tree Bark' },
  { value: 'tiles', label: 'Roof / Floor Tiles' },
  { value: 'metal', label: 'Brushed Metal' },
  { value: 'painted_metal', label: 'Painted Armor / Metal' },
  { value: 'rust', label: 'Rusted Iron' },
  { value: 'carbon', label: 'Carbon Fiber' },
  { value: 'marble', label: 'Marble' },
  { value: 'fabric', label: 'Woven Fabric' },
  { value: 'leather', label: 'Leather' },
  { value: 'foliage', label: 'Foliage / Leaves' },
  { value: 'grass', label: 'Grass' },
  { value: 'sand', label: 'Sand' },
  { value: 'ceramic', label: 'Ceramic' },
  { value: 'velvet', label: 'Velvet' },
  { value: 'fur', label: 'Fur' },
  { value: 'scales', label: 'Scales' },
  { value: 'bone', label: 'Bone' },
  { value: 'skin', label: 'Skin' },
  { value: 'checker', label: 'Checker' },
  { value: 'grid', label: 'Tech Grid' },
  { value: 'noise', label: 'Concrete / Noise' },
];

function color3ToHex(c?: Color3 | null, fallback = '#8b949e'): string {
  if (!c) return fallback;
  try {
    return c.toHexString().toLowerCase();
  } catch {
    return fallback;
  }
}

/**
 * Reusable PBR Material Editor Modal Service.
 *
 * Can be invoked from anywhere materials are referenced — Material Library, Active Material tab,
 * AI Parametric Generator, Outliner, or Plugins — via `app.openMaterialEditorModal(...)`.
 * Changes preview live on the 3D scene with full procedural PBR texture synthesis, custom image
 * texture uploads, canonical presets, and safe Cancel rollback.
 */
export class PBRMaterialEditorModalService {
  private isBound = false;
  private activeMaterial: PBRMaterial | null = null;
  private createdNewMaterial = false;
  private snapshot: PBRModalSnapshot | null = null;
  private currentOptions: OpenPBRMaterialModalOptions = {};
  private didConfirm = false;

  constructor(private readonly app: MeshEditorAppHost) {}

  public isOpen(): boolean {
    const dialog = this.getModal();
    return Boolean(dialog && (dialog.open || dialog.hasAttribute('open')));
  }

  public getActiveMaterial(): PBRMaterial | null {
    return this.activeMaterial;
  }

  /**
   * Opens the reusable PBR Material Editor Modal for a Material instance, uniqueId, material name,
   * or creates a brand-new PBRMaterial when `options.createIfMissing` is true.
   */
  public open(
    materialOrRef?: Material | string | number | null,
    options: OpenPBRMaterialModalOptions = {}
  ): PBRMaterial | null {
    this.ensureBound();
    const modal = this.getModal();
    if (!modal) {
      this.app.showToast('PBR Material Editor dialog is unavailable.', 'warning');
      return null;
    }

    const resolved = this.resolveTargetMaterial(materialOrRef, options);
    if (!resolved) {
      this.app.showToast('Could not find or create a PBR material to edit.', 'warning');
      return null;
    }

    this.activeMaterial = resolved.material;
    this.createdNewMaterial = resolved.isNew;
    this.currentOptions = options;
    this.didConfirm = false;
    this.snapshot = this.captureSnapshot(resolved.material);

    this.populateStaticDropdowns();
    this.syncControlsFromMaterial(resolved.material);

    const titleEl = this.app.getElement('pbrMatModalTitleText');
    if (titleEl) {
      titleEl.textContent =
        options.title || (resolved.isNew ? 'New PBR Material' : 'Edit PBR Material');
    }

    try {
      if (typeof modal.showModal === 'function') {
        if (!modal.open) modal.showModal();
      } else {
        modal.setAttribute('open', '');
      }
    } catch {
      modal.setAttribute('open', '');
    }

    this.app.refreshIcons?.(modal);
    return resolved.material;
  }

  public close(commit: boolean = false): void {
    const modal = this.getModal();
    this.didConfirm = commit;

    if (commit && this.activeMaterial) {
      this.commitChanges();
    } else if (!commit) {
      this.rollbackChanges();
    }

    if (modal) {
      try {
        if (typeof modal.close === 'function' && modal.open) {
          modal.close();
        } else {
          modal.removeAttribute('open');
        }
      } catch {
        modal.removeAttribute('open');
      }
    }
  }

  private getModal(): HTMLDialogElement | null {
    return this.app.getElement<HTMLDialogElement>('pbrMaterialEditorModal');
  }

  private resolveTargetMaterial(
    materialOrRef: Material | string | number | null | undefined,
    options: OpenPBRMaterialModalOptions
  ): { material: PBRMaterial; isNew: boolean } | null {
    const scene = this.app.service.scene;
    let found: Material | null = null;

    if (materialOrRef && typeof materialOrRef === 'object' && 'name' in materialOrRef) {
      found = materialOrRef as Material;
    } else if (typeof materialOrRef === 'number') {
      found = this.app.service.getMaterialByUniqueId?.(materialOrRef) || null;
    } else if (typeof materialOrRef === 'string' && materialOrRef.trim()) {
      const targetName = materialOrRef.trim().replace(/^lib:/, '');
      const editable = this.app.service.getSceneEditableMaterials?.() || scene.materials || [];
      found =
        editable.find((m) => m && m.name === targetName) ||
        editable.find((m) => m && m.name?.toLowerCase() === targetName.toLowerCase()) ||
        null;
    }

    if (found instanceof PBRMaterial) {
      return { material: found, isNew: false };
    }

    if (found instanceof StandardMaterial) {
      // Upgrade StandardMaterial seamlessly into an editable PBRMaterial on all referencing meshes
      const pbr = new PBRMaterial(found.name || 'PBR_Material', scene);
      pbr.albedoColor = found.diffuseColor ? found.diffuseColor.clone() : Color3.FromHexString('#8b949e');
      pbr.emissiveColor = found.emissiveColor ? found.emissiveColor.clone() : Color3.Black();
      pbr.albedoTexture = found.diffuseTexture || null;
      pbr.bumpTexture = found.bumpTexture || null;
      pbr.alpha = found.alpha;
      pbr.roughness = 0.7;
      pbr.metallic = 0.05;
      pbr.backFaceCulling = found.backFaceCulling;
      pbr.wireframe = found.wireframe;
      for (const m of scene.meshes) {
        if (m.material === found) m.material = pbr;
      }
      return { material: pbr, isNew: false };
    }

    if (options.createIfMissing || materialOrRef == null) {
      const baseName = (options.defaultName || 'Custom_PBR_Material').trim() || 'Custom_PBR_Material';
      const existingNames = new Set((scene.materials || []).map((m) => m.name));
      let uniqueName = baseName;
      let idx = 2;
      while (existingNames.has(uniqueName)) {
        uniqueName = `${baseName}_${idx++}`;
      }
      const pbr = new PBRMaterial(uniqueName, scene);
      pbr.albedoColor = Color3.FromHexString('#7c8b99');
      pbr.roughness = 0.6;
      pbr.metallic = 0.1;
      return { material: pbr, isNew: true };
    }

    return null;
  }

  private captureSnapshot(mat: PBRMaterial): PBRModalSnapshot {
    const firstTex = (mat.albedoTexture || mat.bumpTexture || mat.metallicTexture) as Texture | null;
    return {
      name: mat.name,
      albedoHex: color3ToHex(mat.albedoColor, '#ffffff'),
      emissiveHex: color3ToHex(mat.emissiveColor, '#000000'),
      emissiveIntensity: typeof mat.emissiveIntensity === 'number' ? mat.emissiveIntensity : 1,
      metallic: typeof mat.metallic === 'number' ? mat.metallic : 0.1,
      roughness: typeof mat.roughness === 'number' ? mat.roughness : 0.6,
      alpha: typeof mat.alpha === 'number' ? mat.alpha : 1,
      clearcoatEnabled: Boolean(mat.clearCoat?.isEnabled),
      clearcoatIntensity: typeof mat.clearCoat?.intensity === 'number' ? mat.clearCoat.intensity : 0,
      bumpLevel: typeof mat.bumpTexture?.level === 'number' ? mat.bumpTexture.level : 0.8,
      backFaceCulling: Boolean(mat.backFaceCulling),
      twoSidedLighting: Boolean(mat.twoSidedLighting),
      wireframe: Boolean(mat.wireframe),
      uScale: typeof firstTex?.uScale === 'number' ? firstTex.uScale : 1,
      vScale: typeof firstTex?.vScale === 'number' ? firstTex.vScale : 1,
    };
  }

  private commitChanges(): void {
    const mat = this.activeMaterial;
    if (!mat) return;
    const cb = this.currentOptions.onApplied;
    this.activeMaterial = null;
    this.snapshot = null;
    this.createdNewMaterial = false;
    this.currentOptions = {};

    this.app.updateMaterialGUI?.();
    this.app.updateOutliner?.();
    this.app.service.events.onSceneModified?.();
    cb?.(mat);
  }

  private rollbackChanges(): void {
    const mat = this.activeMaterial;
    const snap = this.snapshot;
    const cb = this.currentOptions.onCancelled;
    const wasNew = this.createdNewMaterial;

    this.activeMaterial = null;
    this.snapshot = null;
    this.createdNewMaterial = false;
    this.currentOptions = {};

    if (mat && wasNew) {
      const stillReferenced = this.app.service.scene.meshes.some((m) => m.material === mat);
      if (!stillReferenced) {
        mat.dispose(false, false);
      }
    } else if (mat && snap) {
      mat.name = snap.name;
      mat.albedoColor = Color3.FromHexString(snap.albedoHex);
      mat.emissiveColor = Color3.FromHexString(snap.emissiveHex);
      mat.emissiveIntensity = snap.emissiveIntensity;
      mat.metallic = snap.metallic;
      mat.roughness = snap.roughness;
      mat.alpha = snap.alpha;
      if (mat.clearCoat) {
        mat.clearCoat.isEnabled = snap.clearcoatEnabled;
        mat.clearCoat.intensity = snap.clearcoatIntensity;
      }
      if (mat.bumpTexture) mat.bumpTexture.level = snap.bumpLevel;
      mat.backFaceCulling = snap.backFaceCulling;
      mat.twoSidedLighting = snap.twoSidedLighting;
      mat.wireframe = snap.wireframe;
      this.applyUvScaleToMaterial(mat, snap.uScale, snap.vScale);
    }

    this.app.updateMaterialGUI?.();
    cb?.();
  }

  private populateStaticDropdowns(): void {
    const presetSel = this.app.getElement<HTMLSelectElement>('pbrMatPresetSelect');
    if (presetSel && presetSel.options.length <= 1) {
      const keys = Object.keys(CANONICAL_MATERIAL_PRESETS).sort();
      for (const key of keys) {
        const opt = document.createElement('option');
        opt.value = key;
        opt.textContent = key
          .split('_')
          .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
          .join(' ');
        presetSel.appendChild(opt);
      }
    }

    const patternSel = this.app.getElement<HTMLSelectElement>('pbrMatPatternSelect');
    if (patternSel && patternSel.options.length === 0) {
      for (const item of PROCEDURAL_PATTERN_OPTIONS) {
        const opt = document.createElement('option');
        opt.value = item.value;
        opt.textContent = item.label;
        patternSel.appendChild(opt);
      }
    }
  }

  private syncSliderCss(slider: HTMLInputElement | null): void {
    if (!slider) return;
    slider.style.setProperty('--attr-min', slider.min || '0');
    slider.style.setProperty('--attr-max', slider.max || '1');
    slider.style.setProperty('--control-value', slider.value || '0');
  }

  private syncControlsFromMaterial(mat: PBRMaterial): void {
    const nameInput = this.app.getElement<HTMLInputElement>('pbrMatNameInput');
    const usageBadge = this.app.getElement('pbrMatUsageBadge');
    const swatch = this.app.getElement('pbrMatPreviewSwatch');
    const albedoPicker = this.app.getElement<HTMLInputElement>('pbrMatAlbedoInput');
    const albedoHex = this.app.getElement('pbrMatAlbedoHex');
    const metallicSlider = this.app.getElement<HTMLInputElement>('pbrMatMetallicSlider');
    const metallicVal = this.app.getElement('pbrMatMetallicVal');
    const roughnessSlider = this.app.getElement<HTMLInputElement>('pbrMatRoughnessSlider');
    const roughnessVal = this.app.getElement('pbrMatRoughnessVal');
    const alphaSlider = this.app.getElement<HTMLInputElement>('pbrMatAlphaSlider');
    const alphaVal = this.app.getElement('pbrMatAlphaVal');
    const clearcoatSlider = this.app.getElement<HTMLInputElement>('pbrMatClearcoatSlider');
    const clearcoatVal = this.app.getElement('pbrMatClearcoatVal');
    const bumpSlider = this.app.getElement<HTMLInputElement>('pbrMatBumpSlider');
    const bumpVal = this.app.getElement('pbrMatBumpVal');
    const emissivePicker = this.app.getElement<HTMLInputElement>('pbrMatEmissiveInput');
    const emissiveIntSlider = this.app.getElement<HTMLInputElement>('pbrMatEmissiveIntSlider');
    const emissiveIntVal = this.app.getElement('pbrMatEmissiveIntVal');
    const twoSidedCheck = this.app.getElement<HTMLInputElement>('pbrMatTwoSidedCheck');
    const wireframeCheck = this.app.getElement<HTMLInputElement>('pbrMatWireframeCheck');
    const patternSel = this.app.getElement<HTMLSelectElement>('pbrMatPatternSelect');
    const procPrimary = this.app.getElement<HTMLInputElement>('pbrMatProcPrimaryColor');
    const procSecondary = this.app.getElement<HTMLInputElement>('pbrMatProcSecondaryColor');
    const uScaleInput = this.app.getElement<HTMLInputElement>('pbrMatUScaleInput');
    const vScaleInput = this.app.getElement<HTMLInputElement>('pbrMatVScaleInput');
    const seedInput = this.app.getElement<HTMLInputElement>('pbrMatSeedInput');

    const aHex = color3ToHex(mat.albedoColor, '#ffffff');
    const eHex = color3ToHex(mat.emissiveColor, '#000000');
    const metallic = typeof mat.metallic === 'number' ? mat.metallic : 0.1;
    const roughness = typeof mat.roughness === 'number' ? mat.roughness : 0.6;
    const alpha = typeof mat.alpha === 'number' ? mat.alpha : 1;
    const clearcoat = mat.clearCoat?.isEnabled ? mat.clearCoat.intensity : 0;
    const bump = typeof mat.bumpTexture?.level === 'number' ? mat.bumpTexture.level : 0.8;
    const emissiveInt = typeof mat.emissiveIntensity === 'number' ? mat.emissiveIntensity : 1;
    const firstTex = (mat.albedoTexture || mat.bumpTexture || mat.metallicTexture) as Texture | null;

    if (nameInput) nameInput.value = mat.name || '';
    if (usageBadge) {
      const count = this.app.service.scene.meshes.filter(
        (m) => !m.isDisposed() && !this.app.service.isEditorHelper(m) && m.material === mat
      ).length;
      usageBadge.textContent = count === 0 ? 'Library Material' : `Used by ${count} mesh${count === 1 ? '' : 'es'}`;
    }
    if (swatch) {
      swatch.style.backgroundColor = aHex;
    }

    if (albedoPicker) albedoPicker.value = aHex;
    if (albedoHex) albedoHex.textContent = aHex;

    if (metallicSlider) {
      metallicSlider.value = metallic.toFixed(2);
      this.syncSliderCss(metallicSlider);
    }
    if (metallicVal) metallicVal.textContent = metallic.toFixed(2);

    if (roughnessSlider) {
      roughnessSlider.value = roughness.toFixed(2);
      this.syncSliderCss(roughnessSlider);
    }
    if (roughnessVal) roughnessVal.textContent = roughness.toFixed(2);

    if (alphaSlider) {
      alphaSlider.value = alpha.toFixed(2);
      this.syncSliderCss(alphaSlider);
    }
    if (alphaVal) alphaVal.textContent = alpha.toFixed(2);

    if (clearcoatSlider) {
      clearcoatSlider.value = clearcoat.toFixed(2);
      this.syncSliderCss(clearcoatSlider);
    }
    if (clearcoatVal) clearcoatVal.textContent = clearcoat.toFixed(2);

    if (bumpSlider) {
      bumpSlider.value = bump.toFixed(2);
      this.syncSliderCss(bumpSlider);
    }
    if (bumpVal) bumpVal.textContent = bump.toFixed(2);

    if (emissivePicker) emissivePicker.value = eHex;
    if (emissiveIntSlider) {
      emissiveIntSlider.value = emissiveInt.toFixed(2);
      this.syncSliderCss(emissiveIntSlider);
    }
    if (emissiveIntVal) emissiveIntVal.textContent = emissiveInt.toFixed(2);

    if (twoSidedCheck) twoSidedCheck.checked = !mat.backFaceCulling;
    if (wireframeCheck) wireframeCheck.checked = Boolean(mat.wireframe);

    const meta = mat.metadata || {};
    if (patternSel && meta.proceduralPattern) {
      patternSel.value = String(meta.proceduralPattern);
    }
    if (procPrimary) {
      procPrimary.value = meta.proceduralPrimaryColor || (aHex !== '#ffffff' ? aHex : '#7d828a');
    }
    if (procSecondary) {
      procSecondary.value = meta.proceduralSecondaryColor || '#484f58';
    }
    if (uScaleInput) uScaleInput.value = String(Number((firstTex?.uScale ?? 2).toFixed(2)));
    if (vScaleInput) vScaleInput.value = String(Number((firstTex?.vScale ?? 2).toFixed(2)));
    if (seedInput) seedInput.value = String(meta.proceduralSeed ?? 42);

    this.renderActiveTextureSlotsSummary(mat);
  }

  private renderActiveTextureSlotsSummary(mat: PBRMaterial): void {
    const summaryEl = this.app.getElement('pbrMatTextureSlotsSummary');
    if (!summaryEl) return;
    summaryEl.textContent = '';

    const slots: Array<{ label: string; active: boolean }> = [
      { label: 'Albedo', active: Boolean(mat.albedoTexture) },
      { label: 'Normal/Bump', active: Boolean(mat.bumpTexture) },
      { label: 'ORM/Rough', active: Boolean(mat.metallicTexture) },
      { label: 'AO', active: Boolean(mat.ambientTexture) },
    ];

    for (const slot of slots) {
      const pill = document.createElement('span');
      pill.className = slot.active ? 'pbr-mat-slot-pill is-active' : 'pbr-mat-slot-pill';
      pill.textContent = slot.active ? `✓ ${slot.label}` : slot.label;
      summaryEl.appendChild(pill);
    }
  }

  private applyUvScaleToMaterial(mat: PBRMaterial, uScale: number, vScale: number): void {
    const u = Number.isFinite(uScale) && uScale > 0 ? uScale : 1;
    const v = Number.isFinite(vScale) && vScale > 0 ? vScale : 1;
    for (const tex of [mat.albedoTexture, mat.bumpTexture, mat.metallicTexture, mat.ambientTexture, mat.emissiveTexture]) {
      if (tex && 'uScale' in tex) {
        (tex as Texture).uScale = u;
        (tex as Texture).vScale = v;
      }
    }
  }

  private applyProceduralTextureMaps(): void {
    const mat = this.activeMaterial;
    if (!mat) return;
    const scene = this.app.service.scene;

    const pattern = (this.app.getElement<HTMLSelectElement>('pbrMatPatternSelect')?.value ||
      'stone') as ProceduralTextureType;
    const primaryColor = this.app.getElement<HTMLInputElement>('pbrMatProcPrimaryColor')?.value || '#7d828a';
    const secondaryColor = this.app.getElement<HTMLInputElement>('pbrMatProcSecondaryColor')?.value || '#484f58';
    const uScale = Number(this.app.getElement<HTMLInputElement>('pbrMatUScaleInput')?.value || 2) || 2;
    const vScale = Number(this.app.getElement<HTMLInputElement>('pbrMatVScaleInput')?.value || 2) || 2;
    const seed = Math.max(1, Math.round(Number(this.app.getElement<HTMLInputElement>('pbrMatSeedInput')?.value || 42)));
    const bumpLevel = Number(this.app.getElement<HTMLInputElement>('pbrMatBumpSlider')?.value || 0.8);

    const texSet = generatePbrTextureSet({
      type: pattern,
      primaryColor,
      secondaryColor,
      size: 512,
      scale: 1,
      seed,
    });
    attachPbrTextureSetToMaterial(mat, texSet, mat.name || 'PBR', {
      uScale,
      vScale,
      bumpLevel,
      attachRoughnessOrm: true,
      replaceBump: true,
    });
    mat.albedoColor = Color3.White();
    mat.metadata = {
      ...(mat.metadata || {}),
      isProceduralAI: true,
      proceduralPattern: pattern,
      proceduralPrimaryColor: primaryColor,
      proceduralSecondaryColor: secondaryColor,
      proceduralSeed: seed,
    };

    this.syncControlsFromMaterial(mat);
    this.app.service.markRenderDirty?.();
    this.app.showToast(`Applied procedural "${pattern}" PBR texture maps to "${mat.name}".`, 'success');
  }

  private handleUploadTextureFile(slot: 'albedo' | 'bump', file: File): void {
    const mat = this.activeMaterial;
    if (!mat || !file || !file.type.startsWith('image/')) return;

    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== 'string' || !this.activeMaterial) return;
      const dataUrl = reader.result;
      const scene = this.app.service.scene;
      const tex = Texture.LoadFromDataString(`${mat.name}_${slot}_${file.name}`, dataUrl, scene);
      const uScale = Number(this.app.getElement<HTMLInputElement>('pbrMatUScaleInput')?.value || 1) || 1;
      const vScale = Number(this.app.getElement<HTMLInputElement>('pbrMatVScaleInput')?.value || 1) || 1;
      tex.uScale = uScale;
      tex.vScale = vScale;
      tex.wrapU = Texture.WRAP_ADDRESSMODE;
      tex.wrapV = Texture.WRAP_ADDRESSMODE;

      if (slot === 'albedo') {
        mat.albedoTexture = tex;
        mat.albedoColor = Color3.White();
      } else {
        mat.bumpTexture = tex;
        mat.bumpTexture.level = Number(this.app.getElement<HTMLInputElement>('pbrMatBumpSlider')?.value || 0.8);
      }

      this.syncControlsFromMaterial(mat);
      this.app.service.markRenderDirty?.();
      this.app.showToast(`Loaded ${slot} texture "${file.name}" onto "${mat.name}".`, 'success');
    };
    reader.readAsDataURL(file);
  }

  private ensureBound(): void {
    if (this.isBound) return;
    const modal = this.getModal();
    if (!modal) return;
    this.isBound = true;

    // Close / Cancel / Done buttons
    this.app.getElement('btnClosePbrMatModal')?.addEventListener('click', () => this.close(false));
    this.app.getElement('btnCancelPbrMatModal')?.addEventListener('click', () => this.close(false));
    this.app.getElement('btnApplyPbrMatModal')?.addEventListener('click', () => this.close(true));

    // Native <dialog> cancel / Esc / light-dismiss cleanup
    modal.addEventListener('close', () => {
      if (!this.didConfirm && this.activeMaterial) {
        this.rollbackChanges();
      }
      this.didConfirm = false;
    });

    // Name input
    this.app.getElement<HTMLInputElement>('pbrMatNameInput')?.addEventListener('input', (e) => {
      if (!this.activeMaterial) return;
      const val = (e.target as HTMLInputElement).value.trim();
      if (val) this.activeMaterial.name = val;
    });

    // Canonical PBR Preset Apply
    this.app.getElement('btnPbrMatApplyPreset')?.addEventListener('click', () => {
      if (!this.activeMaterial) return;
      const presetKey = this.app.getElement<HTMLSelectElement>('pbrMatPresetSelect')?.value;
      if (!presetKey) return;
      const applied = applyCanonicalPbrPreset(this.activeMaterial, presetKey);
      if (!applied) return;
      this.syncControlsFromMaterial(this.activeMaterial);
      this.app.service.markRenderDirty?.();
    });

    // Core PBR live inputs
    const albedoInput = this.app.getElement<HTMLInputElement>('pbrMatAlbedoInput');
    albedoInput?.addEventListener('input', () => {
      if (!this.activeMaterial) return;
      this.activeMaterial.albedoColor = Color3.FromHexString(albedoInput.value);
      const hex = this.app.getElement('pbrMatAlbedoHex');
      if (hex) hex.textContent = albedoInput.value;
      const swatch = this.app.getElement('pbrMatPreviewSwatch');
      if (swatch) swatch.style.backgroundColor = albedoInput.value;
      this.app.service.markRenderDirty?.();
    });

    const bindRange = (
      sliderId: string,
      valId: string,
      onChange: (num: number, mat: PBRMaterial) => void
    ) => {
      const slider = this.app.getElement<HTMLInputElement>(sliderId);
      slider?.addEventListener('input', () => {
        if (!this.activeMaterial) return;
        const num = Number(slider.value);
        const valEl = this.app.getElement(valId);
        if (valEl) valEl.textContent = num.toFixed(2);
        this.syncSliderCss(slider);
        onChange(num, this.activeMaterial);
        this.app.service.markRenderDirty?.();
      });
    };

    bindRange('pbrMatMetallicSlider', 'pbrMatMetallicVal', (n, mat) => {
      mat.metallic = n;
    });
    bindRange('pbrMatRoughnessSlider', 'pbrMatRoughnessVal', (n, mat) => {
      mat.roughness = n;
    });
    bindRange('pbrMatAlphaSlider', 'pbrMatAlphaVal', (n, mat) => {
      mat.alpha = n;
      mat.transparencyMode = n < 0.99 ? PBRMaterial.PBRMATERIAL_ALPHABLEND : PBRMaterial.PBRMATERIAL_OPAQUE;
    });
    bindRange('pbrMatClearcoatSlider', 'pbrMatClearcoatVal', (n, mat) => {
      if (mat.clearCoat) {
        mat.clearCoat.isEnabled = n > 0.005;
        mat.clearCoat.intensity = n;
      }
    });
    bindRange('pbrMatBumpSlider', 'pbrMatBumpVal', (n, mat) => {
      if (mat.bumpTexture) mat.bumpTexture.level = n;
    });
    bindRange('pbrMatEmissiveIntSlider', 'pbrMatEmissiveIntVal', (n, mat) => {
      mat.emissiveIntensity = n;
    });

    const emissiveInput = this.app.getElement<HTMLInputElement>('pbrMatEmissiveInput');
    emissiveInput?.addEventListener('input', () => {
      if (!this.activeMaterial) return;
      this.activeMaterial.emissiveColor = Color3.FromHexString(emissiveInput.value);
      this.app.service.markRenderDirty?.();
    });

    this.app.getElement<HTMLInputElement>('pbrMatTwoSidedCheck')?.addEventListener('change', (e) => {
      if (!this.activeMaterial) return;
      const checked = (e.target as HTMLInputElement).checked;
      this.activeMaterial.backFaceCulling = !checked;
      this.activeMaterial.twoSidedLighting = checked;
      this.app.service.markRenderDirty?.();
    });

    this.app.getElement<HTMLInputElement>('pbrMatWireframeCheck')?.addEventListener('change', (e) => {
      if (!this.activeMaterial) return;
      this.activeMaterial.wireframe = (e.target as HTMLInputElement).checked;
      this.app.service.markRenderDirty?.();
    });

    // UV Tiling live updates
    const updateUv = () => {
      if (!this.activeMaterial) return;
      const u = Number(this.app.getElement<HTMLInputElement>('pbrMatUScaleInput')?.value || 1);
      const v = Number(this.app.getElement<HTMLInputElement>('pbrMatVScaleInput')?.value || 1);
      this.applyUvScaleToMaterial(this.activeMaterial, u, v);
      this.app.service.markRenderDirty?.();
    };
    this.app.getElement('pbrMatUScaleInput')?.addEventListener('input', updateUv);
    this.app.getElement('pbrMatVScaleInput')?.addEventListener('input', updateUv);

    // Procedural texture synthesis & seed randomize
    this.app.getElement('btnPbrMatRandomSeed')?.addEventListener('click', () => {
      const seedEl = this.app.getElement<HTMLInputElement>('pbrMatSeedInput');
      if (seedEl) seedEl.value = String(Math.floor(1 + Math.random() * 9999));
      this.applyProceduralTextureMaps();
    });

    this.app.getElement('btnPbrMatGenerateMaps')?.addEventListener('click', () => {
      this.applyProceduralTextureMaps();
    });

    // Upload Albedo / Normal textures & Clear Textures
    const albedoFile = this.app.getElement<HTMLInputElement>('pbrMatUploadAlbedoInput');
    const bumpFile = this.app.getElement<HTMLInputElement>('pbrMatUploadBumpInput');

    this.app.getElement('btnPbrMatUploadAlbedo')?.addEventListener('click', () => albedoFile?.click());
    this.app.getElement('btnPbrMatUploadBump')?.addEventListener('click', () => bumpFile?.click());

    albedoFile?.addEventListener('change', () => {
      const file = albedoFile.files?.[0];
      if (file) this.handleUploadTextureFile('albedo', file);
      albedoFile.value = '';
    });

    bumpFile?.addEventListener('change', () => {
      const file = bumpFile.files?.[0];
      if (file) this.handleUploadTextureFile('bump', file);
      bumpFile.value = '';
    });

    this.app.getElement('btnPbrMatClearTextures')?.addEventListener('click', () => {
      const mat = this.activeMaterial;
      if (!mat) return;
      mat.albedoTexture = null;
      mat.bumpTexture = null;
      mat.metallicTexture = null;
      mat.ambientTexture = null;
      if (mat.metadata) {
        delete mat.metadata.isProceduralAI;
        delete mat.metadata.proceduralPattern;
      }
      this.syncControlsFromMaterial(mat);
      this.app.service.markRenderDirty?.();
      this.app.showToast(`Cleared texture maps on "${mat.name}".`, 'info');
    });
  }
}
