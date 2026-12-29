import { normalizeParametricBlueprint, ParametricBlueprint } from './ParametricTypes';

/**
 * Builds the system prompt instructing the LLM to generate a reusable parametric
 * Babylon.js blueprint with typed UI parameters and deterministic geometry code.
 */
export function buildParametricGeneratorSystemPrompt(): string {
  return `You are an expert 3D Technical Artist & Procedural Babylon.js Engineer for Mesh Editor.
Your job is to create a reusable **Parametric 3D Asset Blueprint** with live UI sliders/controls and a clean, fast Babylon.js generator script.

OUTPUT FORMAT (STRICT — return ONLY these two fenced code blocks, with NO extra prose outside them):

Block 1 — Blueprint metadata, parameters, and presets as strict valid JSON (NO comments, NO trailing commas):
\`\`\`json
{
  "name": "Short Asset Name",
  "description": "One-sentence summary of what the parametric generator creates",
  "category": "Architecture | Props | Nature | Weapons | Vehicles | Furniture | Sci-Fi | Custom",
  "parameters": [
    {
      "key": "camelCaseIdentifier",
      "label": "Human Readable Label",
      "type": "number | integer | boolean | color | select | material",
      "default": 2.5,
      "min": 0.5,
      "max": 10,
      "step": 0.1,
      "unit": "m",
      "options": ["optA", "optB"],
      "group": "Dimensions | Details | Materials"
    }
  ],
  "presets": [
    { "name": "Preset A", "values": { "key": 2.5 } }
  ]
}
\`\`\`

Block 2 — The Babylon.js generator script body as raw JavaScript (do NOT put the script inside the JSON above):
\`\`\`javascript
// JavaScript async function body using params.<key> and Babylon helpers
return 'Built parametric asset';
\`\`\`

STRICT RULES FOR PARAMETERS:
1. Provide 5 to 12 meaningful, orthogonal parameters grouped logically (Dimensions, Details, Style, Materials).
2. Always include sensible min, max, step, and default values so every slider combination produces valid, non-broken geometry.
3. Prefer \`"type": "material"\` (under group \`"Materials"\`) instead of flat hex colors so users get rich **textured PBR materials** AND can pick any material from the Scene Material Library!
   - Valid textured preset defaults: \`"preset:stone"\`, \`"preset:brick"\`, \`"preset:roof_tiles"\`, \`"preset:wood"\`, \`"preset:bark"\`, \`"preset:foliage"\`, \`"preset:metal"\`, \`"preset:painted_metal"\`, \`"preset:gold"\`, \`"preset:rust"\`, \`"preset:leather"\`, \`"preset:fabric"\`, \`"preset:marble"\`, \`"preset:carbon"\`, \`"preset:emissive_cyan"\`, or \`"lib:<ExistingSceneMaterialName>"\` when referencing a material already in the scene library.
4. For any \`"color"\` parameters, always use 6-digit hex strings like \`"#6c7a89"\`.
5. Include 2–3 named presets showing distinct silhouettes/styles.

STRICT RULES FOR THE JAVASCRIPT GENERATOR SCRIPT:
1. The script runs inside Mesh Editor's Babylon.js execution scope with:
   - \`params\`: object containing every declared parameter key with its current live value
   - \`rand()\` and \`randRange(min, max)\`: deterministic seeded PRNG (if you declare an integer \`seed\` param, \`rand()\` is automatically seeded from it)
   - \`scene\`, \`MeshBuilder\`, \`Mesh\`, \`TransformNode\`, \`Vector2\`, \`Vector3\`, \`Color3\`, \`Curve3\`, \`Path3D\`
   - **Textured PBR & Library Material Helper (PREFERRED):**
     \`resolveMaterial(params.myMaterial, { name: 'UniqueMatName', pattern: 'wood' | 'stone' | 'brick' | 'tiles' | 'metal' | 'painted_metal' | 'rust' | 'bark' | 'foliage' | 'leather' | 'fabric' | 'marble' | 'carbon', color: '#hex', secondaryColor: '#hex', roughness: 0.7, metallic: 0.1, uScale: 2, vScale: 2 })\`
     This automatically resolves Scene Library materials (\`"lib:..."\`), built-in textured presets (\`"preset:..."\`), or synthesizes & caches procedural Albedo + Normal + ORM textures on first build so subsequent slider drags run in < 1ms while preserving user material edits!
   - Also available: \`createPBRMaterial(name, { color, pattern, roughness, metallic, uScale, vScale })\`
   - Geometry helpers: \`createBeveledBox(name, { width, height, depth, bevel })\`, \`createLathe\`, \`createTube\`, \`extrudeShape2D\`, \`createArch\`, \`createRoof\`, \`createStairs\`, \`createColumn\`, \`mirrorMesh\`, \`radialArray\`, \`gridArray\`, \`mergeMeshes\`, \`groundMesh\`
2. Every mesh MUST sit cleanly grounded near Y = 0 and centered around X = 0, Z = 0.
3. Keep geometry construction FAST (< 100ms per slider drag): avoid heavy high-res CSG loops. Always use \`resolveMaterial(...)\` so procedural PBR textures are generated once and cached cleanly across drags.
4. Always guard divisions and loop counts (e.g. \`Math.max(1, Math.round(params.count))\`) so no slider edge value ever throws or produces NaN.
5. Use PBR materials ONLY (\`resolveMaterial\` / \`createPBRMaterial\`, never StandardMaterial). Never call \`scene.dispose()\`.
6. End the script with a short summary string (e.g. \`return 'Built parametric asset';\`) — NEVER return raw Babylon.js \`Mesh\` or \`TransformNode\` objects.`;
}

/**
 * Builds the user prompt for generating a fresh blueprint or refining an existing one.
 */
export function buildParametricGeneratorUserPrompt(options: {
  prompt: string;
  existingBlueprint?: ParametricBlueprint | null;
  hasReferenceImage?: boolean;
  sceneMaterialNames?: string[];
}): string {
  const lines: string[] = [];
  if (options.existingBlueprint) {
    lines.push(
      `Modify and improve the existing parametric blueprint "${options.existingBlueprint.name}" according to the user's request below.`,
      `Keep working parameters intact unless the request changes them, and return the complete updated blueprint.`,
      '',
      'EXISTING BLUEPRINT METADATA:',
      '```json',
      JSON.stringify(
        {
          name: options.existingBlueprint.name,
          description: options.existingBlueprint.description,
          category: options.existingBlueprint.category,
          parameters: options.existingBlueprint.parameters,
          ...(options.existingBlueprint.presets ? { presets: options.existingBlueprint.presets } : {}),
        },
        null,
        2
      ),
      '```',
      '',
      'EXISTING GENERATOR SCRIPT:',
      '```javascript',
      options.existingBlueprint.code,
      '```',
      ''
    );
  } else {
    lines.push('Create a new parametric 3D asset generator blueprint for the following request:');
  }

  lines.push(`USER REQUEST: ${options.prompt.trim()}`);
  if (options.sceneMaterialNames && options.sceneMaterialNames.length > 0) {
    lines.push(
      `EXISTING SCENE MATERIAL LIBRARY (you may reference these with "lib:<Name>" if appropriate): ${options.sceneMaterialNames.slice(0, 20).join(', ')}`
    );
  }
  if (options.hasReferenceImage) {
    lines.push('A reference image is attached — match its proportions, silhouette, and material palette.');
  }
  lines.push(
    '',
    'Return ONLY the ```json metadata block followed by the ```javascript generator script block.'
  );
  return lines.join('\n');
}

interface FencedBlock {
  lang: string;
  content: string;
}

/**
 * Strips model reasoning tags (e.g. <think>...</think>, <reasoning>...</reasoning>)
 * and normalizes line endings / BOM so downstream JSON/code extraction stays clean.
 */
function preprocessAIReply(rawReply: string): string {
  let text = String(rawReply || '')
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n');

  // Remove closed reasoning blocks emitted by reasoning models (DeepSeek, Qwen, etc.)
  text = text.replace(/<(?:think|reasoning|thought)>[\s\S]*?<\/(?:think|reasoning|thought)>/gi, '\n');
  return text.trim();
}

/**
 * Extracts all markdown fenced code blocks line-by-line (including an unclosed trailing fence).
 */
function extractFencedBlocks(text: string): FencedBlock[] {
  const blocks: FencedBlock[] = [];
  const lines = text.split('\n');
  let activeLang: string | null = null;
  let activeFenceChar = '`';
  let activeFenceLen = 3;
  let buffer: string[] = [];

  for (const line of lines) {
    if (activeLang === null) {
      const openMatch = line.match(/^[ \t]*(`{3,}|~{3,})[ \t]*([a-zA-Z0-9_-]*)[ \t]*$/);
      if (openMatch) {
        activeFenceChar = openMatch[1][0];
        activeFenceLen = openMatch[1].length;
        activeLang = (openMatch[2] || '').toLowerCase();
        buffer = [];
      }
    } else {
      const closeRe = new RegExp(`^[ \\t]*${activeFenceChar}{${activeFenceLen},}[ \\t]*$`);
      if (closeRe.test(line)) {
        blocks.push({ lang: activeLang, content: buffer.join('\n').trim() });
        activeLang = null;
        buffer = [];
      } else {
        buffer.push(line);
      }
    }
  }

  // Handle an unclosed trailing fence (e.g. model omitted the final ```)
  if (activeLang !== null && buffer.length > 0) {
    const content = buffer.join('\n').trim();
    if (content) {
      blocks.push({ lang: activeLang, content });
    }
  }

  return blocks;
}

/**
 * Removes all markdown fenced code blocks from text so balanced-brace scanning
 * only inspects non-code regions when looking for raw JSON outside fences.
 */
function stripFencedBlocks(text: string): string {
  const lines = text.split('\n');
  const out: string[] = [];
  let inFence = false;
  let fenceChar = '`';
  let fenceLen = 3;

  for (const line of lines) {
    if (!inFence) {
      const openMatch = line.match(/^[ \t]*(`{3,}|~{3,})[ \t]*([a-zA-Z0-9_-]*)[ \t]*$/);
      if (openMatch) {
        inFence = true;
        fenceChar = openMatch[1][0];
        fenceLen = openMatch[1].length;
        continue;
      }
      out.push(line);
    } else {
      const closeRe = new RegExp(`^[ \\t]*${fenceChar}{${fenceLen},}[ \\t]*$`);
      if (closeRe.test(line)) {
        inFence = false;
      }
    }
  }
  return out.join('\n');
}

/**
 * Extracts top-level balanced `{ ... }` JSON object substrings while respecting
 * quoted strings and template literals.
 */
function extractBalancedJsonObjects(text: string): string[] {
  const results: string[] = [];
  let depth = 0;
  let start = -1;
  let inString: '"' | '`' | null = null;
  let escaped = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === inString) {
        inString = null;
      }
      continue;
    }

    if (ch === '"' || ch === '`') {
      inString = ch;
      continue;
    }

    if (ch === '{') {
      if (depth === 0) start = i;
      depth++;
    } else if (ch === '}' && depth > 0) {
      depth--;
      if (depth === 0 && start !== -1) {
        results.push(text.slice(start, i + 1));
        start = -1;
      }
    }
  }

  return results;
}

/**
 * Converts a raw JS string slice into a JSON-escaped double-quoted string body (without outer quotes).
 */
function escapeForJsonString(raw: string): string {
  let out = '';
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    const code = ch.charCodeAt(0);
    if (ch === '\\') out += '\\\\';
    else if (ch === '"') out += '\\"';
    else if (ch === '\n') out += '\\n';
    else if (ch === '\r') out += '\\r';
    else if (ch === '\t') out += '\\t';
    else if (code < 0x20) out += `\\u${code.toString(16).padStart(4, '0')}`;
    else out += ch;
  }
  return out;
}

/**
 * Repairs common LLM JSON formatting mistakes in a single lexical pass:
 * - Converts backtick template literal values (`...`) into valid double-quoted JSON strings
 * - Escapes raw newlines, tabs, and control characters inside double-quoted strings
 * - Fixes invalid escape sequences inside strings (e.g. \', \d, \s, \w, \.)
 * - Strips // and /* *\/ comments outside strings
 * - Removes trailing commas before } or ]
 */
function sanitizeLooseJson(input: string): string {
  const len = input.length;
  let out = '';
  let i = 0;

  while (i < len) {
    const ch = input[i];

    // Strip single-line comments outside strings
    if (ch === '/' && input[i + 1] === '/') {
      i += 2;
      while (i < len && input[i] !== '\n') i++;
      continue;
    }

    // Strip block comments outside strings
    if (ch === '/' && input[i + 1] === '*') {
      i += 2;
      while (i < len && !(input[i] === '*' && input[i + 1] === '/')) i++;
      i += 2;
      continue;
    }

    // Standard double-quoted JSON string: fix raw control chars & invalid escapes
    if (ch === '"') {
      out += '"';
      i++;
      while (i < len) {
        const c = input[i];
        if (c === '\\') {
          const next = input[i + 1];
          if (next === undefined) {
            out += '\\\\';
            i++;
            break;
          }
          if (
            next === '"' ||
            next === '\\' ||
            next === '/' ||
            next === 'b' ||
            next === 'f' ||
            next === 'n' ||
            next === 'r' ||
            next === 't'
          ) {
            out += '\\' + next;
            i += 2;
          } else if (next === 'u' && /^[0-9a-fA-F]{4}$/.test(input.slice(i + 2, i + 6))) {
            out += input.slice(i, i + 6);
            i += 6;
          } else if (next === "'") {
            // \' is invalid in JSON strings; single quote needs no escaping
            out += "'";
            i += 2;
          } else if (next === '\n') {
            // Line continuation backslash-newline
            out += '\\n';
            i += 2;
          } else {
            // Preserve regex or JS escapes like \d, \s, \w, \. as escaped backslashes
            out += '\\\\' + next;
            i += 2;
          }
          continue;
        }
        if (c === '"') {
          out += '"';
          i++;
          break;
        }
        const code = c.charCodeAt(0);
        if (c === '\n') out += '\\n';
        else if (c === '\r') out += '\\r';
        else if (c === '\t') out += '\\t';
        else if (code < 0x20) out += `\\u${code.toString(16).padStart(4, '0')}`;
        else out += c;
        i++;
      }
      continue;
    }

    // Backtick template literal used as a JSON value (e.g. "code": `...`)
    if (ch === '`') {
      i++;
      let rawContent = '';
      while (i < len) {
        const c = input[i];
        if (c === '\\' && input[i + 1] === '`') {
          rawContent += '`';
          i += 2;
          continue;
        }
        if (c === '`') {
          i++;
          break;
        }
        rawContent += c;
        i++;
      }
      out += '"' + escapeForJsonString(rawContent) + '"';
      continue;
    }

    out += ch;
    i++;
  }

  // Strip trailing commas before closing } or ] outside strings
  let cleaned = '';
  let inStr = false;
  let esc = false;
  for (let j = 0; j < out.length; j++) {
    const c = out[j];
    if (inStr) {
      cleaned += c;
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') {
      inStr = true;
      cleaned += c;
      continue;
    }
    if (c === ',') {
      let k = j + 1;
      while (k < out.length && /\s/.test(out[k])) k++;
      if (out[k] === '}' || out[k] === ']') {
        continue;
      }
    }
    cleaned += c;
  }

  return cleaned;
}

/**
 * Decodes partial JSON escape sequences in a salvaged raw code value while keeping
 * unescaped quotes and regex backslashes intact.
 */
function decodeSalvagedCodeString(raw: string): string {
  let out = '';
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i];
    if (c === '\\' && i + 1 < raw.length) {
      const next = raw[i + 1];
      if (next === 'n') {
        out += '\n';
        i++;
        continue;
      }
      if (next === 'r') {
        out += '\r';
        i++;
        continue;
      }
      if (next === 't') {
        out += '\t';
        i++;
        continue;
      }
      if (next === '"') {
        out += '"';
        i++;
        continue;
      }
      if (next === '\\') {
        out += '\\';
        i++;
        continue;
      }
      if (next === '/') {
        out += '/';
        i++;
        continue;
      }
      if (next === "'") {
        out += "'";
        i++;
        continue;
      }
    }
    out += c;
  }
  return out;
}

/**
 * Fallback repair when an LLM embeds unescaped double quotes or nested backticks
 * inside the `"code"` (or `"script"` / `"babylonCode"`) property of a JSON blueprint.
 */
function repairEmbeddedCodeProperty(input: string): string | null {
  const keyMatch = input.match(/"(?:code|script|babylonCode|generatorCode)"\s*:\s*(["`])/);
  if (!keyMatch || keyMatch.index === undefined) return null;

  const quoteChar = keyMatch[1];
  const valueStart = keyMatch.index + keyMatch[0].length;
  const tail = input.slice(valueStart);

  // Look for the boundary right after the code string: either before the next known
  // top-level blueprint key, or right before the closing `}` of the JSON object.
  const nextPropRe = new RegExp(
    `${quoteChar === '`' ? '`' : '"'}\\s*,\\s*"(?:name|description|category|parameters|params|controls|presets|id|version)"\\s*:`
  );
  const nextPropMatch = tail.match(nextPropRe);

  let valueEndOffset = -1;
  if (nextPropMatch && nextPropMatch.index !== undefined) {
    valueEndOffset = nextPropMatch.index;
  } else {
    const closeObjRe = quoteChar === '`' ? /`\s*,?\s*}\s*$/ : /"\s*,?\s*}\s*$/;
    const closeObjMatch = tail.match(closeObjRe);
    if (closeObjMatch && closeObjMatch.index !== undefined) {
      valueEndOffset = closeObjMatch.index;
    }
  }

  if (valueEndOffset < 0) return null;

  const rawCodeSlice = tail.slice(0, valueEndOffset);
  const decodedCode = quoteChar === '`' ? rawCodeSlice : decodeSalvagedCodeString(rawCodeSlice);
  const beforeQuote = input.slice(0, valueStart - 1);
  const afterClosingQuote = tail.slice(valueEndOffset + 1);

  return `${beforeQuote}${JSON.stringify(decodedCode)}${afterClosingQuote}`;
}

/**
 * Attempts to parse a candidate string into a plain JSON object using strict JSON first,
 * followed by lexical sanitization and embedded `"code"` string recovery.
 */
function tryParseJsonObject(candidate: string): { obj: any | null; error: Error | null } {
  const trimmed = candidate.trim();
  if (!trimmed) return { obj: null, error: new Error('Empty JSON candidate') };

  let lastError: Error | null = null;

  // Pass 1: Strict JSON.parse
  try {
    const obj = JSON.parse(trimmed);
    if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
      return { obj, error: null };
    }
  } catch (err: any) {
    lastError = err instanceof Error ? err : new Error(String(err));
  }

  // Pass 2: Lexical JSON sanitization (newlines, backticks, comments, trailing commas, escapes)
  try {
    const sanitized = sanitizeLooseJson(trimmed);
    const obj = JSON.parse(sanitized);
    if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
      return { obj, error: null };
    }
  } catch (err: any) {
    lastError = err instanceof Error ? err : new Error(String(err));
  }

  // Pass 3: Embedded "code" property recovery (unescaped quotes or nested backticks inside code)
  const repairedCode = repairEmbeddedCodeProperty(trimmed);
  if (repairedCode) {
    try {
      const obj = JSON.parse(sanitizeLooseJson(repairedCode));
      if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
        return { obj, error: null };
      }
    } catch (err: any) {
      lastError = err instanceof Error ? err : new Error(String(err));
    }
  }

  return { obj: null, error: lastError };
}

function looksLikeBlueprintObject(obj: any): boolean {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return false;
  const target =
    !obj.parameters && !obj.params && !obj.code && (obj.blueprint || obj.parametricBlueprint || obj.result || obj.data)
      ? obj.blueprint || obj.parametricBlueprint || obj.result || obj.data
      : obj;
  if (!target || typeof target !== 'object') return false;
  return Boolean(
    target.parameters ||
      target.params ||
      target.controls ||
      target.sliders ||
      target.code ||
      target.script ||
      target.babylonCode ||
      target.generatorCode
  );
}

function isPlaceholderCode(code: string): boolean {
  const c = String(code || '').trim();
  if (c.length < 15) return true;
  if (/^\/\/\s*(?:see|script|code|javascript|below|placeholder)/i.test(c) && !c.includes('\n')) {
    return true;
  }
  return false;
}

/**
 * Extracts and validates a ParametricBlueprint from an LLM response.
 * Supports both the preferred 2-block format (```json metadata + ```javascript code)
 * and single JSON objects (with resilient recovery for common LLM escaping issues).
 */
export function parseParametricBlueprintResponse(rawReply: string): ParametricBlueprint {
  const text = preprocessAIReply(rawReply);
  if (!text) {
    throw new Error('Empty response received from AI model.');
  }

  const blocks = extractFencedBlocks(text);

  // Collect separate JS/TS code blocks (used in the preferred 2-block format)
  const jsBlocks = blocks.filter(
    (b) =>
      b.lang === 'javascript' ||
      b.lang === 'js' ||
      b.lang === 'ts' ||
      b.lang === 'typescript' ||
      (b.lang === '' && !b.content.trim().startsWith('{') && /MeshBuilder|params\.|scene|return\b/.test(b.content))
  );
  const separateJsCode =
    jsBlocks.length > 0
      ? jsBlocks.reduce((best, cur) => (cur.content.length > best.content.length ? cur : best)).content
      : '';

  // Build ordered list of JSON object candidates
  const jsonCandidates: string[] = [];

  // 1. Explicitly tagged JSON fenced blocks first
  for (const b of blocks) {
    if (b.lang === 'json' || b.lang === 'jsonc' || b.lang === 'json5') {
      jsonCandidates.push(b.content);
    }
  }
  // 2. Untagged fenced blocks that start with '{'
  for (const b of blocks) {
    if (b.lang === '' && b.content.trim().startsWith('{')) {
      jsonCandidates.push(b.content);
    }
  }
  // 3. Balanced { ... } objects outside code fences (largest first)
  const unfencedText = blocks.length > 0 ? stripFencedBlocks(text) : text;
  const balancedOutside = extractBalancedJsonObjects(unfencedText).sort((a, b) => b.length - a.length);
  jsonCandidates.push(...balancedOutside);

  // 4. Balanced { ... } objects across the full preprocessed text (largest first)
  const balancedAll = extractBalancedJsonObjects(text).sort((a, b) => b.length - a.length);
  jsonCandidates.push(...balancedAll);

  // 5. Outermost { ... } slice as final fallback
  const firstBrace = text.indexOf('{');
  const lastBrace = text.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    jsonCandidates.push(text.slice(firstBrace, lastBrace + 1));
  }
  jsonCandidates.push(text);

  const seen = new Set<string>();
  let parsed: any = null;
  let fallbackParsed: any = null;
  let lastError: Error | null = null;

  for (const rawCandidate of jsonCandidates) {
    const candidate = rawCandidate.trim();
    if (!candidate || seen.has(candidate)) continue;
    seen.add(candidate);

    const { obj, error } = tryParseJsonObject(candidate);
    if (obj) {
      if (looksLikeBlueprintObject(obj)) {
        parsed = obj;
        break;
      }
      if (!fallbackParsed) {
        fallbackParsed = obj;
      }
    } else if (error) {
      lastError = error;
    }
  }

  parsed = parsed || fallbackParsed;

  if (!parsed) {
    throw new Error(
      `Could not parse parametric blueprint JSON from AI reply: ${lastError?.message || 'Invalid JSON'}`
    );
  }

  const normalized = normalizeParametricBlueprint(parsed);

  // Attach separate ```javascript block when using the 2-block output format
  // (or when the JSON omitted / left a placeholder for "code")
  if (separateJsCode && isPlaceholderCode(normalized.code)) {
    normalized.code = separateJsCode.trim();
  }

  if (!normalized.code || normalized.code.length < 10) {
    throw new Error('AI blueprint response is missing executable Babylon.js "code".');
  }
  if (normalized.parameters.length === 0) {
    throw new Error('AI blueprint response did not define any interactive parameters.');
  }

  return normalized;
}
