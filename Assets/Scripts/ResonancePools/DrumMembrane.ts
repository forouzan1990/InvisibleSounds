import type { SurfaceView } from "../../Taffy/TaffyRipple";
import type { SurfacePatch } from "../../Taffy/TaffyGeometry";
import type { SurfacePoint } from "./CircleRecognition";
import type { SurfacePlane } from "./SurfacePlane";

// The drum skin is the real surface inside the drawn circle. At rest it is invisible; a strike lifts
// that surface in rings that travel outward and stop at the rim, plus a short whole-skin bounce.

export type MembraneLook = {
  view: SurfaceView | null;
  frozen: Texture | null;
  patch: SurfacePatch | null;
};

type Impact = { x: number; z: number; age: number; strength: number };

const RINGS = 22;
const SEGMENTS = 56;
const FLOATS_PER_VERTEX = 10;
const MAX_IMPACTS = 6;
const LIFT_CM = 0.04;
const SPEED_CM_PER_SEC = 20;
const WAVELENGTH_CM = 2.6;
const FRONT_WIDTH_CM = 1.6;
const LIFE_SEC = 1.1;
const MAX_HEIGHT_CM = 0.9;
const BOUNCE_HZ = 7;
const BOUNCE_DECAY_SEC = 0.22;
const BOUNCE_HEIGHT_CM = 0.35;

export class DrumMembrane {
  private readonly object: SceneObject;
  private readonly builder: MeshBuilder;
  private readonly pass: Pass;
  private readonly vertex = new Array<number>(FLOATS_PER_VERTEX).fill(0);
  private readonly impacts: Impact[] = [];
  private next = 0;

  constructor(
    parent: SceneObject,
    layer: LayerSet,
    material: Material,
    private readonly plane: SurfacePlane,
    private readonly centre: SurfacePoint,
    private readonly radius: number,
    private readonly look: MembraneLook
  ) {
    this.object = global.scene.createSceneObject("Drum skin");
    this.object.setParent(parent);
    this.object.layer = layer;
    // Vertices are written in world space.
    const transform = this.object.getTransform();
    transform.setWorldPosition(vec3.zero());
    transform.setWorldRotation(quat.quatIdentity());
    transform.setWorldScale(vec3.one());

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
    this.pass.blendMode = BlendMode.Normal;
    this.pass.depthTest = true;
    this.pass.depthWrite = false;
    this.pass.baseColor = new vec4(1, 1, 1, 1);
    const texture = look.view?.texture ?? look.frozen;
    if (texture) this.pass.baseTex = texture;
    this.object.enabled = false;
  }

  destroy(): void {
    this.object.destroy();
  }

  strike(local: SurfacePoint, strength: number): void {
    const impact = { x: local.x, z: local.z, age: 0, strength: Math.max(0.3, Math.min(1.4, strength)) };
    if (this.impacts.length < MAX_IMPACTS) this.impacts.push(impact);
    else this.impacts[this.next] = impact;
    this.next = (this.next + 1) % MAX_IMPACTS;
    this.object.enabled = true;
  }

  update(dt: number): void {
    for (let i = this.impacts.length - 1; i >= 0; i--) {
      this.impacts[i].age += dt;
      if (this.impacts[i].age >= LIFE_SEC) this.impacts.splice(i, 1);
    }
    this.next = this.impacts.length % MAX_IMPACTS;
    if (this.impacts.length === 0) {
      this.object.enabled = false;
      return;
    }

    const live = this.look.view?.texture ?? null;
    const centreWorld = this.plane.world({ x: this.centre.x, y: 0, z: this.centre.z });
    // In Preview the camera rarely sees the test tabletop, so keep the frame frozen at drawing time.
    const useLive = !!live && !!this.look.view?.uvAt(centreWorld) && !global.deviceInfoSystem.isEditor();
    const texture = useLive ? live : (this.look.frozen ?? live);
    if (texture) this.pass.baseTex = texture;

    const k = (Math.PI * 2) / WAVELENGTH_CM;
    const columns = SEGMENTS + 1;
    const v = this.vertex;
    let bounce = 0;
    for (const impact of this.impacts) {
      bounce += impact.strength * BOUNCE_HEIGHT_CM * Math.exp(-impact.age / BOUNCE_DECAY_SEC)
        * Math.sin(Math.PI * 2 * BOUNCE_HZ * impact.age);
    }

    for (let r = 0; r < RINGS; r++) {
      const t = r / (RINGS - 1);
      const ringRadius = this.radius * t;
      // A drum skin is held at the rim, so motion fades to nothing there.
      const held = 1 - Math.pow(t, 6);
      const skin = 1 - t * t;

      for (let s = 0; s <= SEGMENTS; s++) {
        const angle = (s / SEGMENTS) * Math.PI * 2;
        const x = this.centre.x + Math.cos(angle) * ringRadius;
        const z = this.centre.z + Math.sin(angle) * ringRadius;

        let lift = bounce * skin;
        let gx = 0;
        let gz = 0;
        let visible = Math.min(1, Math.abs(bounce) / BOUNCE_HEIGHT_CM) * skin * 0.6;
        for (const impact of this.impacts) {
          const dx = x - impact.x;
          const dz = z - impact.z;
          const distance = Math.hypot(dx, dz);
          const offset = distance - SPEED_CM_PER_SEC * impact.age;
          const envelope = Math.exp(-(offset * offset) / (FRONT_WIDTH_CM * FRONT_WIDTH_CM));
          const fade = 1 - Math.pow(impact.age / LIFE_SEC, 1.4);
          const height = MAX_HEIGHT_CM * impact.strength * fade * envelope;
          lift += height * Math.cos(k * offset);
          const slope = -height * k * Math.sin(k * offset);
          if (distance > 1e-4) {
            gx += slope * dx / distance;
            gz += slope * dz / distance;
          }
          visible = Math.max(visible, Math.min(1, Math.abs(Math.cos(k * offset)) * envelope * 1.45) * fade);
        }
        lift *= held;
        gx *= held;
        gz *= held;

        const rest = this.plane.world({ x, y: 0, z });
        let uv: vec2 | null = null;
        if (useLive) uv = this.look.view!.uvAt(rest);
        else if (this.look.patch?.uvAt) uv = this.look.patch.uvAt(rest);

        const position = this.plane.world({ x, y: LIFT_CM + lift, z });
        const n = this.plane.rotation.multiplyVec3(new vec3(-gx, 1, -gz).normalize());
        v[0] = position.x; v[1] = position.y; v[2] = position.z;
        v[3] = n.x; v[4] = n.y; v[5] = n.z;
        // surfaceRipple shader: uv0.y is opacity, uv1 is where the real surface is in the texture.
        v[6] = 0; v[7] = uv ? visible * held : 0;
        v[8] = uv ? uv.x : -1;
        v[9] = uv ? uv.y : -1;
        this.builder.setVertexInterleaved(r * columns + s, v);
      }
    }
    this.builder.updateMesh();
  }
}
