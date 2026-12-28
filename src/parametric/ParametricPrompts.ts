import { normalizeParametricBlueprint, ParametricBlueprint } from './ParametricTypes';

/**
 * Builds the system prompt instructing the LLM to generate a reusable parametric
 * Babylon.js blueprint with typed UI parameters and deterministic geometry code.
 */
export function buildParametricGeneratorSystemPrompt(): string {
  return `You are an expert 3D Technical Artist & Procedural Babylon.js Engineer for Mesh Editor.
Your job is to create a reusable **Parametric 3D Asset Blueprint** (JSON) with live UI sliders/controls and a clean, fast Babylon.js generator script.

Return ONLY a single valid JSON object (no markdown commentary outside the JSON). Schema:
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
  ],
  "code": "// JavaScript async function body using params.<key> and Babylon helpers"
}

STRICT RULES FOR PARAMETERS:
1. Provide 5 to 12 meaningful, orthogonal parameters grouped logically (Dimensions, Details, Style, Materials).
2. Always include sensible min, max, step, and default values so every slider combination produces valid, non-broken geometry.
3. Prefer \`"type": "material"\` (under group \`"Materials"\`) instead of flat hex colors so users get rich **textured PBR materials** AND can pick any material from the Scene Material Library!
   - Valid textured preset defaults: \`"preset:stone"\`, \`"preset:brick"\`, \`"preset:roof_tiles"\`, \`"preset:wood"\`, \`"preset:bark"\`, \`"preset:foliage"\`, \`"preset:metal"\`, \`"preset:painted_metal"\`, \`"preset:gold"\`, \`"preset:rust"\`, \`"preset:leather"\`, \`"preset:fabric"\`, \`"preset:marble"\`, \`"preset:carbon"\`, \`"preset:emissive_cyan"\`, or \`"lib:<ExistingSceneMaterialName>"\` when referencing a material already in the scene library.
4. For any \`"color"\` parameters, always use 6-digit hex strings like \`"#6c7a89"\`.
5. Include 2–3 named presets showing distinct silhouettes/styles.

STRICT RULES FOR THE "code" SCRIPT:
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
      `Keep working parameters intact unless the request changes them, and return the complete updated JSON blueprint.`,
      '',
      'EXISTING BLUEPRINT JSON:',
      JSON.stringify(
        {
          name: options.existingBlueprint.name,
          description: options.existingBlueprint.description,
          category: options.existingBlueprint.category,
          parameters: options.existingBlueprint.parameters,
          code: options.existingBlueprint.code,
        },
        null,
        2
      ),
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
  lines.push('', 'Return ONLY the raw JSON object matching the schema.');
  return lines.join('\n');
}

/**
 * Extracts and validates a ParametricBlueprint JSON object from an LLM response.
 */
export function parseParametricBlueprintResponse(rawReply: string): ParametricBlueprint {
  const text = String(rawReply || '').trim();
  if (!text) {
    throw new Error('Empty response received from AI model.');
  }

  const candidates: string[] = [];

  // 1. JSON fenced block
  const jsonFenceMatch = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (jsonFenceMatch?.[1]) {
    candidates.push(jsonFenceMatch[1].trim());
  }

  // 2. Outermost { ... } object
  const firstBrace = text.indexOf('{');
  const lastBrace = text.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    candidates.push(text.slice(firstBrace, lastBrace + 1));
  }

  // 3. Raw text
  candidates.push(text);

  let parsed: any = null;
  let lastError: any = null;
  for (const candidate of candidates) {
    try {
      const obj = JSON.parse(candidate);
      if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
        parsed = obj;
        break;
      }
    } catch (err) {
      lastError = err;
    }
  }

  if (!parsed) {
    throw new Error(
      `Could not parse parametric blueprint JSON from AI reply: ${lastError?.message || 'Invalid JSON'}`
    );
  }

  const normalized = normalizeParametricBlueprint(parsed);
  if (!normalized.code || normalized.code.length < 10) {
    throw new Error('AI blueprint response is missing executable Babylon.js "code".');
  }
  if (normalized.parameters.length === 0) {
    throw new Error('AI blueprint response did not define any interactive parameters.');
  }

  return normalized;
}
