import type { SurfacePatch } from "./TaffyGeometry";

// One-shot ripple in a real surface around a string's anchor: a disc textured with the frozen
// camera image of that same surface, so the wall or table itself appears to move as a single
// soft wave runs outward and fades. Only the moving crest is visible.

const RINGS = 16;
const SEGMENTS = 48;
const FLOATS_PER_VERTEX = 10;
const OUTER_RADIUS_CM = 11;
const SPEED_CM_PER_SEC = 16;
const WAVELENGTH_CM = 3;
const FRONT_WIDTH_CM = 1.4;
const LIFE_SEC = 0.9;
const MAX_HEIGHT_CM = 0.4;
// The copy is added on top of the real surface, so it must stay faint to read as motion, not glow.
const INTENSITY = 0.4;

export class TaffyRipple {
  private readonly object: SceneObject;
  private readonly builder: MeshBuilder;
  private readonly pass: Pass;
  private readonly vertex = new Array<number>(FLOATS_PER_VERTEX).fill(0);
  private readonly e1: vec3;
  private readonly e2: vec3;
  private age = Infinity;
  private strength = 0;

  constructor(
    parent: SceneObject,
    material: Material,
    texture: Texture,
    private readonly centre: vec3,
    private readonly normal: vec3,
    private readonly patch: SurfacePatch,
    private readonly innerRadius: number
  ) {
    this.object = global.scene.createSceneObject("Taffy Ripple");
    this.object.setParent(parent);
    this.e1 = patch.e1;
    this.e2 = patch.e2;

    this.builder = new MeshBuilder([
      { name: "position", components: 3 },
      { name: "normal", components: 3, normalized: true },
      { name: "texture0", components: 2 },
      { name: "texture1", components: 2 }
    ]);
    this.builder.topology = MeshTopology.Triangles;
    this.builder.indexType = MeshIndexType.UInt16;
    const columns = SEGMENTS + 1;
    this.builder.appendVerticesInterleaved(new Array<number>(RINGS * columns * FLOATS_PER_VERTEX).fill(0));
    const indices: number[] = [];
    for (let r = 0; r < RINGS - 1; r++) {
      for (let s = 0; s < SEGMENTS; s++) {
        const a = r * columns + s;
        const b = a + columns;
        indices.push(a, b, a + 1, a + 1, b, b + 1);
      }
    }
    this.builder.appendIndices(indices);
    this.builder.updateMesh();

    const visual = this.object.createComponent("Component.RenderMeshVisual");
    visual.mesh = this.builder.getMesh();
    const clone = material.clone();
    visual.mainMaterial = clone;
    this.pass = clone.mainPass;
    this.pass.baseTex = texture;
    this.object.enabled = false;
  }

  destroy(): void {
    this.object.destroy();
  }

  // Restarts the wave; a stronger pluck makes a taller crest.
  trigger(strength: number): void {
    this.age = 0;
    this.strength = Math.max(0.2, Math.min(1, strength));
    this.object.enabled = true;
  }

  update(dt: number, color: vec3): void {
    if (this.age >= LIFE_SEC) return;
    this.age += dt;
    if (this.age >= LIFE_SEC) {
      this.object.enabled = false;
      return;
    }
    const front = this.innerRadius + SPEED_CM_PER_SEC * this.age;
    const fade = 1 - Math.pow(this.age / LIFE_SEC, 2);
    const height = MAX_HEIGHT_CM * this.strength * fade;
    const k = (Math.PI * 2) / WAVELENGTH_CM;
    const columns = SEGMENTS + 1;
    const v = this.vertex;

    for (let r = 0; r < RINGS; r++) {
      const radius = this.innerRadius * 0.8 + (OUTER_RADIUS_CM - this.innerRadius * 0.8) * (r / (RINGS - 1));
      const distance = radius - front;
      const envelope = Math.exp(-(distance * distance) / (FRONT_WIDTH_CM * FRONT_WIDTH_CM));
      const lift = height * envelope * Math.cos(k * distance);
      const slope = -height * envelope * k * Math.sin(k * distance);
      // Visible only where the surface is tilting, and never at the very rim of the disc.
      const rim = 1 - Math.pow(r / (RINGS - 1), 4);
      const visible = Math.min(1, Math.abs(Math.sin(k * distance)) * envelope) * rim * fade;

      for (let s = 0; s <= SEGMENTS; s++) {
        const angle = (s / SEGMENTS) * Math.PI * 2;
        const radial = this.e1.uniformScale(Math.cos(angle)).add(this.e2.uniformScale(Math.sin(angle)));
        const position = this.centre.add(radial.uniformScale(radius)).add(this.normal.uniformScale(0.1 + lift));
        const n = this.normal.sub(radial.uniformScale(slope)).normalize();
        const x = Math.cos(angle) * radius;
        const y = Math.sin(angle) * radius;
        v[0] = position.x; v[1] = position.y; v[2] = position.z;
        v[3] = n.x; v[4] = n.y; v[5] = n.z;
        // The shader shows the surface pattern (uv0.y >= 0.4) and fades it out as uv0.y goes 0.82 -> 1.
        v[6] = 0; v[7] = 1 - 0.18 * visible;
        v[8] = this.patch.centre.x + this.patch.a1.x * x + this.patch.a2.x * y;
        v[9] = this.patch.centre.y + this.patch.a1.y * x + this.patch.a2.y * y;
        this.builder.setVertexInterleaved(r * columns + s, v);
      }
    }
    this.builder.updateMesh();
    this.pass.baseColor = new vec4(color.x, color.y, color.z, INTENSITY);
  }
}
