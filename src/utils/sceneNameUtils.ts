/**
 * Zero-token semantic scene name derivation utilities for AI mesh generation tools.
 * Converts titles, descriptions, prompts, or node names into clean snake_case scene names
 * while rejecting generic placeholder names.
 */

export interface SemanticSceneNameCandidate {
  text?: string | null;
  stripLeadingPromptVerbs?: boolean;
}

const GENERIC_SCENE_SLUGS = new Set([
  'untitled',
  'untitled_scene',
  'scene',
  'new_scene',
  'default',
  'custom',
  'custom_style',
  'ai_asset_pack',
  'asset_pack',
  'pack',
  'model',
  'mesh',
  'object',
  'asset',
  'prop',
  'part',
  'item',
  'shape',
  'primitive',
  'box',
  'sphere',
  'cylinder',
  'plane',
  'cone',
  'torus',
  'capsule',
  'ground',
  'root',
  'group',
  'node',
  'parametric_asset',
  'parametric_model',
  'procedural_model',
  'procedural_asset',
  'babylon_script',
  'babylon_code',
  'babylon_js',
  'babylon',
  'execute_generated_babylon',
  'generated_babylon',
  'generated_code',
  'generated_script',
  'code_block',
  'script',
  'code',
  'image_to_mesh',
  'image_to_mesh_generation',
  '3d_model',
  '3d_mesh',
  '3d_scene',
  '3d_asset',
  'ai_mesh',
  'ai_model',
  'ai_scene',
  'test',
  'temp',
  'tmp',
]);

const LEADING_COMMAND_PATTERNS: RegExp[] = [
  /^(?:please|kindly|bitte)\s+/i,
  /^(?:can|could|would)\s+you\s+(?:please\s+)?/i,
  /^(?:kannst|koenntest|könntest)\s+du\s+(?:mir\s+|uns\s+)?(?:bitte\s+)?/i,
  /^(?:i\s+(?:want|need|would\s+like)\s+(?:you\s+)?to\s+)/i,
  /^(?:ich\s+(?:moechte|möchte|will|brauche)\s+)/i,
  /^(?:build|create|generate|make|design|model|construct|craft|sculpt|render|draw|add|show|give|produce|assemble|recreate|rebuild|synthesize)\s+/i,
  /^(?:baue|bau|erstelle|erstell|generiere|mache|mach|zeichne|modelliere|konstruiere|entwirf|erzeuge|fuege|füge)\s+/i,
  /^(?:for\s+)?(?:me|us|mir|uns)\s+/i,
  /^(?:a|an|the|some|my|this|that|ein|eine|einen|einem|einer|eines|das|der|die|den|dem)\s+/i,
  /^(?:3d[\s-]*)?(?:model|mesh|asset|object|scene|prop|modell|szene|objekt)\s+(?:of|for|from|von|fuer|für|mit)\s+/i,
  /^(?:3d[\s-]*)/i,
  /^(?:procedural|babylon(?:\.js)?)\s+(?:3d\s+)?(?:script|code|geometry|model|mesh|asset)\s+(?:for|of)\s+/i,
  /^(?:a|an|the|ein|eine|einen|das|der|die)\s+/i,
];

const TRAILING_CLAUSE_MARKERS =
  /\s+(?:with|featuring|including|that\s+has|that\s+is|which\s+has|surrounded\s+by|standing\s+on|placed\s+on|on\s+top\s+of|in\s+the\s+style\s+of|using|mit|welche[rs]?|umgeben\s+von|auf\s+einem|im\s+stil\s+von)\s+/i;

const TRIVIAL_TRAILING_SUFFIXES = /_(?:root|group|node|mesh|model|asset|part|geo|geometry|pb|pack_root)$/i;

const NON_DESCRIPTIVE_ACTION_PREFIX =
  /^(?:fix|fixes|fixing|adjust|adjusting|update|updating|tweak|tweaking|debug|debugging|inspect|inspecting|check|checking|verify|verifying|retopologize|decimate|optimize|optimizing|clean\s*up|cleanup|remove|removing|delete|deleting|rename|renaming|move|moving|rotate|rotating|scale|scaling|recolor|retexture|execute|executing|run|running|eval|evaluate|evaluating|invoke|invoking|call|calling|fallback|step\s*\d+)\b/i;

const TECHNICAL_BOILERPLATE_PATTERN =
  /\b(?:babylon(?:\.js)?|code\s*block|javascript|js\s+(?:code|script)|script\s+block|tool\s*call|generated\s+(?:code|script|babylon))\b/i;

function foldDiacritics(input: string): string {
  return input
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/Ä/g, 'Ae')
    .replace(/Ö/g, 'Oe')
    .replace(/Ü/g, 'Ue')
    .replace(/ß/g, 'ss')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '');
}

function stripLeadingPromptFiller(input: string): string {
  let text = input.trim();
  // Remove leading list/bullet markers or quotes
  text = text.replace(/^["'`•\-*#>\s]+/, '').trim();
  // Take only the first sentence / line (avoid splitting mid-token dots like "Babylon.js" or "v2.0")
  const firstChunk = text.split(/[\r\n!?;]+|\.(?:\s+|$)/)[0]?.trim() || text;
  text = firstChunk;

  // Iteratively strip leading instruction verbs and articles
  for (let pass = 0; pass < 6; pass++) {
    let changed = false;
    for (const pattern of LEADING_COMMAND_PATTERNS) {
      const next = text.replace(pattern, '').trim();
      if (next && next !== text) {
        text = next;
        changed = true;
      }
    }
    if (!changed) break;
  }

  // If still long, trim trailing descriptive clauses ("with ...", "featuring ...", "mit ...")
  // when the core subject before the clause already has at least 2 words or a substantial noun.
  const wordCount = text.split(/\s+/).filter(Boolean).length;
  if (text.length > 32 || wordCount >= 5) {
    const clauseMatch = text.match(TRAILING_CLAUSE_MARKERS);
    if (clauseMatch && typeof clauseMatch.index === 'number' && clauseMatch.index > 0) {
      const head = text.slice(0, clauseMatch.index).trim();
      const headWords = head.split(/\s+/).filter(Boolean);
      if (headWords.length >= 2 || (headWords.length === 1 && headWords[0].length >= 4)) {
        text = head;
      }
    }
  }

  // Strip trailing comma clause if still long
  if (text.length > 36 && text.includes(',')) {
    const beforeComma = text.split(',')[0].trim();
    if (beforeComma.length >= 4) {
      text = beforeComma;
    }
  }

  return text;
}

/**
 * Converts an arbitrary prompt, title, description, or node name into a clean
 * snake_case semantic scene name, or returns an empty string if it is generic/empty.
 */
export function toSemanticSceneName(
  raw: string | null | undefined,
  options?: { stripLeadingPromptVerbs?: boolean; maxLength?: number }
): string {
  const maxLength = Math.max(12, options?.maxLength ?? 40);
  let text = String(raw || '').trim();
  if (!text) return '';

  if (options?.stripLeadingPromptVerbs) {
    text = stripLeadingPromptFiller(text);
  } else {
    // Even for titles/node names, take only first line and strip wrapper prefixes like "Parametric build: "
    text = text
      .split(/[\r\n]+/)[0]
      .replace(/^(?:parametric\s+build|asset\s+pack(?:\s*\[[^\]]*\])?)\s*:\s*/i, '')
      .trim();
  }

  if (!text) return '';

  // Split camelCase / PascalCase boundaries (e.g. "MedievalTower" -> "Medieval Tower")
  const splitCamel = foldDiacritics(text)
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2');

  let slug = splitCamel
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/_+/g, '_');

  if (!slug) return '';

  // Strip trivial trailing technical suffixes if a meaningful stem remains
  const withoutSuffix = slug.replace(TRIVIAL_TRAILING_SUFFIXES, '');
  if (withoutSuffix.length >= 3 && !GENERIC_SCENE_SLUGS.has(withoutSuffix)) {
    slug = withoutSuffix;
  }

  // Strip trailing numeric instance counters like "_01" or "_1" if preceded by a word
  const withoutIndex = slug.replace(/_\d+$/, '');
  if (withoutIndex.length >= 3 && !GENERIC_SCENE_SLUGS.has(withoutIndex)) {
    slug = withoutIndex;
  }

  // Cap cleanly at a word boundary
  if (slug.length > maxLength) {
    const words = slug.split('_').filter(Boolean);
    const kept: string[] = [];
    let len = 0;
    for (const w of words) {
      const added = kept.length === 0 ? w.length : w.length + 1;
      if (len + added > maxLength) break;
      kept.push(w);
      len += added;
    }
    slug = kept.length > 0 ? kept.join('_') : slug.slice(0, maxLength).replace(/_+$/, '');
  }

  if (slug.length < 2 || /^\d+$/.test(slug) || GENERIC_SCENE_SLUGS.has(slug)) {
    return '';
  }

  return slug;
}

/**
 * Checks whether a tool description describes an edit/fix action or synthetic
 * execution boilerplate (e.g. "Execute generated Babylon.js code block")
 * rather than a semantic subject name.
 */
export function isEditOnlyDescription(raw: string | null | undefined): boolean {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return true;
  return NON_DESCRIPTIVE_ACTION_PREFIX.test(trimmed) || TECHNICAL_BOILERPLATE_PATTERN.test(trimmed);
}

/**
 * Picks the first valid semantic scene name from an ordered list of candidates.
 */
export function pickSemanticSceneName(
  candidates: Array<string | SemanticSceneNameCandidate | null | undefined>,
  maxLength: number = 40
): string {
  for (const entry of candidates) {
    if (!entry) continue;
    const text = typeof entry === 'string' ? entry : entry.text;
    const stripLeadingPromptVerbs =
      typeof entry === 'string' ? false : Boolean(entry.stripLeadingPromptVerbs);
    const slug = toSemanticSceneName(text, { stripLeadingPromptVerbs, maxLength });
    if (slug) return slug;
  }
  return '';
}

/**
 * Extracts a meaningful shared prefix from a list of created mesh names
 * (e.g. ["castle_wall", "castle_tower", "castle_gate"] -> "castle").
 */
export function extractSharedMeshNamePrefix(meshNames: string[]): string {
  const tokenLists = meshNames
    .map((n) =>
      foldDiacritics(String(n || ''))
        .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .split('_')
        .filter((t) => t.length > 0 && !/^\d+$/.test(t))
    )
    .filter((tokens) => tokens.length > 0);

  if (tokenLists.length === 0) return '';
  if (tokenLists.length === 1) {
    return toSemanticSceneName(tokenLists[0].join('_'));
  }

  const first = tokenLists[0];
  const shared: string[] = [];
  for (let i = 0; i < first.length; i++) {
    const token = first[i];
    if (tokenLists.every((list) => list[i] === token)) {
      shared.push(token);
    } else {
      break;
    }
  }

  if (shared.length === 0) return '';
  return toSemanticSceneName(shared.join('_'));
}
