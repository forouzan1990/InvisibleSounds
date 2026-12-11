import { MAX_DRUMS } from "./DrumManager";
import type { Drum } from "./DrumManager";
import type { SurfacePoint } from "./CircleRecognition";
import type { SurfacePlane } from "./SurfacePlane";
import { DrumMembrane } from "./DrumMembrane";
import type { MembraneLook } from "./DrumMembrane";

const SIDES = 64;
const IMPACT_UNIFORMS = ["impact0", "impact1", "impact2", "impact3", "impact4", "impact5"];

function meshBuilder(): MeshBuilder {
  const builder = new MeshBuilder([
    { name: "position", components: 3 },
    { name: "normal", components: 3, normalized: true },
    { name: "texture0", components: 2 }
  ]);
  builder.topology = MeshTopology.Triangles;
  builder.indexType = MeshIndexType.UInt16;
  return builder;
}

function vertex(vertices: number[], x: number, z: number): void {
  vertices.push(x, 0, z, 0, 1, 0, x * 0.5 + 0.5, z * 0.5 + 0.5);
}
function rectangle(vertices: number[], indices: number[], left: number, right: number, near: number, far: number): void {
  const first = vertices.length / 8;
  vertex(vertices, left, near);
  vertex(vertices, left, far);
  vertex(vertices, right, far);
  vertex(vertices, right, near);
  indices.push(first, first + 1, first + 2, first, first + 2, first + 3);
}

function finishMesh(vertices: number[], indices: number[]): RenderMesh {
  const builder = meshBuilder();
  builder.appendVerticesInterleaved(vertices);
  builder.appendIndices(indices);
  builder.updateMesh();
  return builder.getMesh();
}

function discMesh(): RenderMesh {
  const vertices: number[] = [];
  const indices: number[] = [];
  vertex(vertices, 0, 0);
  for (let i = 0; i < SIDES; i++) {
    const theta = 2 * Math.PI * i / SIDES;
    vertex(vertices, Math.cos(theta), Math.sin(theta));
    indices.push(0, 1 + (i + 1) % SIDES, 1 + i);
  }
  return finishMesh(vertices, indices);
}

function ringMesh(radii: readonly number[], thickness: number): RenderMesh {
  const vertices: number[] = [];
  const indices: number[] = [];
  for (const radius of radii) {
    const offset = vertices.length / 8;
    for (let i = 0; i < SIDES; i++) {
      const theta = 2 * Math.PI * i / SIDES;
      const x = Math.cos(theta);
      const z = Math.sin(theta);
      vertex(vertices, x * (radius - thickness), z * (radius - thickness));
      vertex(vertices, x * radius, z * radius);
      const a = offset + 2 * i;
      const b = offset + 2 * ((i + 1) % SIDES);
      indices.push(a, b + 1, a + 1, a, b, b + 1);
    }
  }
  return finishMesh(vertices, indices);
}
function gridMesh(): RenderMesh {
  const vertices: number[] = [];
  const indices: number[] = [];
  const extent = 45;
  for (let coordinate = -extent; coordinate <= extent; coordinate += 5) {
    const halfWidth = coordinate === 0 ? 0.09 : 0.045;
    rectangle(vertices, indices, coordinate - halfWidth, coordinate + halfWidth, -extent, extent);
    rectangle(vertices, indices, -extent, extent, coordinate - halfWidth, coordinate + halfWidth);
  }
  return finishMesh(vertices, indices);
}

function ringMeshCm(radius: number, width: number): RenderMesh {
  const vertices: number[] = [];
  const indices: number[] = [];
  for (let i = 0; i < SIDES; i++) {
    const theta = 2 * Math.PI * i / SIDES;
    const x = Math.cos(theta);
    const z = Math.sin(theta);
    vertex(vertices, x * (radius - width / 2), z * (radius - width / 2));
    vertex(vertices, x * (radius + width / 2), z * (radius + width / 2));
    const a = 2 * i;
    const b = 2 * ((i + 1) % SIDES);
    indices.push(a, b + 1, a + 1, a, b, b + 1);
  }
  return finishMesh(vertices, indices);
}

export type SkinLook = MembraneLook & { light: vec3 };

// The rim reads as light from the surface itself: a faint halo, a thin core, and zone rings on hover.
type SkinVisual = {
  root: SceneObject;
  membrane: DrumMembrane;
  halo: PassPropertyOverrides;
  core: PassPropertyOverrides;
  zones: PassPropertyOverrides[];
  light: vec3;
  hover: number;
  hoverTarget: number;
  flash: number;
  golden: number;
};

type DrumVisual = {
  object: SceneObject;
  pass: PassPropertyOverrides;
  drum: Drum | null;
  nextImpact: number;
  skin: SkinVisual | null;
};

const RIM_HALO_ALPHA = 0.1;
const RIM_CORE_ALPHA = 0.32;
const ZONE_ALPHA = 0.28;
const HOVER_RATE = 8;
const FLASH_DECAY_SEC = 0.35;
const GOLDEN_DECAY_SEC = 0.9;
type TrailVisual = { object: SceneObject; visual: RenderMeshVisual; builder: MeshBuilder; width: number; height: number };

export class DrumRenderer {
  private readonly slots: DrumVisual[] = [];
  private readonly trails: TrailVisual[] = [];
  private readonly trailVertices: number[] = [];
  private readonly trailIndices: number[] = [];
  private readonly surfaceGuides: SceneObject[];
  private readonly impact = vec4.zero();
  private readonly inactiveImpact = vec4.zero();
  private showGuides = true;
  private trailPlane: SurfacePlane | null = null;
  private lastTime = -1;

  // With `skinMaterial` the drums are the real surface; without it they keep the liquid look.
  constructor(
    private readonly surface: SceneObject,
    private readonly layer: LayerSet,
    private readonly material: Material,
    private readonly liquidMaterial: Material,
    desktop: boolean,
    private readonly skinMaterial: Material | null = null
  ) {
    this.surfaceGuides = desktop ? this.makeSurfaceGuides() : [];
    const disc = discMesh();
    for (let i = 0; i < MAX_DRUMS; i++) {
      const object = global.scene.createSceneObject(`Liquid membrane ${i + 1}`);
      object.setParent(surface);
      object.layer = layer;
      const visual = object.createComponent("Component.RenderMeshVisual");
      visual.mesh = disc;
      visual.mainMaterial = liquidMaterial;
      const slot = { object, pass: visual.mainPassOverrides, drum: null, nextImpact: 0, skin: null };
      this.slots.push(slot);
      this.clearImpacts(slot);
      object.enabled = false;
    }
    if (skinMaterial) {
      this.trails.push(this.makeTrail("Trail halo", new vec4(0.9, 0.93, 1, 0.16), 0.5, 0.34));
      this.trails.push(this.makeTrail("Trail core", new vec4(1, 1, 1, 0.75), 0.14, 0.39));
    } else {
      this.trails.push(this.makeTrail("Trail halo", new vec4(0.02, 0.64, 0.73, 0.36), 0.54, 0.34));
      this.trails.push(this.makeTrail("Trail core", new vec4(0.57, 1, 0.93, 1), 0.18, 0.39));
    }
  }
  private makeSurfaceGuides(): SceneObject[] {
    const surface = this.surface;
    const plane: number[] = [];
    for (const [x, z] of [[-1, -1], [-1, 1], [1, 1], [1, -1]]) vertex(plane, x, z);
    const ground = this.visual(surface, "Flat surface", new vec4(0.026, 0.067, 0.093, 1), 0);
    ground.mesh = finishMesh(plane, [0, 1, 2, 0, 2, 3]);
    ground.getTransform().setLocalScale(new vec3(130, 1, 130));

    const grid = this.visual(surface, "D1 debug grid", new vec4(0.19, 0.57, 0.65, 0.76), 0.05);
    grid.mesh = gridMesh();
    const marker = this.visual(surface, "D1 surface origin", new vec4(1, 0.71, 0.26, 1), 0.08);
    marker.mesh = ringMesh([1.3, 0.3], 0.15);
    return [grid.getSceneObject(), marker.getSceneObject()];
  }
  public showDrum(slot: number, drum: Drum, look: SkinLook | null = null): void {
    const view = this.slots[slot];
    view.drum = drum;
    if (this.skinMaterial && drum.plane && look) {
      view.skin = this.makeSkin(drum, drum.plane, look);
      return;
    }
    const transform = view.object.getTransform();
    if (drum.plane) {
      transform.setWorldPosition(drum.plane.world({ ...drum.center, y: 0.14 }));
      transform.setWorldRotation(drum.plane.rotation);
      transform.setWorldScale(new vec3(drum.radius, 1, drum.radius));
    } else {
      transform.setLocalPosition(new vec3(drum.center.x, 0.14, drum.center.z));
      transform.setLocalScale(new vec3(drum.radius, 1, drum.radius));
    }
    view.object.enabled = true;
  }
  private makeSkin(drum: Drum, plane: SurfacePlane, look: SkinLook): SkinVisual {
    const root = global.scene.createSceneObject(`Drum ${drum.slot + 1}`);
    root.setParent(this.surface);
    root.layer = this.layer;
    const transform = root.getTransform();
    transform.setWorldPosition(plane.world({ ...drum.center, y: 0.12 }));
    transform.setWorldRotation(plane.rotation);
    transform.setWorldScale(vec3.one());
    const ring = (name: string, radius: number, width: number): PassPropertyOverrides => {
      const object = global.scene.createSceneObject(name);
      object.setParent(root);
      object.layer = this.layer;
      const visual = object.createComponent("Component.RenderMeshVisual");
      visual.mesh = ringMeshCm(radius, width);
      visual.mainMaterial = this.material;
      return visual.mainPassOverrides;
    };
    const zones: PassPropertyOverrides[] = [];
    for (let i = 1; i < 5; i++) zones.push(ring(`Zone ${i}`, drum.radius * i / 5, 0.08));
    return {
      root,
      membrane: new DrumMembrane(this.surface, this.layer, this.skinMaterial!, plane, drum.center, drum.radius, look),
      halo: ring("Rim halo", drum.radius, Math.min(1.4, drum.radius * 0.12)),
      core: ring("Rim core", drum.radius, 0.12),
      zones,
      light: look.light,
      hover: 0,
      hoverTarget: 0,
      flash: 0,
      golden: 0
    };
  }
  // 0..1: how close a hand is to the drum, which fades its zone rings in.
  public setHover(slot: number, amount: number): void {
    const skin = this.slots[slot]?.skin;
    if (skin) skin.hoverTarget = Math.max(0, Math.min(1, amount));
  }
  public update(time: number): void {
    const dt = this.lastTime < 0 ? 0 : Math.min(0.1, Math.max(0, time - this.lastTime));
    this.lastTime = time;
    if (this.slots.some(slot => slot.drum && !slot.skin)) this.liquidMaterial.mainPass.effectTime = time;
    for (const slot of this.slots) {
      const skin = slot.skin;
      if (!skin) continue;
      skin.membrane.update(dt);
      skin.hover += (skin.hoverTarget - skin.hover) * Math.min(1, dt * HOVER_RATE);
      skin.flash *= Math.exp(-dt / FLASH_DECAY_SEC);
      skin.golden *= Math.exp(-dt / GOLDEN_DECAY_SEC);
      const glow = Math.min(1, skin.flash + skin.golden);
      // Chords warm the rim towards the surface's own light at full strength rather than a fixed gold.
      const light = vec3.lerp(skin.light, vec3.one(), 0.25 * skin.golden);
      const core = RIM_CORE_ALPHA * (0.75 + 0.25 * skin.hover) + 0.6 * glow;
      skin.core.baseColor = new vec4(light.x, light.y, light.z, Math.min(1, core));
      skin.halo.baseColor = new vec4(light.x, light.y, light.z, RIM_HALO_ALPHA + 0.3 * glow);
      const zone = ZONE_ALPHA * skin.hover + 0.2 * skin.golden;
      for (const pass of skin.zones) pass.baseColor = new vec4(light.x, light.y, light.z, zone);
    }
  }
  public strike(drum: Drum, local: SurfacePoint, time: number, golden = false, strong = false): void {
    const slot = this.slots[drum.slot];
    if (slot.skin) {
      const centre = drum.center;
      slot.skin.membrane.strike({ x: centre.x + local.x, y: 0, z: centre.z + local.z }, golden ? 1.2 : strong ? 1 : 0.65);
      if (golden) slot.skin.golden = 1;
      else slot.skin.flash = Math.max(slot.skin.flash, strong ? 1 : 0.6);
      return;
    }
    // The shared disc's UV maps its radius to one in the shader.
    this.impact.x = local.x / drum.radius;
    this.impact.y = local.z / drum.radius;
    this.impact.z = time;
    this.impact.w = golden ? 2 : 1;
    slot.pass[IMPACT_UNIFORMS[slot.nextImpact]] = this.impact;
    slot.nextImpact = (slot.nextImpact + 1) % IMPACT_UNIFORMS.length;
  }
  public toggleSurfaceGuides(): void {
    this.showGuides = !this.showGuides;
    for (const guide of this.surfaceGuides) guide.enabled = this.showGuides;
  }
  public clear(): void {
    for (const slot of this.slots) {
      slot.object.enabled = false;
      slot.drum = null;
      if (slot.skin) {
        slot.skin.membrane.destroy();
        slot.skin.root.destroy();
        slot.skin = null;
      }
      this.clearImpacts(slot);
    }
    this.showTrail([]);
  }
  private clearImpacts(slot: DrumVisual): void {
    slot.nextImpact = 0;
    for (const uniform of IMPACT_UNIFORMS) slot.pass[uniform] = this.inactiveImpact;
  }
  public showTrail(points: readonly SurfacePoint[], plane: SurfacePlane | null = null): void {
    const planeChanged = this.trailPlane !== plane;
    this.trailPlane = plane;
    for (const trail of this.trails) {
      if (plane && planeChanged) {
        const transform = trail.object.getTransform();
        transform.setWorldPosition(plane.world({ x: 0, y: trail.height, z: 0 }));
        transform.setWorldRotation(plane.rotation);
      }
      trail.object.enabled = points.length > 1;
      if (!trail.object.enabled) continue;

      const vertices = this.trailVertices;
      const indices = this.trailIndices;
      vertices.length = 0;
      indices.length = 0;
      for (let i = 0; i < points.length; i++) {
        const point = points[i];
        const previous = points[Math.max(0, i - 1)];
        const next = points[Math.min(points.length - 1, i + 1)];
        const dx = next.x - previous.x;
        const dz = next.z - previous.z;
        const scale = trail.width / Math.max(0.001, Math.hypot(dx, dz));
        vertex(vertices, point.x - dz * scale, point.z + dx * scale);
        vertex(vertices, point.x + dz * scale, point.z - dx * scale);
        if (i > 0) {
          const a = 2 * (i - 1);
          indices.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
        }
      }
      const builder = trail.builder;
      if (builder.getIndicesCount() > 0) builder.eraseIndices(0, builder.getIndicesCount());
      if (builder.getVerticesCount() > 0) builder.eraseVertices(0, builder.getVerticesCount());
      builder.appendVerticesInterleaved(vertices);
      builder.appendIndices(indices);
      builder.updateMesh();
      if (!trail.visual.mesh) trail.visual.mesh = builder.getMesh();
    }
  }
  private makeTrail(name: string, color: vec4, width: number, height: number): TrailVisual {
    const visual = this.visual(this.surface, name, color, height);
    const object = visual.getSceneObject();
    object.enabled = false;
    return { visual, object, builder: meshBuilder(), width, height };
  }
  private visual(parent: SceneObject, name: string, color: vec4, height: number): RenderMeshVisual {
    const object = global.scene.createSceneObject(name);
    object.setParent(parent);
    object.layer = this.layer;
    object.getTransform().setLocalPosition(new vec3(0, height, 0));
    const visual = object.createComponent("Component.RenderMeshVisual");
    visual.mainMaterial = this.material;
    visual.mainPassOverrides.baseColor = color;
    return visual;
  }
}
