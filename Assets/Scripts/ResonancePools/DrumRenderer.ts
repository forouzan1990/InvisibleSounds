import { DRUM_NOTES, MAX_DRUMS } from "./DrumManager";
import type { Drum } from "./DrumManager";
import type { SurfacePoint } from "./CircleRecognition";

const SIDES = 64;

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

type DrumVisual = { root: SceneObject; debug: SceneObject };
type TrailVisual = { object: SceneObject; visual: RenderMeshVisual; builder: MeshBuilder; width: number };

export class DrumRenderer {
  private readonly slots: DrumVisual[] = [];
  private readonly trails: TrailVisual[] = [];
  private readonly trailVertices: number[] = [];
  private readonly trailIndices: number[] = [];
  private readonly surfaceGuides: SceneObject[];
  private debugZones = true;

  constructor(private readonly surface: SceneObject, private readonly layer: LayerSet, private readonly material: Material) {
    const plane: number[] = [];
    for (const [x, z] of [[-1, -1], [-1, 1], [1, 1], [1, -1]]) vertex(plane, x, z);
    const ground = this.visual(surface, "Flat surface", new vec4(0.026, 0.067, 0.093, 1), 0);
    ground.mesh = finishMesh(plane, [0, 1, 2, 0, 2, 3]);
    ground.getTransform().setLocalScale(new vec3(130, 1, 130));

    const grid = this.visual(surface, "D1 debug grid", new vec4(0.19, 0.57, 0.65, 0.76), 0.05);
    grid.mesh = gridMesh();
    const marker = this.visual(surface, "D1 surface origin", new vec4(1, 0.71, 0.26, 1), 0.08);
    marker.mesh = ringMesh([1.3, 0.3], 0.15);
    this.surfaceGuides = [grid.getSceneObject(), marker.getSceneObject()];

    const disc = discMesh();
    const halo = ringMesh([1.025], 0.093);
    const rim = ringMesh([1], 0.028);
    const debugRadii = DRUM_NOTES.slice(1).map((_note, i) => (i + 1) / DRUM_NOTES.length);
    const debug = ringMesh(debugRadii, 0.014);
    for (let i = 0; i < MAX_DRUMS; i++) {
      const root = global.scene.createSceneObject(`Membrane slot ${i + 1}`);
      root.setParent(surface);
      this.visual(root, "Membrane", new vec4(0.035, 0.235, 0.30, 1), 0.02).mesh = disc;
      this.visual(root, "Rim halo", new vec4(0.02, 0.37, 0.43, 0.64), 0.05).mesh = halo;
      this.visual(root, "Rim", new vec4(0.31, 0.96, 0.90, 1), 0.08).mesh = rim;
      const zones = this.visual(root, "Radial zone guides", new vec4(0.25, 0.83, 0.82, 0.78), 0.09);
      zones.mesh = debug;
      this.slots.push({ root, debug: zones.getSceneObject() });
      root.enabled = false;
    }
    this.trails.push(this.makeTrail("Trail halo", new vec4(0.02, 0.64, 0.73, 0.36), 0.54, 0.34));
    this.trails.push(this.makeTrail("Trail core", new vec4(0.57, 1, 0.93, 1), 0.18, 0.39));
  }
  public showDrum(slot: number, drum: Drum): void {
    const view = this.slots[slot];
    view.root.getTransform().setLocalPosition(new vec3(drum.center.x, 0.12, drum.center.z));
    view.root.getTransform().setLocalScale(new vec3(drum.radius, 1, drum.radius));
    view.debug.enabled = this.debugZones;
    view.root.enabled = true;
  }
  public toggleZoneGuides(): void {
    this.debugZones = !this.debugZones;
    for (const slot of this.slots) slot.debug.enabled = this.debugZones;
    for (const guide of this.surfaceGuides) guide.enabled = this.debugZones;
  }
  public clear(): void {
    for (const slot of this.slots) slot.root.enabled = false;
    this.showTrail([]);
  }
  public showTrail(points: readonly SurfacePoint[]): void {
    for (const trail of this.trails) {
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
    return { visual, object, builder: meshBuilder(), width };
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
