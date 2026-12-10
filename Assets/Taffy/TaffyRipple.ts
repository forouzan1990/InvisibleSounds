import type { SurfacePatch } from "./TaffyGeometry";

// One-shot deformation of the real surface around a string's anchor. The disc prefers the live
// camera each frame at the rest position on the surface, then lifts that patch along the normal —
// so the wall or table itself appears to move. Falls back to the frozen pinch frame when the live
// projection is off-screen (common in Preview).

export type SurfaceView = {
  texture: Texture | null;
  // Shader UV of a world point in the live camera (origin bottom-left, matching the texture).
  uvAt(world: vec3): vec2 | null;
};

const RINGS = 18;
const SEGMENTS = 48;
const FLOATS_PER_VERTEX = 10;
const OUTER_RADIUS_CM = 10;
const SPEED_CM_PER_SEC = 14;
const WAVELENGTH_CM = 3.2;
const FRONT_WIDTH_CM = 1.8;
const LIFE_SEC = 0.85;
const MAX_HEIGHT_CM = 1.1;
const OPACITY = 1;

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
    private readonly view: SurfaceView,
    private readonly centre: vec3,
    private readonly normal: vec3,
    private readonly innerRadius: number,
    private readonly patch: SurfacePatch | null = null,
    private readonly frozen: Texture | null = null
  ) {
    this.object = global.scene.createSceneObject("Taffy Ripple");
    this.object.setParent(parent);

    if (patch) {
      this.e1 = patch.e1;
      this.e2 = patch.e2;
    } else {
      const n = normal.normalize();
      const reference = Math.abs(n.y) < 0.9 ? vec3.up() : vec3.right();
      this.e1 = n.cross(reference).normalize();
      this.e2 = n.cross(this.e1);
    }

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
    // Cover the live surface with a displaced copy of itself, instead of adding a glow on top.
    this.pass.blendMode = BlendMode.Normal;
    this.pass.depthTest = true;
    this.pass.depthWrite = false;
    const texture = view.texture ?? frozen;
    if (texture) this.pass.baseTex = texture;
    this.object.enabled = false;
  }

  destroy(): void {
    this.object.destroy();
  }

  // Restarts the wave; a stronger pluck makes a taller crest.
  trigger(strength: number): void {
    this.age = 0;
    this.strength = Math.max(0.25, Math.min(1, strength));
    this.object.enabled = true;
  }

  update(dt: number): void {
    if (this.age >= LIFE_SEC) return;
    this.age += dt;
    if (this.age >= LIFE_SEC) {
      this.object.enabled = false;
      return;
    }

    const live = this.view.texture;
    // On device, lock to the live camera when the anchor is in view. In Preview the mouse plane
    // rarely matches the plate furniture, so prefer the frozen pinch frame there.
    const liveOk = !!(live && this.view.uvAt(this.centre));
    const useLive = liveOk && !global.deviceInfoSystem.isEditor();
    const texture = useLive ? live : (this.frozen ?? live);
    if (texture) this.pass.baseTex = texture;

    const front = this.innerRadius + SPEED_CM_PER_SEC * this.age;
    const fade = 1 - Math.pow(this.age / LIFE_SEC, 1.6);
    const height = MAX_HEIGHT_CM * this.strength * fade;
    const k = (Math.PI * 2) / WAVELENGTH_CM;
    const columns = SEGMENTS + 1;
    const v = this.vertex;

    for (let r = 0; r < RINGS; r++) {
      const t = r / (RINGS - 1);
      const radius = this.innerRadius * 0.75 + (OUTER_RADIUS_CM - this.innerRadius * 0.75) * t;
      const distance = radius - front;
      const envelope = Math.exp(-(distance * distance) / (FRONT_WIDTH_CM * FRONT_WIDTH_CM));
      const lift = height * envelope * Math.cos(k * distance);
      const slope = -height * envelope * k * Math.sin(k * distance);
      const rim = 1 - Math.pow(t, 3.5);
      const visible = Math.min(1, Math.abs(Math.cos(k * distance)) * envelope * 1.45) * rim * fade;

      for (let s = 0; s <= SEGMENTS; s++) {
        const angle = (s / SEGMENTS) * Math.PI * 2;
        const cos = Math.cos(angle);
        const sin = Math.sin(angle);
        const radial = this.e1.uniformScale(cos).add(this.e2.uniformScale(sin));
        const rest = this.centre.add(radial.uniformScale(radius));
        const x = cos * radius;
        const y = sin * radius;

        let uv: vec2 | null = null;
        if (useLive) {
          uv = this.view.uvAt(rest);
        } else if (this.patch?.uvAt) {
          uv = this.patch.uvAt(rest);
        } else if (this.patch) {
          uv = new vec2(
            this.patch.centre.x + this.patch.a1.x * x + this.patch.a2.x * y,
            this.patch.centre.y + this.patch.a1.y * x + this.patch.a2.y * y
          );
        }

        const opacity = uv ? visible : 0;
        const position = rest.add(this.normal.uniformScale(0.04 + lift));
        const n = this.normal.sub(radial.uniformScale(slope)).normalize();
        v[0] = position.x; v[1] = position.y; v[2] = position.z;
        v[3] = n.x; v[4] = n.y; v[5] = n.z;
        // surfaceRipple shader: uv0.y is opacity.
        v[6] = 0; v[7] = opacity;
        v[8] = uv ? uv.x : -1;
        v[9] = uv ? uv.y : -1;
        this.builder.setVertexInterleaved(r * columns + s, v);
      }
    }
    this.builder.updateMesh();
    this.pass.baseColor = new vec4(1, 1, 1, OPACITY);
  }
}
