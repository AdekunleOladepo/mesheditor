import { Color3, Material, PBRMaterial, Scene } from '@babylonjs/core';
import {
  attachPbrTextureSetToMaterial,
  generatePbrTextureSet,
  ProceduralTextureType,
} from '../tools/textureUtils';
import type { MeshEditorService } from '../MeshEditorService';

export interface ParametricMaterialPresetDef {
  id: string;
  label: string;
  materialName: string;
  pattern?: ProceduralTextureType;
  color: string;
  secondaryColor?: string;
  roughness: number;
  metallic: number;
  uScale?: number;
  vScale?: number;
  bumpLevel?: number;
  emissiveColor?: string;
  emissiveIntensity?: number;
}

export interface ParametricMaterialFallbackOptions {
  name?: string;
  pattern?: ProceduralTextureType;
  color?: string;
  secondaryColor?: string;
  roughness?: number;
  metallic?: number;
  uScale?: number;
  vScale?: number;
  bumpLevel?: number;
  emissiveColor?: string;
  emissiveIntensity?: number;
  seed?: number;
}

/**
 * Curated textured PBR presets for Parametric Generator material slots.
 * Each preset generates cached Albedo + Normal + ORM maps on first use and reuses
 * the live scene PBRMaterial across slider rebuilds (and stays editable in the PBR Modal).
 */
export const PARAMETRIC_MATERIAL_PRESETS: readonly ParametricMaterialPresetDef[] = [
  {
    id: 'stone',
    label: 'Stone Masonry',
    materialName: 'Param_Stone_Masonry',
    pattern: 'stone',
    color: '#7d828a',
    secondaryColor: '#5c6068',
    roughness: 0.88,
    metallic: 0.02,
    uScale: 2,
    vScale: 2,
    bumpLevel: 0.9,
  },
  {
    id: 'brick',
    label: 'Weathered Brick',
    materialName: 'Param_Weathered_Brick',
    pattern: 'brick',
    color: '#8f4738',
    secondaryColor: '#5c4b44',
    roughness: 0.86,
    metallic: 0.02,
    uScale: 2,
    vScale: 2,
    bumpLevel: 0.95,
  },
  {
    id: 'roof_tiles',
    label: 'Terracotta Roof Tiles',
    materialName: 'Param_Roof_Tiles',
    pattern: 'tiles',
    color: '#964232',
    secondaryColor: '#6d2f23',
    roughness: 0.74,
    metallic: 0.04,
    uScale: 3,
    vScale: 3,
    bumpLevel: 0.85,
  },
  {
    id: 'wood',
    label: 'Weathered Oak Wood',
    materialName: 'Param_Oak_Wood',
    pattern: 'wood',
    color: '#6b472c',
    secondaryColor: '#482d1a',
    roughness: 0.8,
    metallic: 0.02,
    uScale: 2,
    vScale: 2,
    bumpLevel: 0.75,
  },
  {
    id: 'bark',
    label: 'Tree Bark',
    materialName: 'Param_Tree_Bark',
    pattern: 'bark',
    color: '#5a3f2f',
    secondaryColor: '#3a271c',
    roughness: 0.92,
    metallic: 0.0,
    uScale: 2,
    vScale: 3,
    bumpLevel: 1.0,
  },
  {
    id: 'foliage',
    label: 'Pine Foliage',
    materialName: 'Param_Pine_Foliage',
    pattern: 'foliage',
    color: '#2d6a4f',
    secondaryColor: '#1e4a36',
    roughness: 0.84,
    metallic: 0.0,
    uScale: 2,
    vScale: 2,
    bumpLevel: 0.65,
  },
  {
    id: 'metal',
    label: 'Brushed Steel',
    materialName: 'Param_Brushed_Steel',
    pattern: 'metal',
    color: '#b8c2ce',
    secondaryColor: '#8d97a5',
    roughness: 0.28,
    metallic: 0.9,
    uScale: 2,
    vScale: 2,
    bumpLevel: 0.45,
  },
  {
    id: 'painted_metal',
    label: 'Sci-Fi Painted Armor',
    materialName: 'Param_Painted_Armor',
    pattern: 'painted_metal',
    color: '#485665',
    secondaryColor: '#313c48',
    roughness: 0.44,
    metallic: 0.68,
    uScale: 2,
    vScale: 2,
    bumpLevel: 0.55,
  },
  {
    id: 'gold',
    label: 'Aged Gold / Brass',
    materialName: 'Param_Aged_Gold',
    pattern: 'metal',
    color: '#c9a145',
    secondaryColor: '#9c782a',
    roughness: 0.3,
    metallic: 0.88,
    uScale: 2,
    vScale: 2,
    bumpLevel: 0.4,
  },
  {
    id: 'rust',
    label: 'Rusted Iron',
    materialName: 'Param_Rusted_Iron',
    pattern: 'rust',
    color: '#6e4532',
    secondaryColor: '#453b38',
    roughness: 0.82,
    metallic: 0.55,
    uScale: 2,
    vScale: 2,
    bumpLevel: 0.85,
  },
  {
    id: 'leather',
    label: 'Worn Leather',
    materialName: 'Param_Worn_Leather',
    pattern: 'leather',
    color: '#523221',
    secondaryColor: '#372014',
    roughness: 0.78,
    metallic: 0.05,
    uScale: 2,
    vScale: 2,
    bumpLevel: 0.7,
  },
  {
    id: 'fabric',
    label: 'Woven Fabric',
    materialName: 'Param_Woven_Fabric',
    pattern: 'fabric',
    color: '#6b4f6e',
    secondaryColor: '#4d3750',
    roughness: 0.9,
    metallic: 0.0,
    uScale: 3,
    vScale: 3,
    bumpLevel: 0.6,
  },
  {
    id: 'marble',
    label: 'Polished Marble',
    materialName: 'Param_Polished_Marble',
    pattern: 'marble',
    color: '#dcdad5',
    secondaryColor: '#9f9b94',
    roughness: 0.22,
    metallic: 0.02,
    uScale: 2,
    vScale: 2,
    bumpLevel: 0.3,
  },
  {
    id: 'carbon',
    label: 'Carbon Fiber',
    materialName: 'Param_Carbon_Fiber',
    pattern: 'carbon',
    color: '#252a30',
    secondaryColor: '#161a1f',
    roughness: 0.36,
    metallic: 0.4,
    uScale: 4,
    vScale: 4,
    bumpLevel: 0.5,
  },
  {
    id: 'emissive_cyan',
    label: 'Emissive Energy Strip',
    materialName: 'Param_Emissive_Cyan',
    color: '#22d3ee',
    roughness: 0.2,
    metallic: 0.1,
    emissiveColor: '#22d3ee',
    emissiveIntensity: 1.6,
  },
];

export function findParametricMaterialPreset(id: string): ParametricMaterialPresetDef | undefined {
  const clean = String(id || '').trim().toLowerCase();
  return PARAMETRIC_MATERIAL_PRESETS.find((p) => p.id === clean);
}

/**
 * Finds an existing editable material in the scene by exact or case-insensitive name.
 */
export function findSceneLibraryMaterialByName(
  service: MeshEditorService,
  name: string
): Material | null {
  const clean = String(name || '').trim();
  if (!clean) return null;
  const editable = service.getSceneEditableMaterials?.() || service.scene.materials || [];
  const exact = editable.find((m) => m && m.name === clean);
  if (exact) return exact;
  const lower = clean.toLowerCase();
  return editable.find((m) => m && m.name?.toLowerCase() === lower) || null;
}

/**
 * Builds (or reuses a cached instance of) a textured PBRMaterial in the scene.
 * Reusing existing materials by name ensures both:
 *  - Instantaneous (< 1ms) slider rebuilds after first texture synthesis
 *  - Edits made in the PBR Material Editor Modal persist across slider drags!
 */
export function getOrCreateTexturedParametricMaterial(
  service: MeshEditorService,
  opts: ParametricMaterialFallbackOptions
): PBRMaterial {
  const scene: Scene = service.scene;
  const matName = String(opts.name || 'Param_PBR_Material').trim() || 'Param_PBR_Material';

  // Reuse existing material in scene if already created/edited
  const existing = findSceneLibraryMaterialByName(service, matName);
  if (existing && existing instanceof PBRMaterial) {
    return existing;
  }

  const mat = new PBRMaterial(matName, scene);
  const baseHex = opts.color || '#8b949e';
  mat.albedoColor = Color3.FromHexString(baseHex);
  mat.roughness = typeof opts.roughness === 'number' ? opts.roughness : 0.7;
  mat.metallic = typeof opts.metallic === 'number' ? opts.metallic : 0.05;

  if (opts.emissiveColor) {
    mat.emissiveColor = Color3.FromHexString(opts.emissiveColor);
    mat.emissiveIntensity = typeof opts.emissiveIntensity === 'number' ? opts.emissiveIntensity : 1.4;
  }

  if (opts.pattern) {
    try {
      const texSet = generatePbrTextureSet({
        type: opts.pattern,
        primaryColor: baseHex,
        secondaryColor: opts.secondaryColor,
        size: 256,
        scale: 1,
        seed: typeof opts.seed === 'number' ? opts.seed : 42,
      });
      attachPbrTextureSetToMaterial(mat, texSet, matName, {
        uScale: opts.uScale ?? 2,
        vScale: opts.vScale ?? 2,
        bumpLevel: opts.bumpLevel ?? 0.75,
        attachRoughnessOrm: true,
        replaceBump: true,
      });
      // Neutralize tint so albedoTexture carries full procedural colors without double-darkening
      mat.albedoColor = Color3.White();
      mat.metadata = {
        ...(mat.metadata || {}),
        isProceduralAI: true,
        proceduralPattern: opts.pattern,
        proceduralPrimaryColor: baseHex,
        proceduralSecondaryColor: opts.secondaryColor || '',
        proceduralSeed: typeof opts.seed === 'number' ? opts.seed : 42,
      };
    } catch (err) {
      console.warn(`[ParametricMaterialHelper] Procedural PBR texture synthesis failed for "${matName}":`, err);
    }
  }

  return mat;
}

/**
 * Resolves a parametric material reference string into a live scene Material:
 * - `"lib:<MaterialName>"` -> looks up the exact material in the scene's Material Library
 * - `"preset:<presetId>"` -> returns (or creates & caches) the textured PBR preset material
 * - `"#rrggbb"` -> creates/reuses a PBR material tinted with that hex color (or fallback pattern)
 * - plain material name -> checks scene library first, then presets, then creates fallback PBR
 */
export function resolveParametricMaterial(
  service: MeshEditorService,
  ref: unknown,
  fallback: ParametricMaterialFallbackOptions = {}
): Material {
  const raw = String(ref ?? '').trim();

  // 1. Explicit scene library reference ("lib:<name>")
  if (raw.startsWith('lib:')) {
    const libName = raw.slice(4).trim();
    const found = findSceneLibraryMaterialByName(service, libName);
    if (found) return found;
  }

  // 2. Explicit preset reference ("preset:<id>")
  if (raw.startsWith('preset:')) {
    const presetId = raw.slice(7).trim();
    const preset = findParametricMaterialPreset(presetId);
    if (preset) {
      return getOrCreateTexturedParametricMaterial(service, {
        name: preset.materialName,
        pattern: preset.pattern,
        color: preset.color,
        secondaryColor: preset.secondaryColor,
        roughness: preset.roughness,
        metallic: preset.metallic,
        uScale: preset.uScale,
        vScale: preset.vScale,
        bumpLevel: preset.bumpLevel,
        emissiveColor: preset.emissiveColor,
        emissiveIntensity: preset.emissiveIntensity,
      });
    }
  }

  // 3. Plain name matching an existing scene library material
  if (raw && !raw.startsWith('#')) {
    const byLib = findSceneLibraryMaterialByName(service, raw);
    if (byLib) return byLib;

    const byPreset = findParametricMaterialPreset(raw);
    if (byPreset) {
      return getOrCreateTexturedParametricMaterial(service, {
        name: byPreset.materialName,
        pattern: byPreset.pattern,
        color: byPreset.color,
        secondaryColor: byPreset.secondaryColor,
        roughness: byPreset.roughness,
        metallic: byPreset.metallic,
        uScale: byPreset.uScale,
        vScale: byPreset.vScale,
        bumpLevel: byPreset.bumpLevel,
        emissiveColor: byPreset.emissiveColor,
        emissiveIntensity: byPreset.emissiveIntensity,
      });
    }
  }

  // 4. Hex color or fallback spec (with optional procedural pattern!)
  const hexColor = /^#[0-9a-fA-F]{6}$/.test(raw) ? raw : fallback.color || '#8b949e';
  const fallbackName =
    fallback.name ||
    (fallback.pattern ? `Param_${fallback.pattern}_${hexColor.slice(1)}` : `Param_Mat_${hexColor.slice(1)}`);

  return getOrCreateTexturedParametricMaterial(service, {
    ...fallback,
    name: fallbackName,
    color: hexColor,
  });
}
