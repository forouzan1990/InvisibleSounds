// Fixed-topology tube that is reshaped in place every frame: a soft skirt on the surface,
// a short concave flare, then a thin string out to the pinch tip or to a second surface.

// Maps rest positions on the surface to UVs in a frozen camera image.
// Prefer uvAt(world) for perspective-correct sampling; a1/a2 are a flat fallback.
export type SurfacePatch = {
  centre: vec2;
  e1: vec3;
  e2: vec3;
  a1: vec2;
  a2: vec2;
  uvAt?: (world: vec3) => vec2 | null;
};

export type StrandEnd = { position: vec3; normal: vec3; patch: SurfacePatch | null };

export type TaffyShape = {
  start: StrandEnd;
  end: StrandEnd | null; // set when the string is connected to a second surface
  tip: vec3;
  baseRadius: number;
  tipRadius: number;
  coneLength: number; // cm along the strand over which each flare thins into string
  stretch: number; // 0..1, thins the string as the pull gets longer
};

const FLOATS_PER_VERTEX = 10;
export const SKIRT_SCALE = 1.35;

export class TaffyGeometry {
  private readonly builder: MeshBuilder;
  private readonly vertex = new Array<number>(FLOATS_PER_VERTEX).fill(0);
  private readonly arcLengths: number[] = [];
  // Ring spacing along the curve: packed at the surface, or at both surfaces when connected.
  readonly singleT: number[] = [];
  readonly doubleT: number[] = [];

  constructor(readonly rings: number, private readonly segments: number) {
    this.builder = new MeshBuilder([
      { name: "position", components: 3 },
      { name: "normal", components: 3, normalized: true },
      { name: "texture0", components: 2 },
      { name: "texture1", components: 2 }
    ]);
    this.builder.topology = MeshTopology.Triangles;
    this.builder.indexType = MeshIndexType.UInt16;

    for (let r = 0; r < rings; r++) {
      const u = r / (rings - 1);
      this.singleT.push(Math.pow(u, 2.2));
      this.doubleT.push(u < 0.5 ? 0.5 * Math.pow(2 * u, 2.2) : 1 - 0.5 * Math.pow(2 * (1 - u), 2.2));
    }

    const columns = segments + 1;
    const zeros = new Array<number>(rings * columns * FLOATS_PER_VERTEX).fill(0);
    this.builder.appendVerticesInterleaved(zeros);

    const indices: number[] = [];
    for (let r = 0; r < rings - 1; r++) {
      for (let s = 0; s < segments; s++) {
        const a = r * columns + s;
        const b = a + columns;
        indices.push(a, b, a + 1, a + 1, b, b + 1);
      }
    }
    this.builder.appendIndices(indices);
    this.builder.updateMesh();
  }

  get mesh(): RenderMesh {
    return this.builder.getMesh();
  }

  ringT(shape: TaffyShape): number[] {
    return shape.end ? this.doubleT : this.singleT;
  }

  // Rest centreline: leaves each surface along its normal, then runs to the tip or second surface.
  centreline(shape: TaffyShape, out: vec3[]): void {
    const a = shape.start.position;
    const length = Math.max(shape.tip.distance(a), 0.001);
    const ts = this.ringT(shape);
    if (shape.end) {
      const lead = Math.min(shape.coneLength, length * 0.3);
      const c1 = a.add(shape.start.normal.uniformScale(lead));
      const c2 = shape.end.position.add(shape.end.normal.uniformScale(lead));
      for (let r = 0; r < this.rings; r++) out[r] = this.cubic(a, c1, c2, shape.end.position, ts[r]);
      return;
    }
    // A string held from one surface runs straight to the fingers; only the foot of the cone
    // leans out along the normal so it still grows out of the surface.
    const control = a.add(shape.start.normal.uniformScale(Math.min(shape.coneLength * 0.4, length * 0.12)));
    for (let r = 0; r < this.rings; r++) out[r] = this.quadratic(a, control, shape.tip, ts[r]);
  }

  update(shape: TaffyShape, centres: vec3[]): void {
    const rings = this.rings;
    const columns = this.segments + 1;
    const along = this.arcLengths;
    along[0] = 0;
    for (let r = 1; r < rings; r++) along[r] = along[r - 1] + centres[r].distance(centres[r - 1]);
    const length = Math.max(along[rings - 1], 0.001);

    const string = shape.tipRadius * (1 - 0.45 * shape.stretch);
    const cone = Math.max(0.5, Math.min(shape.coneLength, length * (shape.end ? 0.35 : 0.6)));
    const restRadius = shape.baseRadius * SKIRT_SCALE;
    let side = this.perpendicular(shape.start.normal);

    for (let r = 0; r < rings; r++) {
      const isStartSkirt = r === 0;
      const isEndSkirt = shape.end !== null && r === rings - 1;
      const fromStart = along[r];
      const fromEnd = length - fromStart;
      const nearEnd = shape.end !== null && fromEnd < fromStart;
      const surface = nearEnd ? shape.end! : shape.start;
      const fromSurface = nearEnd ? fromEnd : fromStart;

      let tangent: vec3;
      if (isStartSkirt) tangent = shape.start.normal;
      else if (isEndSkirt) tangent = shape.end!.normal.uniformScale(-1);
      else tangent = centres[Math.min(r + 1, rings - 1)].sub(centres[r - 1]);
      if (tangent.lengthSquared < 1e-8) tangent = shape.start.normal;
      tangent = tangent.normalize();

      // Rotation-minimizing frame so the tube doesn't twist as the hand moves.
      side = side.sub(tangent.uniformScale(side.dot(tangent)));
      side = side.lengthSquared < 1e-6 ? this.perpendicular(tangent) : side.normalize();
      const up = tangent.cross(side);

      // 1 on the skirt, falling to 0 where the flare has become string.
      const membrane = isStartSkirt || isEndSkirt ? 1 : Math.max(0, 1 - fromSurface / cone);
      let radius: number;
      if (isStartSkirt || isEndSkirt) {
        radius = restRadius;
      } else {
        // Steep concave flare off the surface that eases flat into the string.
        const flare = Math.pow(membrane, 2.6);
        // A free end pinches slightly, like a string held between fingertips.
        const pinch = shape.end ? 1 : 0.55 + 0.45 * Math.min(1, fromEnd / 3);
        radius = string * pinch + (shape.baseRadius - string) * flare;
      }
      // Connected: 0 at the first surface → 1 at the second, so each cone can keep its own colour.
      // Held: 1 near the free tip for the tip glow.
      const endness = shape.end ? fromStart / length : Math.max(0, 1 - fromEnd / 3);

      for (let s = 0; s <= this.segments; s++) {
        const angle = (s / this.segments) * Math.PI * 2;
        const radial = side.uniformScale(Math.cos(angle)).add(up.uniformScale(Math.sin(angle)));
        const position = centres[r].add(radial.uniformScale(radius));
        const n = isStartSkirt || isEndSkirt ? surface.normal : radial;
        const v = this.vertex;
        v[0] = position.x; v[1] = position.y; v[2] = position.z;
        v[3] = n.x; v[4] = n.y; v[5] = n.z;
        v[6] = endness; v[7] = membrane;
        // The cone keeps a wide slice of the surface image instead of collapsing onto its centre.
        this.patchUV(surface, radial, restRadius * Math.pow(membrane, 0.55), v);
        this.builder.setVertexInterleaved(r * columns + s, v);
      }
    }
    this.builder.updateMesh();
  }

  // Where this vertex sat on the surface before it was pulled out, in the frozen camera image.
  private patchUV(surface: StrandEnd, radial: vec3, restRadius: number, v: number[]): void {
    const patch = surface.patch;
    if (!patch) {
      v[8] = -1; v[9] = -1;
      return;
    }
    let inPlane = radial.sub(surface.normal.uniformScale(radial.dot(surface.normal)));
    inPlane = inPlane.lengthSquared < 0.04 ? patch.e1 : inPlane.normalize();
    const rest = surface.position.add(inPlane.uniformScale(restRadius));
    // Project the real rest point through the camera pose from the freeze — flat a1/a2
    // drifts onto nearby walls once the cone is more than a couple of centimetres wide.
    if (patch.uvAt) {
      const uv = patch.uvAt(rest);
      if (uv) {
        v[8] = uv.x; v[9] = uv.y;
        return;
      }
    }
    const x = inPlane.dot(patch.e1) * restRadius;
    const y = inPlane.dot(patch.e2) * restRadius;
    v[8] = patch.centre.x + patch.a1.x * x + patch.a2.x * y;
    v[9] = patch.centre.y + patch.a1.y * x + patch.a2.y * y;
  }

  private quadratic(a: vec3, c: vec3, b: vec3, t: number): vec3 {
    const u = 1 - t;
    return a.uniformScale(u * u).add(c.uniformScale(2 * u * t)).add(b.uniformScale(t * t));
  }

  private cubic(a: vec3, c1: vec3, c2: vec3, b: vec3, t: number): vec3 {
    const u = 1 - t;
    return a.uniformScale(u * u * u)
      .add(c1.uniformScale(3 * u * u * t))
      .add(c2.uniformScale(3 * u * t * t))
      .add(b.uniformScale(t * t * t));
  }

  perpendicular(v: vec3): vec3 {
    const reference = Math.abs(v.y) < 0.9 ? vec3.up() : vec3.right();
    return v.cross(reference).normalize();
  }
}
