import { Color3, Material, PBRMaterial, Scene, StandardMaterial, Texture, Vector2 } from '@babylonjs/core';
import {
  applyCanonicalPbrPreset,
  attachPbrTextureSetToMaterial,
  CANONICAL_MATERIAL_PRESETS,
  CanonicalMaterialPresetName,
  clampPbrColor3,
  ColorGradientSpec,
  generatePbrTextureSet,
  normalizeHexString,
  ProceduralTextureType,
  ProceduralWeatheringSpec,
  ProceduralWeatheringType,
  resolveCanonicalPreset,
} from '../tools/textureUtils';

export type AIMaterialMode = 'create' | 'modify';

export type TransparencyModeName =
  | 'opaque'
  | 'alpha_test'
  | 'alpha_blend'
  | 'alpha_test_and_blend';

export interface ProceduralTextureRecipe {
  type: ProceduralTextureType;
  primaryColor?: string;
  secondaryColor?: string;
  accentColor?: string;
  palette?: string[];
  scale?: number;
  size?: number;
  seed?: number;
  roughnessVariation?: number;
  aoStrength?: number;
  uScale?: number;
  vScale?: number;
  weathering?: ProceduralWeatheringSpec;
}

export interface AIMaterialSpec {
  materialName?: string;
  materialPreset?: CanonicalMaterialPresetName | string;
  albedoColor?: string;
  emissiveColor?: string;
  emissiveIntensity?: number;
  roughness?: number;
  metallic?: number;
  alpha?: number;
  transparencyMode?: TransparencyModeName;
  alphaCutOff?: number;
  wireframe?: boolean;
  twoSided?: boolean;
  clearcoat?: number;
  clearcoatRoughness?: number;
  sheen?: number;
  sheenColor?: string;
  sheenRoughness?: number;
  anisotropy?: number;
  anisotropyAngleDeg?: number;
  subsurfaceTranslucency?: number;
  subsurfaceTintColor?: string;
  transmission?: number;
  ior?: number;
  bumpLevel?: number;
  invertNormalMapX?: boolean;
  invertNormalMapY?: boolean;
  useParallax?: boolean;
  useParallaxOcclusion?: boolean;
  parallaxScaleBias?: number;
  uScale?: number;
  vScale?: number;
  uOffset?: number;
  vOffset?: number;
  clearTextures?: boolean;
  clearBumpTexture?: boolean;
  withProceduralMaps?: boolean;
  proceduralNormalMap?: boolean;
  palette?: string[];
  colorGradient?: ColorGradientSpec;
  proceduralTexture?: ProceduralTextureRecipe;
}

export interface ParsedAIMaterialResponse {
  explanation: string;
  spec: AIMaterialSpec | null;
}

export interface AIMaterialContextSnapshot {
  meshName?: string;
  materialName: string;
  materialType: 'PBRMaterial' | 'StandardMaterial' | 'Other';
  albedoColor?: string;
  emissiveColor?: string;
  emissiveIntensity?: number;
  roughness?: number;
  metallic?: number;
  alpha?: number;
  transparencyMode?: TransparencyModeName;
  alphaCutOff?: number;
  twoSided?: boolean;
  wireframe?: boolean;
  clearcoat?: { enabled: boolean; intensity: number; roughness: number };
  sheen?: { enabled: boolean; intensity: number; roughness: number; color?: string };
  anisotropy?: { enabled: boolean; intensity: number; angleDeg: number };
  subsurface?: {
    translucencyEnabled: boolean;
    translucencyIntensity: number;
    refractionEnabled: boolean;
    refractionIntensity: number;
    ior: number;
  };
  ior?: number;
  hasAlbedoTexture: boolean;
  hasBumpTexture: boolean;
  hasMetallicOrmTexture: boolean;
  hasAmbientTexture: boolean;
  isProceduralMaterial: boolean;
  bumpLevel?: number;
  useParallax?: boolean;
  useParallaxOcclusion?: boolean;
  parallaxScaleBias?: number;
  uv?: { uScale: number; vScale: number; uOffset: number; vOffset: number };
  previousSpec?: AIMaterialSpec;
}

export interface AIMaterialQuickPrompt {
  label: string;
  mode: AIMaterialMode;
  prompt: string;
}

export interface PbrMaterialUndoSnapshot {
  name: string;
  albedoColor: Color3;
  emissiveColor: Color3;
  emissiveIntensity: number;
  roughness: number;
  metallic: number;
  alpha: number;
  transparencyMode: number | null;
  alphaCutOff: number;
  wireframe: boolean;
  backFaceCulling: boolean;
  twoSidedLighting: boolean;
  indexOfRefraction: number;
  invertNormalMapX: boolean;
  invertNormalMapY: boolean;
  useParallax: boolean;
  useParallaxOcclusion: boolean;
  parallaxScaleBias: number;
  clearCoatEnabled: boolean;
  clearCoatIntensity: number;
  clearCoatRoughness: number;
  clearCoatIor: number;
  sheenEnabled: boolean;
  sheenIntensity: number;
  sheenRoughness: number;
  sheenColor: Color3;
  sheenAlbedoScaling: boolean;
  anisotropyEnabled: boolean;
  anisotropyIntensity: number;
  anisotropyDirection: Vector2;
  subSurfaceTranslucencyEnabled: boolean;
  subSurfaceTranslucencyIntensity: number;
  subSurfaceTintColor: Color3;
  subSurfaceTranslucencyColor: Color3;
  subSurfaceRefractionEnabled: boolean;
  subSurfaceRefractionIntensity: number;
  subSurfaceIor: number;
  albedoTexture: Material['metadata'];
  bumpTexture: Material['metadata'];
  metallicTexture: Material['metadata'];
  ambientTexture: Material['metadata'];
  useAlphaFromAlbedoTexture: boolean;
  useRoughnessFromMetallicTextureGreen: boolean;
  useMetallnessFromMetallicTextureBlue: boolean;
  useAmbientOcclusionFromMetallicTextureRed: boolean;
  useAmbientInGrayScale: boolean;
  ambientTextureStrength: number;
  bumpLevel?: number;
  textureUVs: Array<{
    tex: Texture;
    uScale: number;
    vScale: number;
    uOffset: number;
    vOffset: number;
  }>;
  metadataSnapshot: string | null;
}

export interface ApplyAIMaterialOptions {
  mode: AIMaterialMode;
  allowProceduralMaps?: boolean;
  createNormalMaps?: boolean;
  defaultTextureSize?: number;
}

export const PROCEDURAL_TEXTURE_TYPES: ProceduralTextureType[] = [
  'wood',
  'stone',
  'sand',
  'tiles',
  'grass',
  'fabric',
  'marble',
  'brick',
  'metal',
  'checker',
  'grid',
  'noise',
  'gradient',
  'skin',
  'leather',
  'velvet',
  'fur',
  'hair',
  'ceramic',
  'foliage',
  'bone',
  'painted_metal',
  'candy_coat',
  'bark',
  'carbon',
  'scales',
  'rust',
];

export const PROCEDURAL_WEATHERING_TYPES: ProceduralWeatheringType[] = [
  'rust',
  'moss',
  'dirt',
  'scratches',
  'patina',
  'dust',
  'wear',
];

export const AI_MATERIAL_QUICK_PROMPTS: AIMaterialQuickPrompt[] = [
  {
    label: 'Weathered Brass',
    mode: 'create',
    prompt: 'Aged brushed brass with subtle verdigris patina in crevices and fine surface scratches.',
  },
  {
    label: 'Mossy Stone',
    mode: 'create',
    prompt: 'Rough dark dungeon cobblestone with damp green moss settling into the crevices.',
  },
  {
    label: 'Rusty Painted Metal',
    mode: 'create',
    prompt: 'Chipped industrial teal painted steel with oxidized orange rust patches and matte wear.',
  },
  {
    label: 'Frosted Glass',
    mode: 'create',
    prompt: 'Translucent pale ice-blue frosted glass with soft refractive transmission and subtle surface roughness.',
  },
  {
    label: 'Dark Oiled Oak',
    mode: 'create',
    prompt: 'Rich dark walnut-oak wood grain with satin hand-rubbed clearcoat finish.',
  },
  {
    label: 'Make Wet & Glossy',
    mode: 'modify',
    prompt: 'Make the current material look wet and rain-slicked: slightly darker albedo, lower roughness, and glossy clearcoat.',
  },
  {
    label: 'Add Rust & Wear',
    mode: 'modify',
    prompt: 'Age the current material by adding weathered rust patches, higher roughness, and subtle surface wear.',
  },
  {
    label: 'Brushed Carbon',
    mode: 'create',
    prompt: 'Motorsport dark woven carbon fiber under a glossy protective clearcoat.',
  },
];

const PROCEDURAL_TEXTURE_TYPE_SET = new Set<string>(PROCEDURAL_TEXTURE_TYPES);
const WEATHERING_TYPE_SET = new Set<string>(PROCEDURAL_WEATHERING_TYPES);

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

function transparencyNumberToName(mode: number | null | undefined): TransparencyModeName {
  switch (mode) {
    case PBRMaterial.PBRMATERIAL_ALPHATEST:
      return 'alpha_test';
    case PBRMaterial.PBRMATERIAL_ALPHABLEND:
      return 'alpha_blend';
    case PBRMaterial.PBRMATERIAL_ALPHATESTANDBLEND:
      return 'alpha_test_and_blend';
    case PBRMaterial.PBRMATERIAL_OPAQUE:
    default:
      return 'opaque';
  }
}

export function transparencyNameToNumber(mode?: string): number | undefined {
  if (!mode) return undefined;
  const key = mode.trim().toLowerCase().replace(/[\s-]+/g, '_');
  switch (key) {
    case 'opaque':
      return PBRMaterial.PBRMATERIAL_OPAQUE;
    case 'alpha_test':
    case 'cutout':
      return PBRMaterial.PBRMATERIAL_ALPHATEST;
    case 'alpha_blend':
    case 'blend':
      return PBRMaterial.PBRMATERIAL_ALPHABLEND;
    case 'alpha_test_and_blend':
    case 'both':
      return PBRMaterial.PBRMATERIAL_ALPHATESTANDBLEND;
    default:
      return undefined;
  }
}

function getStoredRecipe(mat: Material | null | undefined): AIMaterialSpec | undefined {
  const meta = mat?.metadata;
  if (meta && typeof meta === 'object' && meta.aiMaterialSpec && typeof meta.aiMaterialSpec === 'object') {
    return meta.aiMaterialSpec as AIMaterialSpec;
  }
  return undefined;
}

export function hasProceduralMaterialRecipe(mat: Material | null | undefined): boolean {
  const stored = getStoredRecipe(mat);
  return !!(stored?.proceduralTexture?.type);
}

/**
 * Inspects an active Babylon Material and produces a compact JSON-friendly context
 * snapshot so the LLM can accurately modify existing materials without losing state.
 */
export function inspectMaterialForAI(
  mat: Material | null | undefined,
  meshName?: string
): AIMaterialContextSnapshot | null {
  if (!mat) return null;

  const previousSpec = getStoredRecipe(mat);
  if (mat instanceof PBRMaterial) {
    const refTex =
      (mat.albedoTexture instanceof Texture ? mat.albedoTexture : null) ||
      (mat.bumpTexture instanceof Texture ? mat.bumpTexture : null);
    const dir = mat.anisotropy?.direction;
    const angleDeg = dir ? Math.round((Math.atan2(dir.y, dir.x) * 180) / Math.PI) : 0;

    return {
      meshName,
      materialName: mat.name || 'UnnamedMaterial',
      materialType: 'PBRMaterial',
      albedoColor: mat.albedoColor ? mat.albedoColor.toHexString() : '#cccccc',
      emissiveColor: mat.emissiveColor ? mat.emissiveColor.toHexString() : '#000000',
      emissiveIntensity: round3(mat.emissiveIntensity ?? 1),
      roughness: round3(mat.roughness ?? 0.5),
      metallic: round3(mat.metallic ?? 0),
      alpha: round3(mat.alpha ?? 1),
      transparencyMode: transparencyNumberToName(mat.transparencyMode),
      alphaCutOff: round3(mat.alphaCutOff ?? 0.4),
      twoSided: !mat.backFaceCulling,
      wireframe: !!mat.wireframe,
      clearcoat: {
        enabled: !!mat.clearCoat?.isEnabled,
        intensity: round3(mat.clearCoat?.intensity ?? 0),
        roughness: round3(mat.clearCoat?.roughness ?? 0.25),
      },
      sheen: {
        enabled: !!mat.sheen?.isEnabled,
        intensity: round3(mat.sheen?.intensity ?? 0),
        roughness: round3(mat.sheen?.roughness ?? 0.7),
        color: mat.sheen?.color ? mat.sheen.color.toHexString() : undefined,
      },
      anisotropy: {
        enabled: !!mat.anisotropy?.isEnabled,
        intensity: round3(mat.anisotropy?.intensity ?? 0),
        angleDeg,
      },
      subsurface: {
        translucencyEnabled: !!mat.subSurface?.isTranslucencyEnabled,
        translucencyIntensity: round3(mat.subSurface?.translucencyIntensity ?? 0),
        refractionEnabled: !!mat.subSurface?.isRefractionEnabled,
        refractionIntensity: round3(mat.subSurface?.refractionIntensity ?? 0),
        ior: round3(mat.subSurface?.indexOfRefraction ?? mat.indexOfRefraction ?? 1.5),
      },
      ior: round3(mat.indexOfRefraction ?? 1.5),
      hasAlbedoTexture: !!mat.albedoTexture,
      hasBumpTexture: !!mat.bumpTexture,
      hasMetallicOrmTexture: !!mat.metallicTexture,
      hasAmbientTexture: !!mat.ambientTexture,
      isProceduralMaterial: !!previousSpec?.proceduralTexture?.type,
      bumpLevel: mat.bumpTexture ? round3(mat.bumpTexture.level) : undefined,
      useParallax: !!mat.useParallax,
      useParallaxOcclusion: !!mat.useParallaxOcclusion,
      parallaxScaleBias: round3(mat.parallaxScaleBias ?? 0.05),
      uv: refTex
        ? {
            uScale: round3(refTex.uScale),
            vScale: round3(refTex.vScale),
            uOffset: round3(refTex.uOffset),
            vOffset: round3(refTex.vOffset),
          }
        : undefined,
      previousSpec,
    };
  }

  if (mat instanceof StandardMaterial) {
    const refTex = mat.diffuseTexture instanceof Texture ? mat.diffuseTexture : null;
    return {
      meshName,
      materialName: mat.name || 'UnnamedStandardMaterial',
      materialType: 'StandardMaterial',
      albedoColor: mat.diffuseColor ? mat.diffuseColor.toHexString() : '#cccccc',
      emissiveColor: mat.emissiveColor ? mat.emissiveColor.toHexString() : '#000000',
      alpha: round3(mat.alpha ?? 1),
      twoSided: !mat.backFaceCulling,
      wireframe: !!mat.wireframe,
      hasAlbedoTexture: !!mat.diffuseTexture,
      hasBumpTexture: !!mat.bumpTexture,
      hasMetallicOrmTexture: false,
      hasAmbientTexture: !!mat.ambientTexture,
      isProceduralMaterial: false,
      uv: refTex
        ? {
            uScale: round3(refTex.uScale),
            vScale: round3(refTex.vScale),
            uOffset: round3(refTex.uOffset),
            vOffset: round3(refTex.vOffset),
          }
        : undefined,
      previousSpec,
    };
  }

  return {
    meshName,
    materialName: mat.name || 'Material',
    materialType: 'Other',
    alpha: round3(mat.alpha ?? 1),
    twoSided: !mat.backFaceCulling,
    wireframe: !!mat.wireframe,
    hasAlbedoTexture: false,
    hasBumpTexture: false,
    hasMetallicOrmTexture: false,
    hasAmbientTexture: false,
    isProceduralMaterial: false,
    previousSpec,
  };
}

/**
 * Builds the focused system prompt for the AI Material Assistant.
 */
export function buildAIMaterialSystemPrompt(
  mode: AIMaterialMode,
  currentContext: AIMaterialContextSnapshot | null,
  allowProceduralMaps: boolean
): string {
  const presetsList = Object.keys(CANONICAL_MATERIAL_PRESETS).join(', ');
  const procTypesList = PROCEDURAL_TEXTURE_TYPES.join(', ');
  const weatheringList = PROCEDURAL_WEATHERING_TYPES.join(', ');

  const contextBlock = currentContext
    ? `\nCURRENT SELECTED MATERIAL STATE (JSON):\n${JSON.stringify(currentContext, null, 2)}\n`
    : '\nCURRENT SELECTED MATERIAL STATE: none (a new PBRMaterial will be created).\n';

  const modeRules =
    mode === 'modify' && currentContext
      ? `MODE: MODIFY EXISTING MATERIAL (PATCH SEMANTICS)
- Return ONLY the fields inside "spec" that need to change to fulfill the user's request.
- NEVER reset unchanged fields.
- PRESERVE EXISTING TEXTURES: If the material already has an albedo/bump texture and the user asks for lighting, color tint, wetness, gloss, roughness, metallic, or bump strength adjustments, OMIT "proceduralTexture" so existing textures remain intact.
- If the user explicitly asks to remove textures (e.g. "remove texture and make it smooth chrome"), set "clearTextures": true.
- If the material already has "previousSpec.proceduralTexture" AND the user asks to tweak the pattern, colors, grain, scale, or weathering (e.g. "add rust", "finer wood grain", "more moss"), include an updated "proceduralTexture" building on the previous recipe.`
      : `MODE: CREATE NEW PBR MATERIAL
- Provide a clean descriptive English "materialName" (e.g. "Mat_WeatheredBrass").
- Choose the best matching "materialPreset" and physically accurate PBR values.
- ${
          allowProceduralMaps
            ? 'Include a rich "proceduralTexture" specification (multi-stop "palette", "scale", optional "weathering") whenever the surface naturally has micro-grain, pores, weave, stone, wood, metal brushing, carbon, rust, moss, or surface variation. Omit "proceduralTexture" only for purely smooth uniform materials like clear glass or mirror chrome.'
            : 'Procedural map generation is disabled by the user — do NOT include "proceduralTexture" or "withProceduralMaps"; achieve the look using pure PBR scalar properties, clearcoat, sheen, anisotropy, subsurface, transmission, and IOR.'
        }`;

  return `You are a Physically Based Rendering (PBR) Material Artist for a Babylon.js 3D Mesh Editor.
Your job is to translate the user's natural language request into a physically plausible PBR material JSON recipe.

OUTPUT FORMAT (STRICT JSON ONLY — no markdown prose outside the JSON object):
{
  "explanation": "Concise 1-2 sentence English summary of the PBR choices applied.",
  "spec": {
    "materialName": "Optional English name (in create mode)",
    "materialPreset": "Optional canonical preset",
    "albedoColor": "#rrggbb",
    "emissiveColor": "#rrggbb",
    "emissiveIntensity": 0.0,
    "roughness": 0.45,
    "metallic": 0.0,
    "alpha": 1.0,
    "transparencyMode": "opaque | alpha_test | alpha_blend | alpha_test_and_blend",
    "clearcoat": 0.0,
    "clearcoatRoughness": 0.15,
    "sheen": 0.0,
    "sheenColor": "#f2ece2",
    "sheenRoughness": 0.65,
    "anisotropy": 0.0,
    "anisotropyAngleDeg": 0,
    "subsurfaceTranslucency": 0.0,
    "subsurfaceTintColor": "#ff9b7a",
    "transmission": 0.0,
    "ior": 1.5,
    "bumpLevel": 1.0,
    "useParallax": false,
    "useParallaxOcclusion": false,
    "parallaxScaleBias": 0.05,
    "uScale": 1.0,
    "vScale": 1.0,
    "uOffset": 0.0,
    "vOffset": 0.0,
    "clearTextures": false,
    "clearBumpTexture": false,
    "colorGradient": { "mode": "linear | radial", "directionDeg": 90, "stops": ["#hex1", "#hex2"], "strength": 0.5 },
    "proceduralTexture": {
      "type": "one of the allowed procedural types",
      "palette": ["#darkHex", "#midHex", "#lightHex"],
      "scale": 1.0,
      "seed": 1337,
      "roughnessVariation": 0.18,
      "aoStrength": 0.72,
      "weathering": {
        "type": "one of the allowed weathering types",
        "amount": 0.35,
        "color": "#optionalHex",
        "scale": 1.0
      }
    }
  }
}

Include only relevant keys in "spec". Never output null for omitted keys.

ALLOWED CANONICAL PRESETS ("materialPreset"):
${presetsList}

ALLOWED PROCEDURAL TEXTURE TYPES ("proceduralTexture.type"):
${procTypesList}

ALLOWED WEATHERING OVERLAY TYPES ("proceduralTexture.weathering.type"):
${weatheringList}

PHYSICAL PBR GUIDELINES:
- Dielectrics (wood, stone, fabric, leather, clay, skin, plastic, glass): metallic = 0.0, avoid pure #000000 or #ffffff albedo (keep roughly 30..240 sRGB).
- Conductors / bare metals (steel, gold, copper, brass, aluminium, titanium): metallic = 0.85..1.0, use characteristic reflectance tint in albedoColor.
- Wet surfaces: darken albedo ~20-35%, lower roughness (0.12-0.28), add clearcoat (0.65-0.95) with low clearcoatRoughness (0.06-0.14).
- Velvet / soft fabric / fur: matte roughness (0.7-0.92), enable sheen (0.5-0.95).
- Brushed metal / hair / silk: enable anisotropy (0.55-0.85).
- Glass / ice / crystal / gemstones: metallic = 0.0, transmission = 0.75-0.95, ior = 1.33-1.65, alpha = 0.3-0.75, transparencyMode = "alpha_blend" when transparent.
- Glowing / neon / lava / energy: set emissiveColor and emissiveIntensity (1.0-4.0).
- Combine base proceduralTexture + weathering (e.g. painted_metal + rust, stone + moss, metal + patina, wood + wear, metal + scratches) for rich multi-layered realism.

${modeRules}
${contextBlock}`;
}

function sanitizeNumber(v: unknown, min?: number, max?: number): number | undefined {
  if (typeof v !== 'number' || !Number.isFinite(v)) return undefined;
  let n = v;
  if (min !== undefined) n = Math.max(min, n);
  if (max !== undefined) n = Math.min(max, n);
  return n;
}

function sanitizeHex(v: unknown): string | undefined {
  if (typeof v !== 'string') return undefined;
  const trimmed = v.trim();
  if (!trimmed) return undefined;
  return normalizeHexString(trimmed);
}

function sanitizeHexArray(v: unknown): string[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const cleaned = v
    .map((item) => sanitizeHex(item))
    .filter((item): item is string => typeof item === 'string');
  return cleaned.length >= 2 ? cleaned.slice(0, 5) : undefined;
}

function sanitizeWeathering(raw: unknown): ProceduralWeatheringSpec | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  const rawType = typeof obj.type === 'string' ? obj.type.trim().toLowerCase() : '';
  if (!WEATHERING_TYPE_SET.has(rawType)) return undefined;
  return {
    type: rawType as ProceduralWeatheringType,
    amount: sanitizeNumber(obj.amount, 0, 1) ?? 0.35,
    color: sanitizeHex(obj.color),
    scale: sanitizeNumber(obj.scale, 0.25, 8),
  };
}

function sanitizeProceduralTexture(raw: unknown): ProceduralTextureRecipe | undefined {
  if (typeof raw === 'string') {
    const t = raw.trim().toLowerCase();
    if (PROCEDURAL_TEXTURE_TYPE_SET.has(t)) {
      return { type: t as ProceduralTextureType };
    }
    return undefined;
  }
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  const rawType = typeof obj.type === 'string' ? obj.type.trim().toLowerCase() : '';
  if (!PROCEDURAL_TEXTURE_TYPE_SET.has(rawType)) return undefined;

  const recipe: ProceduralTextureRecipe = {
    type: rawType as ProceduralTextureType,
  };
  const primaryColor = sanitizeHex(obj.primaryColor);
  const secondaryColor = sanitizeHex(obj.secondaryColor);
  const accentColor = sanitizeHex(obj.accentColor);
  const palette = sanitizeHexArray(obj.palette);
  if (primaryColor) recipe.primaryColor = primaryColor;
  if (secondaryColor) recipe.secondaryColor = secondaryColor;
  if (accentColor) recipe.accentColor = accentColor;
  if (palette) recipe.palette = palette;

  const scale = sanitizeNumber(obj.scale, 0.25, 12);
  const size = sanitizeNumber(obj.size, 64, 1024);
  const seed = sanitizeNumber(obj.seed, 1, 9999999);
  const roughnessVariation = sanitizeNumber(obj.roughnessVariation, 0, 1);
  const aoStrength = sanitizeNumber(obj.aoStrength, 0, 1.5);
  const uScale = sanitizeNumber(obj.uScale, 0.1, 20);
  const vScale = sanitizeNumber(obj.vScale, 0.1, 20);
  if (scale !== undefined) recipe.scale = scale;
  if (size !== undefined) recipe.size = Math.round(size);
  if (seed !== undefined) recipe.seed = Math.round(seed);
  if (roughnessVariation !== undefined) recipe.roughnessVariation = roughnessVariation;
  if (aoStrength !== undefined) recipe.aoStrength = aoStrength;
  if (uScale !== undefined) recipe.uScale = uScale;
  if (vScale !== undefined) recipe.vScale = vScale;

  const weathering = sanitizeWeathering(obj.weathering);
  if (weathering) recipe.weathering = weathering;

  return recipe;
}

function sanitizeSpecObject(raw: unknown): AIMaterialSpec | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const spec: AIMaterialSpec = {};

  if (typeof obj.materialName === 'string' && obj.materialName.trim()) {
    spec.materialName = obj.materialName.trim().slice(0, 64);
  }
  if (typeof obj.materialPreset === 'string' && obj.materialPreset.trim()) {
    const resolved = resolveCanonicalPreset(obj.materialPreset);
    if (resolved) spec.materialPreset = resolved.name;
  }

  const albedoColor = sanitizeHex(obj.albedoColor);
  if (albedoColor) spec.albedoColor = albedoColor;
  const emissiveColor = sanitizeHex(obj.emissiveColor);
  if (emissiveColor) spec.emissiveColor = emissiveColor;

  const emissiveIntensity = sanitizeNumber(obj.emissiveIntensity, 0, 20);
  if (emissiveIntensity !== undefined) spec.emissiveIntensity = emissiveIntensity;

  const roughness = sanitizeNumber(obj.roughness, 0, 1);
  if (roughness !== undefined) spec.roughness = roughness;
  const metallic = sanitizeNumber(obj.metallic, 0, 1);
  if (metallic !== undefined) spec.metallic = metallic;
  const alpha = sanitizeNumber(obj.alpha, 0, 1);
  if (alpha !== undefined) spec.alpha = alpha;

  if (typeof obj.transparencyMode === 'string') {
    const num = transparencyNameToNumber(obj.transparencyMode);
    if (num !== undefined) {
      spec.transparencyMode = transparencyNumberToName(num);
    }
  }
  const alphaCutOff = sanitizeNumber(obj.alphaCutOff, 0, 1);
  if (alphaCutOff !== undefined) spec.alphaCutOff = alphaCutOff;

  if (typeof obj.wireframe === 'boolean') spec.wireframe = obj.wireframe;
  if (typeof obj.twoSided === 'boolean') spec.twoSided = obj.twoSided;

  const clearcoat = sanitizeNumber(obj.clearcoat, 0, 1);
  if (clearcoat !== undefined) spec.clearcoat = clearcoat;
  const clearcoatRoughness = sanitizeNumber(obj.clearcoatRoughness, 0.04, 1);
  if (clearcoatRoughness !== undefined) spec.clearcoatRoughness = clearcoatRoughness;

  const sheen = sanitizeNumber(obj.sheen, 0, 1);
  if (sheen !== undefined) spec.sheen = sheen;
  const sheenColor = sanitizeHex(obj.sheenColor);
  if (sheenColor) spec.sheenColor = sheenColor;
  const sheenRoughness = sanitizeNumber(obj.sheenRoughness, 0.1, 1);
  if (sheenRoughness !== undefined) spec.sheenRoughness = sheenRoughness;

  const anisotropy = sanitizeNumber(obj.anisotropy, 0, 1);
  if (anisotropy !== undefined) spec.anisotropy = anisotropy;
  const anisotropyAngleDeg = sanitizeNumber(obj.anisotropyAngleDeg, -360, 360);
  if (anisotropyAngleDeg !== undefined) spec.anisotropyAngleDeg = anisotropyAngleDeg;

  const subsurfaceTranslucency = sanitizeNumber(obj.subsurfaceTranslucency, 0, 1);
  if (subsurfaceTranslucency !== undefined) spec.subsurfaceTranslucency = subsurfaceTranslucency;
  const subsurfaceTintColor = sanitizeHex(obj.subsurfaceTintColor);
  if (subsurfaceTintColor) spec.subsurfaceTintColor = subsurfaceTintColor;

  const transmission = sanitizeNumber(obj.transmission, 0, 1);
  if (transmission !== undefined) spec.transmission = transmission;
  const ior = sanitizeNumber(obj.ior, 1.0, 2.333);
  if (ior !== undefined) spec.ior = ior;

  const bumpLevel = sanitizeNumber(obj.bumpLevel, 0, 5);
  if (bumpLevel !== undefined) spec.bumpLevel = bumpLevel;
  if (typeof obj.invertNormalMapX === 'boolean') spec.invertNormalMapX = obj.invertNormalMapX;
  if (typeof obj.invertNormalMapY === 'boolean') spec.invertNormalMapY = obj.invertNormalMapY;
  if (typeof obj.useParallax === 'boolean') spec.useParallax = obj.useParallax;
  if (typeof obj.useParallaxOcclusion === 'boolean') spec.useParallaxOcclusion = obj.useParallaxOcclusion;
  const parallaxScaleBias = sanitizeNumber(obj.parallaxScaleBias, 0, 0.25);
  if (parallaxScaleBias !== undefined) spec.parallaxScaleBias = parallaxScaleBias;

  const uScale = sanitizeNumber(obj.uScale, 0.1, 20);
  if (uScale !== undefined) spec.uScale = uScale;
  const vScale = sanitizeNumber(obj.vScale, 0.1, 20);
  if (vScale !== undefined) spec.vScale = vScale;
  const uOffset = sanitizeNumber(obj.uOffset, -5, 5);
  if (uOffset !== undefined) spec.uOffset = uOffset;
  const vOffset = sanitizeNumber(obj.vOffset, -5, 5);
  if (vOffset !== undefined) spec.vOffset = vOffset;

  if (typeof obj.clearTextures === 'boolean') spec.clearTextures = obj.clearTextures;
  if (typeof obj.clearBumpTexture === 'boolean') spec.clearBumpTexture = obj.clearBumpTexture;
  if (typeof obj.withProceduralMaps === 'boolean') spec.withProceduralMaps = obj.withProceduralMaps;
  if (typeof obj.proceduralNormalMap === 'boolean') spec.proceduralNormalMap = obj.proceduralNormalMap;

  const palette = sanitizeHexArray(obj.palette);
  if (palette) spec.palette = palette;

  if (obj.colorGradient && typeof obj.colorGradient === 'object') {
    const g = obj.colorGradient as Record<string, unknown>;
    const stops = sanitizeHexArray(g.stops);
    if (stops) {
      spec.colorGradient = {
        mode: g.mode === 'radial' ? 'radial' : 'linear',
        directionDeg: sanitizeNumber(g.directionDeg, -360, 360) ?? 90,
        stops,
        strength: sanitizeNumber(g.strength, 0, 1) ?? 0.65,
      };
    }
  }

  const proc = sanitizeProceduralTexture(obj.proceduralTexture);
  if (proc) spec.proceduralTexture = proc;

  return Object.keys(spec).length > 0 ? spec : null;
}

function extractJsonString(raw: string): string | null {
  const trimmed = raw.trim();
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch && fenceMatch[1]) {
    return fenceMatch[1].trim();
  }
  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    return trimmed.slice(firstBrace, lastBrace + 1);
  }
  return null;
}

/**
 * Parses an LLM reply into a sanitized AIMaterialSpec + human-readable explanation.
 */
export function parseAIMaterialResponse(rawReply: string): ParsedAIMaterialResponse {
  const jsonText = extractJsonString(rawReply || '');
  if (!jsonText) {
    return {
      explanation: (rawReply || 'No material specification returned by AI.').trim(),
      spec: null,
    };
  }

  try {
    const parsed = JSON.parse(jsonText);
    if (parsed && typeof parsed === 'object') {
      const candidateSpec =
        parsed.spec && typeof parsed.spec === 'object' ? parsed.spec : parsed;
      const spec = sanitizeSpecObject(candidateSpec);
      const explanation =
        typeof parsed.explanation === 'string' && parsed.explanation.trim()
          ? parsed.explanation.trim()
          : spec
            ? 'Updated PBR material properties.'
            : 'AI response did not include valid material properties.';
      return { explanation, spec };
    }
  } catch {
    // Fall through to graceful error message
  }

  return {
    explanation: 'Could not parse AI material JSON response. Please try rephrasing your prompt.',
    spec: null,
  };
}

/**
 * Captures a complete Undo/Redo snapshot of a Babylon PBRMaterial.
 */
export function capturePbrMaterialSnapshot(mat: PBRMaterial): PbrMaterialUndoSnapshot {
  const texList: Texture[] = [];
  for (const t of [mat.albedoTexture, mat.bumpTexture, mat.metallicTexture, mat.ambientTexture]) {
    if (t instanceof Texture && !texList.includes(t)) {
      texList.push(t);
    }
  }

  let metadataSnapshot: string | null = null;
  if (mat.metadata !== undefined && mat.metadata !== null) {
    try {
      metadataSnapshot = JSON.stringify(mat.metadata);
    } catch {
      metadataSnapshot = null;
    }
  }

  return {
    name: mat.name,
    albedoColor: mat.albedoColor ? mat.albedoColor.clone() : new Color3(1, 1, 1),
    emissiveColor: mat.emissiveColor ? mat.emissiveColor.clone() : new Color3(0, 0, 0),
    emissiveIntensity: mat.emissiveIntensity ?? 1,
    roughness: mat.roughness ?? 0.5,
    metallic: mat.metallic ?? 0,
    alpha: mat.alpha ?? 1,
    transparencyMode: mat.transparencyMode,
    alphaCutOff: mat.alphaCutOff ?? 0.4,
    wireframe: !!mat.wireframe,
    backFaceCulling: !!mat.backFaceCulling,
    twoSidedLighting: !!mat.twoSidedLighting,
    indexOfRefraction: mat.indexOfRefraction ?? 1.5,
    invertNormalMapX: !!mat.invertNormalMapX,
    invertNormalMapY: !!mat.invertNormalMapY,
    useParallax: !!mat.useParallax,
    useParallaxOcclusion: !!mat.useParallaxOcclusion,
    parallaxScaleBias: mat.parallaxScaleBias ?? 0.05,
    clearCoatEnabled: !!mat.clearCoat?.isEnabled,
    clearCoatIntensity: mat.clearCoat?.intensity ?? 0,
    clearCoatRoughness: mat.clearCoat?.roughness ?? 0,
    clearCoatIor: mat.clearCoat?.indexOfRefraction ?? 1.5,
    sheenEnabled: !!mat.sheen?.isEnabled,
    sheenIntensity: mat.sheen?.intensity ?? 0,
    sheenRoughness: mat.sheen?.roughness ?? 0.7,
    sheenColor: mat.sheen?.color ? mat.sheen.color.clone() : new Color3(1, 1, 1),
    sheenAlbedoScaling: !!mat.sheen?.albedoScaling,
    anisotropyEnabled: !!mat.anisotropy?.isEnabled,
    anisotropyIntensity: mat.anisotropy?.intensity ?? 0,
    anisotropyDirection: mat.anisotropy?.direction ? mat.anisotropy.direction.clone() : new Vector2(1, 0),
    subSurfaceTranslucencyEnabled: !!mat.subSurface?.isTranslucencyEnabled,
    subSurfaceTranslucencyIntensity: mat.subSurface?.translucencyIntensity ?? 0,
    subSurfaceTintColor: mat.subSurface?.tintColor ? mat.subSurface.tintColor.clone() : new Color3(1, 1, 1),
    subSurfaceTranslucencyColor: mat.subSurface?.translucencyColor
      ? mat.subSurface.translucencyColor.clone()
      : new Color3(1, 1, 1),
    subSurfaceRefractionEnabled: !!mat.subSurface?.isRefractionEnabled,
    subSurfaceRefractionIntensity: mat.subSurface?.refractionIntensity ?? 0,
    subSurfaceIor: mat.subSurface?.indexOfRefraction ?? 1.5,
    albedoTexture: mat.albedoTexture,
    bumpTexture: mat.bumpTexture,
    metallicTexture: mat.metallicTexture,
    ambientTexture: mat.ambientTexture,
    useAlphaFromAlbedoTexture: !!mat.useAlphaFromAlbedoTexture,
    useRoughnessFromMetallicTextureGreen: !!mat.useRoughnessFromMetallicTextureGreen,
    useMetallnessFromMetallicTextureBlue: !!mat.useMetallnessFromMetallicTextureBlue,
    useAmbientOcclusionFromMetallicTextureRed: !!mat.useAmbientOcclusionFromMetallicTextureRed,
    useAmbientInGrayScale: !!mat.useAmbientInGrayScale,
    ambientTextureStrength: mat.ambientTextureStrength ?? 1,
    bumpLevel: mat.bumpTexture ? mat.bumpTexture.level : undefined,
    textureUVs: texList.map((tex) => ({
      tex,
      uScale: tex.uScale,
      vScale: tex.vScale,
      uOffset: tex.uOffset,
      vOffset: tex.vOffset,
    })),
    metadataSnapshot,
  };
}

/**
 * Restores a Babylon PBRMaterial from a previously captured Undo/Redo snapshot.
 */
export function restorePbrMaterialSnapshot(mat: PBRMaterial, snap: PbrMaterialUndoSnapshot): void {
  mat.name = snap.name;
  mat.albedoColor = snap.albedoColor.clone();
  mat.emissiveColor = snap.emissiveColor.clone();
  mat.emissiveIntensity = snap.emissiveIntensity;
  mat.roughness = snap.roughness;
  mat.metallic = snap.metallic;
  mat.alpha = snap.alpha;
  mat.transparencyMode = snap.transparencyMode;
  mat.alphaCutOff = snap.alphaCutOff;
  mat.wireframe = snap.wireframe;
  mat.backFaceCulling = snap.backFaceCulling;
  mat.twoSidedLighting = snap.twoSidedLighting;
  mat.indexOfRefraction = snap.indexOfRefraction;
  mat.invertNormalMapX = snap.invertNormalMapX;
  mat.invertNormalMapY = snap.invertNormalMapY;
  mat.useParallax = snap.useParallax;
  mat.useParallaxOcclusion = snap.useParallaxOcclusion;
  mat.parallaxScaleBias = snap.parallaxScaleBias;

  mat.clearCoat.isEnabled = snap.clearCoatEnabled;
  mat.clearCoat.intensity = snap.clearCoatIntensity;
  mat.clearCoat.roughness = snap.clearCoatRoughness;
  mat.clearCoat.indexOfRefraction = snap.clearCoatIor;

  mat.sheen.isEnabled = snap.sheenEnabled;
  mat.sheen.intensity = snap.sheenIntensity;
  mat.sheen.roughness = snap.sheenRoughness;
  mat.sheen.color = snap.sheenColor.clone();
  mat.sheen.albedoScaling = snap.sheenAlbedoScaling;

  mat.anisotropy.isEnabled = snap.anisotropyEnabled;
  mat.anisotropy.intensity = snap.anisotropyIntensity;
  mat.anisotropy.direction = snap.anisotropyDirection.clone();

  mat.subSurface.isTranslucencyEnabled = snap.subSurfaceTranslucencyEnabled;
  mat.subSurface.translucencyIntensity = snap.subSurfaceTranslucencyIntensity;
  mat.subSurface.tintColor = snap.subSurfaceTintColor.clone();
  mat.subSurface.translucencyColor = snap.subSurfaceTranslucencyColor.clone();
  mat.subSurface.isRefractionEnabled = snap.subSurfaceRefractionEnabled;
  mat.subSurface.refractionIntensity = snap.subSurfaceRefractionIntensity;
  mat.subSurface.indexOfRefraction = snap.subSurfaceIor;

  mat.albedoTexture = snap.albedoTexture;
  mat.bumpTexture = snap.bumpTexture;
  mat.metallicTexture = snap.metallicTexture;
  mat.ambientTexture = snap.ambientTexture;
  mat.useAlphaFromAlbedoTexture = snap.useAlphaFromAlbedoTexture;
  mat.useRoughnessFromMetallicTextureGreen = snap.useRoughnessFromMetallicTextureGreen;
  mat.useMetallnessFromMetallicTextureBlue = snap.useMetallnessFromMetallicTextureBlue;
  mat.useAmbientOcclusionFromMetallicTextureRed = snap.useAmbientOcclusionFromMetallicTextureRed;
  mat.useAmbientInGrayScale = snap.useAmbientInGrayScale;
  mat.ambientTextureStrength = snap.ambientTextureStrength;

  if (mat.bumpTexture && snap.bumpLevel !== undefined) {
    mat.bumpTexture.level = snap.bumpLevel;
  }
  for (const uv of snap.textureUVs) {
    uv.tex.uScale = uv.uScale;
    uv.tex.vScale = uv.vScale;
    uv.tex.uOffset = uv.uOffset;
    uv.tex.vOffset = uv.vOffset;
  }

  if (snap.metadataSnapshot !== null) {
    try {
      mat.metadata = JSON.parse(snap.metadataSnapshot);
    } catch {
      mat.metadata = null;
    }
  } else {
    mat.metadata = null;
  }
}

/**
 * Applies an AIMaterialSpec to a Babylon PBRMaterial using either create or modify (patch) semantics.
 */
export function applyAIMaterialSpec(
  mat: PBRMaterial,
  spec: AIMaterialSpec,
  options: ApplyAIMaterialOptions
): { generatedProceduralMaps: boolean; presetName?: string } {
  const isModify = options.mode === 'modify';
  const allowProceduralMaps = options.allowProceduralMaps !== false;
  const createNormalMaps = options.createNormalMaps !== false && allowProceduralMaps;

  const preset = resolveCanonicalPreset(spec.materialPreset);
  const existingMeta =
    mat.metadata && typeof mat.metadata === 'object' ? { ...mat.metadata } : {};
  const previousSpec = getStoredRecipe(mat);

  // 1. Optional texture clearing
  if (spec.clearTextures) {
    mat.albedoTexture = null;
    mat.bumpTexture = null;
    mat.metallicTexture = null;
    mat.ambientTexture = null;
  } else if (spec.clearBumpTexture) {
    mat.bumpTexture = null;
  }

  // 2. Base scalar PBR properties (patch-safe in modify mode!)
  if (spec.metallic !== undefined) {
    mat.metallic = clamp(spec.metallic, 0, 1);
  } else if (!isModify) {
    mat.metallic = preset?.metallic ?? 0.0;
  } else if (preset) {
    mat.metallic = preset.metallic;
  }

  if (spec.roughness !== undefined) {
    mat.roughness = clamp(spec.roughness, 0.04, 1);
  } else if (!isModify) {
    mat.roughness = preset?.roughness ?? 0.5;
  } else if (preset) {
    mat.roughness = preset.roughness;
  }

  const isMetal = (mat.metallic ?? 0) > 0.5;
  const hasCustomAlbedoColor = typeof spec.albedoColor === 'string' && spec.albedoColor.trim().length > 0;
  if (hasCustomAlbedoColor) {
    mat.albedoColor = clampPbrColor3(
      Color3.FromHexString(normalizeHexString(spec.albedoColor!)),
      isMetal
    );
  } else if (!isModify && !mat.albedoColor) {
    mat.albedoColor = new Color3(0.85, 0.85, 0.85);
  }

  if (spec.emissiveColor) {
    mat.emissiveColor = Color3.FromHexString(normalizeHexString(spec.emissiveColor));
  }
  if (spec.emissiveIntensity !== undefined) {
    mat.emissiveIntensity = clamp(spec.emissiveIntensity, 0, 20);
  }

  if (spec.alpha !== undefined) {
    mat.alpha = clamp(spec.alpha, 0, 1);
    if (mat.alpha < 0.999 && !spec.transparencyMode) {
      mat.transparencyMode = PBRMaterial.PBRMATERIAL_ALPHABLEND;
    }
  }
  if (spec.transparencyMode) {
    const tm = transparencyNameToNumber(spec.transparencyMode);
    if (tm !== undefined) mat.transparencyMode = tm;
  }
  if (spec.alphaCutOff !== undefined) {
    mat.alphaCutOff = clamp(spec.alphaCutOff, 0, 1);
  }
  if (spec.wireframe !== undefined) {
    mat.wireframe = !!spec.wireframe;
  }
  if (spec.twoSided !== undefined) {
    mat.backFaceCulling = !spec.twoSided;
    mat.twoSidedLighting = !!spec.twoSided;
  } else if (!isModify) {
    mat.backFaceCulling = false;
    mat.twoSidedLighting = true;
  }

  if (spec.invertNormalMapX !== undefined) mat.invertNormalMapX = !!spec.invertNormalMapX;
  if (spec.invertNormalMapY !== undefined) mat.invertNormalMapY = !!spec.invertNormalMapY;
  if (spec.useParallax !== undefined) mat.useParallax = !!spec.useParallax;
  if (spec.useParallaxOcclusion !== undefined) {
    mat.useParallaxOcclusion = !!spec.useParallaxOcclusion;
    if (mat.useParallaxOcclusion) mat.useParallax = true;
  }
  if (spec.parallaxScaleBias !== undefined) {
    mat.parallaxScaleBias = clamp(spec.parallaxScaleBias, 0, 0.25);
  }

  // 3. Procedural multi-channel texture generation (Albedo + Normal + ORM + Cavity AO + Weathering)
  let resolvedProc: ProceduralTextureRecipe | undefined = spec.proceduralTexture;
  if (!resolvedProc && spec.withProceduralMaps && preset?.defaultTextureType) {
    resolvedProc = {
      type: preset.defaultTextureType,
      primaryColor: hasCustomAlbedoColor ? spec.albedoColor : preset.defaultColorHex,
      palette: spec.palette,
    };
  }

  let generatedProceduralMaps = false;
  if (resolvedProc && allowProceduralMaps) {
    const prevProc = previousSpec?.proceduralTexture;
    const mergedProc: ProceduralTextureRecipe =
      isModify && prevProc && prevProc.type === resolvedProc.type
        ? {
            ...prevProc,
            ...resolvedProc,
            weathering:
              resolvedProc.weathering !== undefined
                ? resolvedProc.weathering
                : prevProc.weathering,
          }
        : { ...resolvedProc };

    const seed = mergedProc.seed ?? prevProc?.seed ?? 1337;
    mergedProc.seed = seed;

    const existingTex = mat.albedoTexture instanceof Texture ? mat.albedoTexture : null;
    const uScale =
      mergedProc.uScale ?? spec.uScale ?? (isModify && existingTex ? existingTex.uScale : 1);
    const vScale =
      mergedProc.vScale ?? spec.vScale ?? (isModify && existingTex ? existingTex.vScale : 1);
    const uOffset = spec.uOffset ?? (isModify && existingTex ? existingTex.uOffset : 0);
    const vOffset = spec.vOffset ?? (isModify && existingTex ? existingTex.vOffset : 0);

    const texSet = generatePbrTextureSet({
      type: mergedProc.type,
      primaryColor:
        mergedProc.primaryColor || (hasCustomAlbedoColor ? spec.albedoColor : undefined),
      secondaryColor: mergedProc.secondaryColor,
      accentColor: mergedProc.accentColor,
      palette: mergedProc.palette || spec.palette,
      colorGradient: spec.colorGradient ?? (isModify ? previousSpec?.colorGradient : undefined),
      weathering: mergedProc.weathering,
      scale: mergedProc.scale,
      size: mergedProc.size ?? options.defaultTextureSize ?? 512,
      seed,
      baseRoughness: mat.roughness ?? 0.5,
      roughnessVariation: mergedProc.roughnessVariation ?? 0.18,
      metallic: mat.metallic ?? 0,
      normalStrength: typeof spec.bumpLevel === 'number' ? spec.bumpLevel * 2.0 : 2.2,
      aoStrength: mergedProc.aoStrength ?? 0.72,
      invertY: !!mat.invertNormalMapY,
    });

    attachPbrTextureSetToMaterial(mat, texSet, `${mat.name}_${mergedProc.type}`, {
      uScale,
      vScale,
      uOffset,
      vOffset,
      bumpLevel: spec.bumpLevel !== undefined ? spec.bumpLevel : undefined,
      aoStrength: mergedProc.aoStrength ?? 0.72,
      attachRoughnessOrm: createNormalMaps && spec.proceduralNormalMap !== false,
      replaceBump: true,
    });

    if (!createNormalMaps || spec.proceduralNormalMap === false) {
      mat.bumpTexture = null;
    }

    // Keep albedo tint neutral white when texture drives base color unless explicitly tinted
    if (!hasCustomAlbedoColor) {
      mat.albedoColor = new Color3(1, 1, 1);
    }

    resolvedProc = mergedProc;
    generatedProceduralMaps = true;
  }

  // 4. Canonical preset & advanced physical layers (clearcoat, sheen, anisotropy, subsurface, transmission, IOR)
  const hasLayerOverrides =
    !!preset ||
    spec.clearcoat !== undefined ||
    spec.clearcoatRoughness !== undefined ||
    spec.sheen !== undefined ||
    spec.sheenColor !== undefined ||
    spec.sheenRoughness !== undefined ||
    spec.anisotropy !== undefined ||
    spec.anisotropyAngleDeg !== undefined ||
    spec.subsurfaceTranslucency !== undefined ||
    spec.subsurfaceTintColor !== undefined ||
    spec.transmission !== undefined ||
    spec.ior !== undefined;

  if (hasLayerOverrides) {
    const hasTexture = !!mat.albedoTexture;
    applyCanonicalPbrPreset(mat, spec.materialPreset, {
      baseColorHex: hasTexture ? undefined : hasCustomAlbedoColor ? spec.albedoColor : undefined,
      roughness: mat.roughness ?? undefined,
      metallic: mat.metallic ?? undefined,
      clearcoat: spec.clearcoat,
      clearcoatRoughness: spec.clearcoatRoughness,
      sheen: spec.sheen,
      sheenColorHex: spec.sheenColor,
      sheenRoughness: spec.sheenRoughness,
      anisotropy: spec.anisotropy,
      anisotropyAngleRad:
        spec.anisotropyAngleDeg !== undefined
          ? (spec.anisotropyAngleDeg * Math.PI) / 180
          : undefined,
      subsurfaceTranslucency: spec.subsurfaceTranslucency,
      subsurfaceTintHex: spec.subsurfaceTintColor,
      transmission: spec.transmission,
      alpha: spec.alpha,
      ior: spec.ior,
    });
  }

  // 5. Apply UV scale/offset and bumpLevel adjustments to all active textures
  const hasUvPatch =
    spec.uScale !== undefined ||
    spec.vScale !== undefined ||
    spec.uOffset !== undefined ||
    spec.vOffset !== undefined;
  if (hasUvPatch && !generatedProceduralMaps) {
    for (const tex of [mat.albedoTexture, mat.bumpTexture, mat.metallicTexture, mat.ambientTexture]) {
      if (tex instanceof Texture) {
        if (spec.uScale !== undefined) tex.uScale = spec.uScale;
        if (spec.vScale !== undefined) tex.vScale = spec.vScale;
        if (spec.uOffset !== undefined) tex.uOffset = spec.uOffset;
        if (spec.vOffset !== undefined) tex.vOffset = spec.vOffset;
      }
    }
  }
  if (spec.bumpLevel !== undefined && mat.bumpTexture) {
    mat.bumpTexture.level = clamp(spec.bumpLevel, 0, 5);
  }

  // 6. Persist merged recipe metadata on the material so subsequent AI modifications & seed rerolls know it
  const mergedSpec: AIMaterialSpec = isModify && previousSpec ? { ...previousSpec, ...spec } : { ...spec };
  if (spec.clearTextures) {
    delete mergedSpec.proceduralTexture;
    delete mergedSpec.withProceduralMaps;
  } else if (resolvedProc) {
    mergedSpec.proceduralTexture = resolvedProc;
  }
  if (preset) {
    mergedSpec.materialPreset = preset.name;
  }
  delete mergedSpec.clearTextures;
  delete mergedSpec.clearBumpTexture;

  mat.metadata = {
    ...existingMeta,
    aiMaterialSpec: mergedSpec,
  };

  return {
    generatedProceduralMaps,
    presetName: preset?.name,
  };
}

/**
 * Generates a fresh procedural pattern variation (new random seed) for a material
 * that already has a stored procedural recipe, without invoking the LLM.
 */
export function rerollProceduralMaterialSeed(
  mat: PBRMaterial,
  newSeed?: number
): number | null {
  const stored = getStoredRecipe(mat);
  if (!stored?.proceduralTexture?.type) return null;

  const seed =
    typeof newSeed === 'number' && Number.isFinite(newSeed)
      ? Math.max(1, Math.round(newSeed))
      : Math.floor(Math.random() * 899999) + 100000;

  const patchSpec: AIMaterialSpec = {
    proceduralTexture: {
      ...stored.proceduralTexture,
      seed,
    },
    colorGradient: stored.colorGradient,
    palette: stored.palette,
  };

  applyAIMaterialSpec(mat, patchSpec, {
    mode: 'modify',
    allowProceduralMaps: true,
    createNormalMaps: true,
  });

  return seed;
}

/**
 * Ensures the selected mesh has a PBRMaterial to modify (if it currently uses a StandardMaterial,
 * converts its base color/textures/alpha into a fresh PBRMaterial with matching name).
 */
export function convertStandardToPbrMaterial(std: StandardMaterial, scene: Scene): PBRMaterial {
  const pbr = new PBRMaterial(std.name || `PBR_${Date.now().toString().slice(-4)}`, scene);
  pbr.albedoColor = std.diffuseColor ? std.diffuseColor.clone() : new Color3(0.85, 0.85, 0.85);
  pbr.emissiveColor = std.emissiveColor ? std.emissiveColor.clone() : new Color3(0, 0, 0);
  pbr.roughness = 0.6;
  pbr.metallic = 0.0;
  pbr.alpha = std.alpha ?? 1.0;
  pbr.wireframe = !!std.wireframe;
  pbr.backFaceCulling = std.backFaceCulling;
  pbr.twoSidedLighting = !std.backFaceCulling;
  if (std.diffuseTexture) pbr.albedoTexture = std.diffuseTexture;
  if (std.bumpTexture) pbr.bumpTexture = std.bumpTexture;
  if (std.ambientTexture) pbr.ambientTexture = std.ambientTexture;
  return pbr;
}
