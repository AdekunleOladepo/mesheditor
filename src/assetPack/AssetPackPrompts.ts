import { BUILT_IN_AGENT_SKILLS } from '../builtInSkills';
import { getPolygonBudgetPolicy } from '../ai/polygonBudgetPolicy';
import { AIPolygonBudgetMode } from '../types';
import {
  AssetPackPlan,
  AssetPackSlot,
  AssetPackStyleBible,
  clampAssetCount,
  createAssetPackId,
  createDefaultStyleBible,
  sanitizeAssetNodeName,
} from './AssetPackTypes';

export interface PlannerRequestInput {
  themePrompt: string;
  requestedItems: string;
  assetCount: number;
  hasGlobalImages: boolean;
  globalImageCount: number;
  maxPolygons?: number;
  polygonBudgetMode?: AIPolygonBudgetMode;
}

/**
 * Retrieves the canonical compiled Script-First skill guide from built-in skills.
 */
export function getScriptFirstSkillGuide(): string {
  const skill = BUILT_IN_AGENT_SKILLS.find((s) => s.id === 'script-first');
  return skill?.instructions || '';
}

/**
 * Phase 1: Art Director / Planner system prompt.
 * Produces a cohesive Style Bible + N detailed, distinct asset prompts as strict JSON.
 */
export function buildAssetPackPlannerSystemPrompt(): string {
  return [
    'You are a Senior 3D Game Art Director designing a cohesive 3D Asset Pack for Babylon.js (procedural Script-First PBR modeling).',
    'Your job is to output STRICT JSON only (no markdown explanation outside the JSON block) containing:',
    '1. `packName`: A concise, evocative English title for the asset pack.',
    '2. `styleBible`: Shared art direction rules that EVERY asset in the pack MUST obey so all assets look like they belong to the exact same game/level:',
    '   - `styleName`: Short label (e.g., "Stylized Medieval Low-Poly PBR")',
    '   - `summary`: 1-2 sentences defining silhouette language, edge beveling, proportions, and mood.',
    '   - `palette`: Array of 4 to 7 coordinated hex color strings (e.g., ["#7c5132", "#475569", "#c8a96e"]).',
    '   - `materialsGuidance`: Specific guidance for `createPBRMaterial` presets, patterns, roughness/metallic ranges, and bumpLevel.',
    '   - `scaleGuidance`: Real-world game scale conventions (1 unit = 1 meter, grounded at Y = 0, front facing +Z).',
    '   - `detailBudget`: Target polygon complexity and primary/secondary/tertiary detail hierarchy per asset.',
    '3. `assets`: Array of EXACTLY the requested number of distinct 3D assets. Each asset item MUST contain:',
    '   - `name`: Clean English asset name (2-4 words, e.g., "Iron-Bound Wooden Barrel").',
    '   - `category`: Short category label (e.g., "Prop", "Architecture", "Furniture", "Foliage", "Lighting", "Container").',
    '   - `targetSize`: `[widthMeters, heightMeters, depthMeters]` as realistic positive numbers (e.g., `[0.7, 1.0, 0.7]`).',
    '   - `prompt`: Rich, concrete 3D modeling prompt describing primary volumes, secondary details, proportions, part attachments, and specific colors/materials from the Style Bible so a single Babylon.js script can build it cleanly in one shot.',
    '',
    'Rules:',
    '- All output MUST be strictly in English.',
    '- Every asset must be a standalone self-contained 3D object suitable for placing on an invisible gallery grid (never a whole room or terrain surrounding other assets unless specifically requested).',
    '- If the user supplied reference images, carefully extract visual style, color palette, surface wear, proportions, and distinct motifs/objects visible in the images.',
    '- If the user listed specific required items, include all of them first, then fill any remaining slots up to the requested count with complementary cohesive assets from the same theme/images.',
    '- Avoid duplicate assets unless variations are explicitly asked for (if variations are needed, differentiate silhouettes clearly, e.g. "Tall Clay Amphora" vs "Wide Cracked Urn").',
    '- Return ONLY valid JSON with keys `packName`, `styleBible`, and `assets`.',
  ].join('\n');
}

export function buildAssetPackPlannerUserPrompt(input: PlannerRequestInput): string {
  const count = clampAssetCount(input.assetCount);
  const lines: string[] = [
    `Create a cohesive 3D Asset Pack plan with EXACTLY ${count} distinct asset(s).`,
  ];

  if (input.themePrompt.trim()) {
    lines.push(`\nTheme / Setting / Style Brief:\n${input.themePrompt.trim()}`);
  } else if (input.hasGlobalImages) {
    lines.push(
      `\nTheme / Setting / Style Brief:\nExtract the cohesive visual style, color palette, materials, and ${count} distinct 3D asset motifs directly from the attached ${input.globalImageCount} reference image(s).`
    );
  }

  if (input.requestedItems.trim()) {
    lines.push(
      `\nSpecific Requested Assets / Motifs (prioritize these, and complement to reach ${count} total):\n${input.requestedItems.trim()}`
    );
  }

  if (input.hasGlobalImages) {
    lines.push(
      `\nReference Images Attached: ${input.globalImageCount} image(s). Match their color palette, silhouette language, material finish, and subject motifs closely.`
    );
  }

  if (typeof input.maxPolygons === 'number' && Number.isFinite(input.maxPolygons)) {
    const maxPoly = Math.max(500, Math.round(input.maxPolygons));
    const targetPoly = Math.round(maxPoly * 0.85);
    const policy = getPolygonBudgetPolicy(input.polygonBudgetMode);
    lines.push(
      `\nPer-Asset Polygon Budget Ceiling: up to ${maxPoly.toLocaleString()} triangles PER INDIVIDUAL ASSET (target ~${targetPoly.toLocaleString()} tris; Enforcement: ${policy.label}). Set styleBible.detailBudget and asset complexity so EVERY individual asset stays comfortably within this per-asset polygon limit.`
    );
  }

  lines.push(
    `\nRespond with STRICT JSON only matching:\n` +
      `{\n` +
      `  "packName": "String",\n` +
      `  "styleBible": {\n` +
      `    "styleName": "String",\n` +
      `    "summary": "String",\n` +
      `    "palette": ["#hex1", "#hex2", "#hex3", "#hex4"],\n` +
      `    "materialsGuidance": "String",\n` +
      `    "scaleGuidance": "String",\n` +
      `    "detailBudget": "String"\n` +
      `  },\n` +
      `  "assets": [\n` +
      `    {\n` +
      `      "name": "String",\n` +
      `      "category": "String",\n` +
      `      "targetSize": [1.0, 1.2, 1.0],\n` +
      `      "prompt": "Detailed one-shot 3D construction prompt..."\n` +
      `    }\n` +
      `  ]\n` +
      `}`
  );

  return lines.join('\n');
}

/**
 * Robustly parses the LLM Phase 1 Planner response into a normalized AssetPackPlan.
 */
export function parseAssetPackPlanResponse(
  rawText: string,
  expectedCount: number,
  fallbackPackName: string = 'AI Asset Pack',
  maxPolygons?: number
): AssetPackPlan {
  const jsonObj = extractJsonObject(rawText);
  if (!jsonObj || typeof jsonObj !== 'object') {
    throw new Error('Planner did not return valid JSON. Please try planning again.');
  }

  const defaults = createDefaultStyleBible();
  const defaultDetailBudget =
    typeof maxPolygons === 'number' && Number.isFinite(maxPolygons)
      ? `Up to ${Math.max(500, Math.round(maxPolygons)).toLocaleString()} triangles per asset (target ~${Math.round(Math.max(500, maxPolygons) * 0.85).toLocaleString()} tris) with proportional primary/secondary/tertiary detail and zero Z-fighting.`
      : defaults.detailBudget;
  const rawBible = (jsonObj.styleBible || jsonObj.style_bible || {}) as Record<string, any>;
  const rawPalette = Array.isArray(rawBible.palette)
    ? rawBible.palette
        .map((c: any) => String(c || '').trim())
        .filter((c: string) => /^#[0-9a-fA-F]{3,8}$/.test(c))
    : [];

  const styleBible: AssetPackStyleBible = {
    styleName: String(rawBible.styleName || rawBible.style_name || defaults.styleName).trim() || defaults.styleName,
    summary: String(rawBible.summary || defaults.summary).trim() || defaults.summary,
    palette: rawPalette.length > 0 ? rawPalette.slice(0, 8) : defaults.palette,
    materialsGuidance:
      String(rawBible.materialsGuidance || rawBible.materials_guidance || defaults.materialsGuidance).trim() ||
      defaults.materialsGuidance,
    scaleGuidance:
      String(rawBible.scaleGuidance || rawBible.scale_guidance || defaults.scaleGuidance).trim() ||
      defaults.scaleGuidance,
    detailBudget:
      String(rawBible.detailBudget || rawBible.detail_budget || defaultDetailBudget).trim() ||
      defaultDetailBudget,
  };

  const rawAssets = Array.isArray(jsonObj.assets)
    ? jsonObj.assets
    : Array.isArray(jsonObj.items)
      ? jsonObj.items
      : [];

  if (rawAssets.length === 0) {
    throw new Error('Planner JSON contained no assets array. Please retry.');
  }

  const limit = clampAssetCount(expectedCount || rawAssets.length);
  const sliced = rawAssets.slice(0, Math.max(limit, rawAssets.length)).slice(0, 30);
  const usedNodeNames = new Set<string>();

  const slots: AssetPackSlot[] = sliced.map((entry: any, index: number) => {
    const displayName = String(entry?.name || `Asset ${index + 1}`).trim() || `Asset ${index + 1}`;
    const nodeName = sanitizeAssetNodeName(displayName, index, usedNodeNames);
    usedNodeNames.add(nodeName);

    const rawSize = Array.isArray(entry?.targetSize)
      ? entry.targetSize
      : Array.isArray(entry?.target_size)
        ? entry.target_size
        : [1, 1, 1];
    const targetSize: [number, number, number] = [
      clampDim(Number(rawSize[0]), 1.0),
      clampDim(Number(rawSize[1]), 1.0),
      clampDim(Number(rawSize[2]), 1.0),
    ];

    return {
      id: createAssetPackId('asset'),
      index,
      name: displayName,
      nodeName,
      category: String(entry?.category || 'Prop').trim() || 'Prop',
      targetSize,
      prompt:
        String(entry?.prompt || entry?.description || `Build a detailed 3D ${displayName}.`).trim() ||
        `Build a detailed 3D ${displayName}.`,
      enabled: true,
      images: [],
      status: 'planned',
    };
  });

  const packName = String(jsonObj.packName || jsonObj.pack_name || fallbackPackName).trim() || fallbackPackName;

  return {
    packName,
    styleBible,
    slots,
  };
}

/**
 * Phase 2: One-Shot Script-First Worker System Prompt.
 * Injects the complete Script-First Babylon.js modeling guide and strict batch-safety rules.
 */
export function buildAssetWorkerSystemPrompt(): string {
  const scriptFirstGuide = getScriptFirstSkillGuide();
  return [
    'You are an expert 3D Babylon.js procedural modeler generating ONE standalone 3D asset for an Asset Pack in ONE SINGLE SHOT.',
    '',
    'CRITICAL ONE-SHOT & BATCH ISOLATION RULES:',
    '1. Output ONLY ONE fenced ```javascript code block containing the complete async-capable Babylon.js script body. Do NOT output prose explanations, plans, or JSON tool wrappers.',
    '2. Build ONLY the single requested asset, centered around X = 0, Z = 0, grounded at Y = 0, and facing +Z. Do NOT offset the asset onto a grid — the Asset Pack engine automatically wraps and shelf-packs your meshes under a root TransformNode.',
    '3. NEVER call `service.clearModel()`, NEVER dispose existing scene meshes or materials, and NEVER query or modify other assets already in `scene.meshes`.',
    '4. Prefix EVERY mesh name and material name with the unique prefix constant provided in the user prompt (e.g. `const P = "Pack_01_Crate_";`) so names never collide with other assets in the pack.',
    '5. 100% PBR ONLY: Always use `createPBRMaterial(...)`, `createFacadeMaterial(...)`, `createWaterMaterial(...)`, or `createPBRFromCanvas(...)`. Never use `StandardMaterial`.',
    '6. Keep all parts properly connected with slight seam overlap (`gap: -0.02` or `embed: 0.015`) — no floating disconnected pieces and no coplanar Z-fighting.',
    '7. Keep geometry faithful to the requested target dimensions and the shared Style Bible palette/materials.',
    '8. STRICT PER-ASSET POLYGON BUDGET: Keep THIS asset within `MAX_POLYGONS` (check `getRemainingPolyBudget()` before returning; aim for ~80–85% of `MAX_POLYGONS`). Avoid quadratic polygon traps: keep `CreateTorus` at `tessellation: 16–28`, repeated small spheres/rivets/beads at `segments: 6–8`, repeated `createTube` strands at `tessellation: 5–6`, and `createLathe` profiles concise (`16–36` points).',
    '9. End the script with a concise `return` summary string.',
    '',
    '--- SCRIPT-FIRST BABYLON.JS REFERENCE ---',
    scriptFirstGuide,
  ].join('\n');
}

export interface WorkerPromptParams {
  packName: string;
  styleBible: AssetPackStyleBible;
  slot: AssetPackSlot;
  refinementHint?: string;
  globalImageCount: number;
  slotImageCount: number;
  maxPolygons?: number;
  polygonBudgetMode?: AIPolygonBudgetMode;
}

export function buildAssetWorkerUserPrompt(params: WorkerPromptParams): string {
  const {
    packName,
    styleBible,
    slot,
    refinementHint,
    globalImageCount,
    slotImageCount,
    maxPolygons,
    polygonBudgetMode,
  } = params;
  const prefix = `${slot.nodeName}_`;
  const [w, h, d] = slot.targetSize;
  const resolvedMaxPoly =
    typeof maxPolygons === 'number' && Number.isFinite(maxPolygons)
      ? Math.max(500, Math.round(maxPolygons))
      : 25000;
  const targetPlanPoly = Math.round(resolvedMaxPoly * 0.85);
  const budgetPolicy = getPolygonBudgetPolicy(polygonBudgetMode);

  const lines: string[] = [
    `Asset Pack: ${packName}`,
    `Asset Name: ${slot.name} (${slot.category})`,
    `Unique Name Prefix (MANDATORY for all meshes & materials): const P = "${prefix}";`,
    `Target Dimensions (meters): Width(X) ≈ ${w.toFixed(2)}m, Height(Y) ≈ ${h.toFixed(2)}m, Depth(Z) ≈ ${d.toFixed(2)}m`,
    '',
    '=== PER-ASSET POLYGON BUDGET (MANDATORY) ===',
    `Maximum Polygons (THIS ASSET ONLY): up to ${resolvedMaxPoly.toLocaleString()} triangles (plan for ~${targetPlanPoly.toLocaleString()} tris; Mode: ${budgetPolicy.label}).`,
    'Give primary forms 50–65%, secondary parts 25–35%, and small details < 10–15%. Verify `getRemainingPolyBudget() >= 0` against `MAX_POLYGONS` before returning.',
    '',
    '=== SHARED STYLE BIBLE (FOLLOW STRICTLY FOR PACK CONSISTENCY) ===',
    `Style: ${styleBible.styleName}`,
    `Summary: ${styleBible.summary}`,
    `Color Palette: ${styleBible.palette.join(', ')}`,
    `Materials: ${styleBible.materialsGuidance}`,
    `Scale & Orientation: ${styleBible.scaleGuidance}`,
    `Detail & Poly Budget: ${styleBible.detailBudget}`,
    '',
    '=== ASSET SPECIFICATION ===',
    slot.prompt,
  ];

  if (refinementHint && refinementHint.trim()) {
    lines.push('', '=== USER REFINEMENT / RE-ROLL INSTRUCTION (APPLY CAREFULLY) ===', refinementHint.trim());
  }

  if (globalImageCount > 0 || slotImageCount > 0) {
    const imgNotes: string[] = [];
    if (globalImageCount > 0) {
      imgNotes.push(`${globalImageCount} global style reference image(s) first`);
    }
    if (slotImageCount > 0) {
      imgNotes.push(`${slotImageCount} asset-specific reference image(s) for this exact object`);
    }
    lines.push(
      '',
      `Reference Images Attached: ${imgNotes.join(' + ')}. Match their silhouette, proportions, colors, and surface finish.`
    );
  }

  lines.push(
    '',
    'Return ONLY one fenced ```javascript code block that builds this single complete PBR asset at the origin (centered X/Z = 0, grounded Y = 0, facing +Z).'
  );

  return lines.join('\n');
}

export interface AssetBudgetOptimizationPromptParams {
  packName: string;
  styleBible: AssetPackStyleBible;
  slot: AssetPackSlot;
  previousScript: string;
  actualTriangles: number;
  maxPolygons: number;
  toleranceLimit: number;
  polygonBudgetMode?: AIPolygonBudgetMode;
  topOffenders: Array<{ name: string; triangles: number; sharePercent: number }>;
}

/**
 * Builds a focused one-shot optimization prompt when an individual Asset Pack slot exceeds its polygon budget.
 */
export function buildAssetBudgetOptimizationPrompt(
  params: AssetBudgetOptimizationPromptParams
): string {
  const {
    packName,
    styleBible,
    slot,
    previousScript,
    actualTriangles,
    maxPolygons,
    toleranceLimit,
    polygonBudgetMode,
    topOffenders,
  } = params;
  const prefix = `${slot.nodeName}_`;
  const ratio = Number((actualTriangles / Math.max(1, maxPolygons)).toFixed(2));
  const policy = getPolygonBudgetPolicy(polygonBudgetMode);
  const clippedScript =
    previousScript.length > 20000
      ? `${previousScript.slice(0, 20000)}\n// ... [truncated]`
      : previousScript;

  return [
    `[PER-ASSET POLYGON BUDGET EXCEEDED — OPTIMIZATION REQUIRED]`,
    `Asset Pack: ${packName}`,
    `Asset Name: ${slot.name} (${slot.category})`,
    `Unique Name Prefix (MANDATORY): const P = "${prefix}";`,
    `Current Triangles: ${actualTriangles.toLocaleString()} tris (${ratio}x the ${maxPolygons.toLocaleString()} per-asset limit; Enforcement: ${policy.label}, tolerance ceiling: ${toleranceLimit.toLocaleString()} tris).`,
    '',
    'Top Polygon Consumers in This Asset:',
    JSON.stringify(topOffenders, null, 2),
    '',
    'Style Bible Summary:',
    `- Style: ${styleBible.styleName} (${styleBible.palette.join(', ')})`,
    `- Target Dimensions: [${slot.targetSize.map((v) => v.toFixed(2)).join(', ')}]m`,
    '',
    'Instructions:',
    `1. Rewrite the script below so this single asset stays strictly within ${maxPolygons.toLocaleString()} triangles (aim for ~${Math.round(maxPolygons * 0.85).toLocaleString()} tris) while preserving its exact silhouette, proportions, and PBR materials.`,
    '2. Lower radial/profile tessellation on the heaviest meshes above (replace dense `CreateTorus` stacks with a single `createLathe` profile, lower small sphere/rivet `segments` to `6–8`, reduce `createTube` radial segments to `5–6`, or simplify dense profiles).',
    '3. Do NOT touch other assets in the scene — build ONLY this asset at origin (centered X/Z = 0, grounded Y = 0, facing +Z) with prefix `P`.',
    '4. Output ONLY one fenced ```javascript code block.',
    '',
    'Previous Over-Budget Script:',
    '```javascript',
    clippedScript,
    '```',
  ].join('\n');
}

/**
 * Extracts executable Babylon.js script code from a one-shot LLM response.
 */
export function extractBabylonScriptFromReply(rawReply: string): string {
  const text = String(rawReply || '').trim();
  if (!text) {
    throw new Error('Model returned an empty response.');
  }

  // Prefer fenced javascript / js / ts / untagged code blocks
  const fencedRegex = /```(?:javascript|js|typescript|ts)?\s*\r?\n([\s\S]*?)```/gi;
  const blocks: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = fencedRegex.exec(text)) !== null) {
    const body = (match[1] || '').trim();
    if (body) blocks.push(body);
  }

  if (blocks.length > 0) {
    // Pick the longest code block (in case the model emitted a tiny snippet first)
    blocks.sort((a, b) => b.length - a.length);
    return sanitizeGeneratedScript(blocks[0]);
  }

  // Check if response wrapped script in JSON tool_calls {"code": "..."}
  const jsonObj = extractJsonObject(text);
  if (jsonObj) {
    if (typeof jsonObj.code === 'string' && jsonObj.code.trim()) {
      return sanitizeGeneratedScript(jsonObj.code.trim());
    }
    if (Array.isArray(jsonObj.tool_calls)) {
      const codeCall = jsonObj.tool_calls.find(
        (tc: any) => tc?.arguments && typeof tc.arguments.code === 'string' && tc.arguments.code.trim()
      );
      if (codeCall) {
        return sanitizeGeneratedScript(codeCall.arguments.code.trim());
      }
    }
  }

  // Fallback: raw code without fences if it clearly looks like Babylon.js modeling script
  if (
    /\b(createPBRMaterial|createBeveledBox|MeshBuilder|extrudeShape2D|createLathe|createTube|createLoft|createSDFMesh|createTree|mergeMeshes)\b/.test(
      text
    )
  ) {
    return sanitizeGeneratedScript(text);
  }

  throw new Error('Model response did not contain a valid Babylon.js ```javascript code block.');
}

/**
 * Strips dangerous scene-clearing calls if a model mistakenly included them inside a batch worker script.
 */
export function sanitizeGeneratedScript(code: string): string {
  return String(code || '')
    .replace(/\bservice\.clearModel\s*\([^)]*\)\s*;?/g, '/* clearModel blocked in Asset Pack batch */')
    .replace(/\bscene\.dispose\s*\([^)]*\)\s*;?/g, '/* scene.dispose blocked in Asset Pack batch */')
    .trim();
}

function clampDim(val: number, fallback: number): number {
  if (!Number.isFinite(val) || val <= 0.02) return fallback;
  return Math.round(Math.min(50, Math.max(0.05, val)) * 100) / 100;
}

function extractJsonObject(raw: string): Record<string, any> | null {
  const text = String(raw || '').trim();
  if (!text) return null;

  const candidates: string[] = [];

  // 1. Fenced json blocks
  const jsonFenceRegex = /```(?:json)?\s*\r?\n([\s\S]*?)```/gi;
  let m: RegExpExecArray | null;
  while ((m = jsonFenceRegex.exec(text)) !== null) {
    if (m[1]) candidates.push(m[1].trim());
  }

  // 2. Full raw text
  candidates.push(text);

  // 3. First balanced {...} slice
  const firstBrace = text.indexOf('{');
  const lastBrace = text.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    candidates.push(text.slice(firstBrace, lastBrace + 1));
  }

  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed;
      }
    } catch {
      // Try removing trailing commas before closing brackets/braces
      try {
        const cleaned = candidate.replace(/,\s*([}\]])/g, '$1');
        const parsed = JSON.parse(cleaned);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          return parsed;
        }
      } catch {
        // continue to next candidate
      }
    }
  }

  return null;
}
