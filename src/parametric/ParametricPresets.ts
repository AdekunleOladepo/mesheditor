import { ParametricBlueprint } from './ParametricTypes';

/**
 * Built-in offline starter parametric blueprints with textured PBR material slots
 * (supporting both cached procedural PBR presets and any material from the Scene Material Library).
 */
export const PARAMETRIC_STARTER_BLUEPRINTS: readonly ParametricBlueprint[] = [
  {
    id: 'starter_fantasy_tower',
    name: 'Watchtower',
    description: 'Stylized medieval stone watchtower with textured PBR masonry, roof tiles, oak door, and customizable dimensions.',
    category: 'Architecture',
    parameters: [
      { key: 'height', label: 'Tower Height', type: 'number', default: 5.5, min: 2.5, max: 12, step: 0.25, unit: 'm', group: 'Dimensions' },
      { key: 'radius', label: 'Base Radius', type: 'number', default: 1.4, min: 0.8, max: 3.0, step: 0.05, unit: 'm', group: 'Dimensions' },
      { key: 'sides', label: 'Tower Sides', type: 'integer', default: 10, min: 6, max: 24, step: 1, group: 'Dimensions' },
      { key: 'roofPitch', label: 'Roof Height', type: 'number', default: 2.4, min: 0.8, max: 5.0, step: 0.1, unit: 'm', group: 'Roof & Top' },
      { key: 'battlements', label: 'Battlements', type: 'integer', default: 8, min: 4, max: 16, step: 1, group: 'Roof & Top' },
      { key: 'hasRoof', label: 'Conical Roof', type: 'boolean', default: true, group: 'Roof & Top' },
      { key: 'hasDoor', label: 'Wooden Door', type: 'boolean', default: true, group: 'Details' },
      { key: 'stoneMaterial', label: 'Stone Material', type: 'material', default: 'preset:stone', group: 'Materials' },
      { key: 'roofMaterial', label: 'Roof Material', type: 'material', default: 'preset:roof_tiles', group: 'Materials' },
      { key: 'woodMaterial', label: 'Door Material', type: 'material', default: 'preset:wood', group: 'Materials' },
    ],
    presets: [
      { name: 'Guard Outpost', values: { height: 4.5, radius: 1.2, sides: 8, roofPitch: 2.0, battlements: 8, hasRoof: true, hasDoor: true, stoneMaterial: 'preset:stone', roofMaterial: 'preset:roof_tiles', woodMaterial: 'preset:wood' } },
      { name: 'Wizard Spire', values: { height: 9.5, radius: 1.1, sides: 16, roofPitch: 4.2, battlements: 10, hasRoof: true, hasDoor: true, stoneMaterial: 'preset:marble', roofMaterial: 'preset:fabric', woodMaterial: 'preset:gold' } },
      { name: 'Brick Keep', values: { height: 5.0, radius: 2.1, sides: 8, roofPitch: 1.2, battlements: 12, hasRoof: false, hasDoor: true, stoneMaterial: 'preset:brick', roofMaterial: 'preset:roof_tiles', woodMaterial: 'preset:wood' } },
    ],
    code: `
const stoneMat = resolveMaterial(params.stoneMaterial, { name: 'Param_Stone_Masonry', pattern: 'stone', color: '#7d828a', roughness: 0.88, metallic: 0.02, uScale: 2, vScale: 2 });
const roofMat = resolveMaterial(params.roofMaterial, { name: 'Param_Roof_Tiles', pattern: 'tiles', color: '#964232', roughness: 0.74, metallic: 0.04, uScale: 3, vScale: 3 });
const woodMat = resolveMaterial(params.woodMaterial, { name: 'Param_Oak_Wood', pattern: 'wood', color: '#6b472c', roughness: 0.8, metallic: 0.02, uScale: 2, vScale: 2 });

const parts = [];
const h = params.height;
const r = params.radius;
const sides = Math.max(6, Math.round(params.sides));

const base = MeshBuilder.CreateCylinder('tower_plinth', { diameterTop: r * 2.1, diameterBottom: r * 2.35, height: 0.65, tessellation: sides }, scene);
base.position.y = 0.325;
base.material = stoneMat;
parts.push(base);

const body = MeshBuilder.CreateCylinder('tower_body', { diameterTop: r * 1.9, diameterBottom: r * 2.08, height: h, tessellation: sides }, scene);
body.position.y = 0.65 + h * 0.5;
body.material = stoneMat;
parts.push(body);

const crownY = 0.65 + h;
const crown = MeshBuilder.CreateCylinder('tower_crown', { diameterTop: r * 2.3, diameterBottom: r * 1.98, height: 0.55, tessellation: sides }, scene);
crown.position.y = crownY + 0.275;
crown.material = stoneMat;
parts.push(crown);

const merlonCount = Math.max(4, Math.round(params.battlements));
const merlonRingR = r * 1.05;
for (let i = 0; i < merlonCount; i++) {
  const a = (i / merlonCount) * Math.PI * 2;
  const merlon = createBeveledBox('merlon_' + i, { width: (2 * Math.PI * merlonRingR) / (merlonCount * 2.1), height: 0.5, depth: 0.32, bevel: 0.03 });
  merlon.position.set(Math.cos(a) * merlonRingR, crownY + 0.78, Math.sin(a) * merlonRingR);
  merlon.rotation.y = -a + Math.PI * 0.5;
  merlon.material = stoneMat;
  parts.push(merlon);
}

if (params.hasRoof) {
  const roof = MeshBuilder.CreateCylinder('tower_roof', { diameterTop: 0.05, diameterBottom: r * 2.45, height: params.roofPitch, tessellation: sides }, scene);
  roof.position.y = crownY + 0.55 + params.roofPitch * 0.5;
  roof.material = roofMat;
  parts.push(roof);
}

if (params.hasDoor) {
  const frame = createBeveledBox('door_frame', { width: Math.min(1.05, r * 0.78), height: 1.85, depth: 0.32, bevel: 0.04 });
  frame.position.set(0, 0.95, r * 0.95);
  frame.material = stoneMat;
  parts.push(frame);

  const door = createBeveledBox('door_leaf', { width: Math.min(0.82, r * 0.6), height: 1.65, depth: 0.16, bevel: 0.02 });
  door.position.set(0, 0.88, r * 1.06);
  door.material = woodMat;
  parts.push(door);
}

return 'Built parametric watchtower (' + parts.length + ' parts).';
`.trim(),
  },
  {
    id: 'starter_scifi_crate',
    name: 'Sci-Fi Supply Crate',
    description: 'Modular hard-surface sci-fi storage crate with textured armor plates, carbon ribs, and optional emissive status strip.',
    category: 'Props',
    parameters: [
      { key: 'width', label: 'Width', type: 'number', default: 1.4, min: 0.5, max: 3.5, step: 0.05, unit: 'm', group: 'Dimensions' },
      { key: 'height', label: 'Height', type: 'number', default: 0.95, min: 0.4, max: 2.5, step: 0.05, unit: 'm', group: 'Dimensions' },
      { key: 'depth', label: 'Depth', type: 'number', default: 0.9, min: 0.4, max: 2.5, step: 0.05, unit: 'm', group: 'Dimensions' },
      { key: 'ribCount', label: 'Reinforcement Ribs', type: 'integer', default: 3, min: 1, max: 6, step: 1, group: 'Details' },
      { key: 'emissiveStrip', label: 'Status Light Strip', type: 'boolean', default: true, group: 'Details' },
      { key: 'hullMaterial', label: 'Hull Material', type: 'material', default: 'preset:painted_metal', group: 'Materials' },
      { key: 'trimMaterial', label: 'Lid / Trim Material', type: 'material', default: 'preset:gold', group: 'Materials' },
      { key: 'frameMaterial', label: 'Ribs & Skids', type: 'material', default: 'preset:carbon', group: 'Materials' },
      { key: 'glowMaterial', label: 'Light Strip', type: 'material', default: 'preset:emissive_cyan', group: 'Materials' },
    ],
    presets: [
      { name: 'Rusted Salvage', values: { width: 1.1, height: 0.65, depth: 0.6, ribCount: 2, emissiveStrip: true, hullMaterial: 'preset:rust', trimMaterial: 'preset:metal', frameMaterial: 'preset:carbon', glowMaterial: 'preset:emissive_cyan' } },
      { name: 'Cargo Container', values: { width: 2.8, height: 1.6, depth: 1.4, ribCount: 5, emissiveStrip: true, hullMaterial: 'preset:painted_metal', trimMaterial: 'preset:gold', frameMaterial: 'preset:carbon', glowMaterial: 'preset:emissive_cyan' } },
    ],
    code: `
const hullMat = resolveMaterial(params.hullMaterial, { name: 'Param_Painted_Armor', pattern: 'painted_metal', color: '#485665', roughness: 0.44, metallic: 0.68 });
const trimMat = resolveMaterial(params.trimMaterial, { name: 'Param_Aged_Gold', pattern: 'metal', color: '#c9a145', roughness: 0.3, metallic: 0.88 });
const darkMat = resolveMaterial(params.frameMaterial, { name: 'Param_Carbon_Fiber', pattern: 'carbon', color: '#252a30', roughness: 0.36, metallic: 0.4 });
const glowMat = resolveMaterial(params.glowMaterial, { name: 'Param_Emissive_Cyan', color: '#22d3ee', emissiveColor: '#22d3ee', emissiveIntensity: 1.6, roughness: 0.2, metallic: 0.1 });

const w = params.width;
const h = params.height;
const d = params.depth;

const core = createBeveledBox('crate_core', { width: w * 0.94, height: h * 0.86, depth: d * 0.92, bevel: Math.min(w, h, d) * 0.05 });
core.position.y = h * 0.48;
core.material = hullMat;

const lid = createBeveledBox('crate_lid', { width: w, height: h * 0.16, depth: d, bevel: Math.min(w, h, d) * 0.04 });
lid.position.y = h * 0.92;
lid.material = trimMat;

const skidLeft = createBeveledBox('skid_l', { width: w * 0.96, height: h * 0.08, depth: d * 0.16, bevel: 0.015 });
skidLeft.position.set(0, h * 0.04, -d * 0.34);
skidLeft.material = darkMat;

const skidRight = createBeveledBox('skid_r', { width: w * 0.96, height: h * 0.08, depth: d * 0.16, bevel: 0.015 });
skidRight.position.set(0, h * 0.04, d * 0.34);
skidRight.material = darkMat;

const ribs = Math.max(1, Math.round(params.ribCount));
for (let i = 0; i < ribs; i++) {
  const t = ribs === 1 ? 0 : (i / (ribs - 1)) - 0.5;
  const x = t * (w * 0.72);
  const rib = createBeveledBox('crate_rib_' + i, { width: Math.max(0.05, w * 0.06), height: h * 0.88, depth: d * 0.98, bevel: 0.015 });
  rib.position.set(x, h * 0.48, 0);
  rib.material = darkMat;
}

if (params.emissiveStrip) {
  const strip = MeshBuilder.CreateBox('status_strip', { width: w * 0.32, height: Math.max(0.03, h * 0.05), depth: 0.03 }, scene);
  strip.position.set(0, h * 0.72, d * 0.475);
  strip.material = glowMat;
}

return 'Built parametric sci-fi crate (' + w.toFixed(2) + 'x' + h.toFixed(2) + 'x' + d.toFixed(2) + 'm).';
`.trim(),
  },
  {
    id: 'starter_pine_tree',
    name: 'Stylized Pine Tree',
    description: 'Evergreen tree with textured bark & foliage PBR materials, adjustable tiers, trunk lean, and deterministic seed.',
    category: 'Nature',
    parameters: [
      { key: 'height', label: 'Total Height', type: 'number', default: 4.8, min: 2.0, max: 10.0, step: 0.2, unit: 'm', group: 'Shape' },
      { key: 'crownRadius', label: 'Crown Radius', type: 'number', default: 1.5, min: 0.6, max: 3.2, step: 0.05, unit: 'm', group: 'Shape' },
      { key: 'tiers', label: 'Foliage Tiers', type: 'integer', default: 4, min: 2, max: 8, step: 1, group: 'Shape' },
      { key: 'segments', label: 'Radial Segments', type: 'integer', default: 7, min: 5, max: 16, step: 1, group: 'Topology' },
      { key: 'lean', label: 'Trunk Lean', type: 'number', default: 0.06, min: -0.25, max: 0.25, step: 0.01, group: 'Shape' },
      { key: 'seed', label: 'Variation Seed', type: 'integer', default: 42, min: 1, max: 999, step: 1, group: 'Variation' },
      { key: 'barkMaterial', label: 'Bark Material', type: 'material', default: 'preset:bark', group: 'Materials' },
      { key: 'foliageMaterial', label: 'Foliage Material', type: 'material', default: 'preset:foliage', group: 'Materials' },
    ],
    code: `
const barkMat = resolveMaterial(params.barkMaterial, { name: 'Param_Tree_Bark', pattern: 'bark', color: '#5a3f2f', roughness: 0.92, metallic: 0.0 });
const leafMat = resolveMaterial(params.foliageMaterial, { name: 'Param_Pine_Foliage', pattern: 'foliage', color: '#2d6a4f', roughness: 0.84, metallic: 0.0 });

const h = params.height;
const trunkH = h * 0.38;
const segs = Math.max(5, Math.round(params.segments));

const trunk = MeshBuilder.CreateCylinder('pine_trunk', {
  diameterTop: params.crownRadius * 0.14,
  diameterBottom: params.crownRadius * 0.28,
  height: trunkH,
  tessellation: Math.max(5, Math.min(10, segs)),
}, scene);
trunk.position.set(params.lean * trunkH * 0.5, trunkH * 0.5, 0);
trunk.rotation.z = -params.lean;
trunk.material = barkMat;

const tiers = Math.max(2, Math.round(params.tiers));
const foliageStart = trunkH * 0.72;
const foliageSpan = h - foliageStart;

for (let i = 0; i < tiers; i++) {
  const t = i / Math.max(1, tiers - 1);
  const tierH = (foliageSpan / tiers) * 1.55;
  const tierR = params.crownRadius * (1 - t * 0.68) * randRange(0.92, 1.08);
  const tierY = foliageStart + t * (foliageSpan * 0.78) + tierH * 0.35;
  const cone = MeshBuilder.CreateCylinder('pine_tier_' + i, {
    diameterTop: i === tiers - 1 ? 0.02 : tierR * 0.22,
    diameterBottom: tierR * 2,
    height: tierH,
    tessellation: segs,
  }, scene);
  cone.position.set(params.lean * tierY, tierY, randRange(-0.04, 0.04));
  cone.rotation.y = rand() * Math.PI * 2;
  cone.rotation.z = -params.lean * 0.7 + randRange(-0.04, 0.04);
  cone.material = leafMat;
}

return 'Built parametric pine tree (' + tiers + ' tiers).';
`.trim(),
  },
  {
    id: 'starter_fantasy_sword',
    name: 'Customizable Sword',
    description: 'Game-ready hero sword with textured brushed steel, gilded crossguard, leather grip, and selectable pommel.',
    category: 'Weapons',
    parameters: [
      { key: 'bladeLength', label: 'Blade Length', type: 'number', default: 1.05, min: 0.45, max: 1.8, step: 0.05, unit: 'm', group: 'Dimensions' },
      { key: 'bladeWidth', label: 'Blade Width', type: 'number', default: 0.11, min: 0.05, max: 0.25, step: 0.01, unit: 'm', group: 'Dimensions' },
      { key: 'guardWidth', label: 'Crossguard Width', type: 'number', default: 0.34, min: 0.16, max: 0.65, step: 0.02, unit: 'm', group: 'Dimensions' },
      { key: 'hiltLength', label: 'Grip Length', type: 'number', default: 0.24, min: 0.15, max: 0.45, step: 0.01, unit: 'm', group: 'Dimensions' },
      { key: 'pommelStyle', label: 'Pommel Style', type: 'select', default: 'sphere', options: ['sphere', 'diamond', 'disc'], group: 'Style' },
      { key: 'bladeMaterial', label: 'Blade Material', type: 'material', default: 'preset:metal', group: 'Materials' },
      { key: 'guardMaterial', label: 'Guard & Pommel', type: 'material', default: 'preset:gold', group: 'Materials' },
      { key: 'gripMaterial', label: 'Grip Material', type: 'material', default: 'preset:leather', group: 'Materials' },
    ],
    code: `
const steelMat = resolveMaterial(params.bladeMaterial, { name: 'Param_Brushed_Steel', pattern: 'metal', color: '#b8c2ce', roughness: 0.28, metallic: 0.9 });
const guardMat = resolveMaterial(params.guardMaterial, { name: 'Param_Aged_Gold', pattern: 'metal', color: '#c9a145', roughness: 0.3, metallic: 0.88 });
const gripMat = resolveMaterial(params.gripMaterial, { name: 'Param_Worn_Leather', pattern: 'leather', color: '#523221', roughness: 0.78, metallic: 0.05 });

const gripY = 0.08 + params.hiltLength * 0.5;
const grip = MeshBuilder.CreateCylinder('sword_grip', { diameterTop: 0.044, diameterBottom: 0.05, height: params.hiltLength, tessellation: 12 }, scene);
grip.position.y = gripY;
grip.material = gripMat;

let pommel;
if (params.pommelStyle === 'diamond') {
  pommel = MeshBuilder.CreatePolyhedron('sword_pommel', { type: 1, size: 0.052 }, scene);
} else if (params.pommelStyle === 'disc') {
  pommel = MeshBuilder.CreateCylinder('sword_pommel', { diameter: 0.095, height: 0.036, tessellation: 16 }, scene);
  pommel.rotation.x = Math.PI * 0.5;
} else {
  pommel = MeshBuilder.CreateSphere('sword_pommel', { diameter: 0.085, segments: 12 }, scene);
}
pommel.position.y = 0.055;
pommel.material = guardMat;

const guardY = 0.08 + params.hiltLength + 0.025;
const guard = createBeveledBox('sword_guard', { width: params.guardWidth, height: 0.045, depth: 0.068, bevel: 0.012 });
guard.position.y = guardY;
guard.material = guardMat;

const bladeStart = guardY + 0.022;
const bodyLen = params.bladeLength * 0.82;
const tipLen = params.bladeLength * 0.18;

const bladeBody = createBeveledBox('sword_blade_body', { width: params.bladeWidth, height: bodyLen, depth: 0.022, bevel: 0.006 });
bladeBody.position.y = bladeStart + bodyLen * 0.5;
bladeBody.material = steelMat;

const bladeTip = MeshBuilder.CreateCylinder('sword_blade_tip', { diameterTop: 0.004, diameterBottom: params.bladeWidth, height: tipLen, tessellation: 4 }, scene);
bladeTip.position.y = bladeStart + bodyLen + tipLen * 0.5;
bladeTip.scaling.z = 0.25;
bladeTip.rotation.y = Math.PI * 0.25;
bladeTip.material = steelMat;

return 'Built parametric sword (' + params.bladeLength.toFixed(2) + 'm blade).';
`.trim(),
  },
];
