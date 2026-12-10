// Fixed-topology tube that is reshaped in place every frame: a soft skirt on the surface,
// a short concave flare, then a thin string out to the pinch tip.

export type TaffyShape = {
  anchor: vec3;
  normal: vec3;
  tip: vec3;
  baseRadius: number;
  tipRadius: number;
  coneLength: number; // cm along the strand over which the base flare thins into string
  stretch: number; // 0..1, thins the string as the pull gets longer
};

const FLOATS_PER_VERTEX = 8;
const SKIRT_SCALE = 1.35;

export class TaffyGeometry {
  private readonly builder: MeshBuilder;
  private readonly vertex = new Array<number>(FLOATS_PER_VERTEX).fill(0);
  readonly ringT: number[] = [];
  private readonly arcLengths: number[] = [];

  constructor(readonly rings: number, private readonly segments: number) {
    this.builder = new MeshBuilder([
      { name: "position", components: 3 },
      { name: "normal", components: 3, normalized: true },
      { name: "texture0", components: 2 }
    ]);
    this.builder.topology = MeshTopology.Triangles;
    this.builder.indexType = MeshIndexType.UInt16;

    // Rings are packed toward the surface, where the radius changes fastest.
    for (let r = 0; r < rings; r++) this.ringT.push(Math.pow(r / (rings - 1), 2.2));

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

  // Rest centreline: leaves the surface along its normal, then bends toward the tip.
  centreline(shape: TaffyShape, out: vec3[]): void {
    const length = Math.max(shape.tip.distance(shape.anchor), 0.001);
    const control = shape.anchor.add(shape.normal.uniformScale(length * 0.55));
    for (let r = 0; r < this.rings; r++) {
      out[r] = this.bezier(shape.anchor, control, shape.tip, this.ringT[r]);
    }
  }

  // `distance` is measured along the strand from the surface, `length` is the whole strand.
  radiusAt(shape: TaffyShape, distance: number, length: number): number {
    const string = shape.tipRadius * (1 - 0.45 * shape.stretch);
    const cone = Math.max(0.5, Math.min(shape.coneLength, length * 0.6));
    const x = Math.min(1, distance / cone);
    // Steep concave flare off the surface that eases flat into the string.
    const flare = Math.pow(1 - x, 2.6);
    // The last few cm pinch slightly, like a string held between fingertips.
    const fromTip = Math.max(0, length - distance);
    const pinch = 0.55 + 0.45 * Math.min(1, fromTip / 3);
    return string * pinch + (shape.baseRadius - string) * flare;
  }

  update(shape: TaffyShape, centres: vec3[]): void {
    const normal = shape.normal;
    let side = this.perpendicular(normal);
    const columns = this.segments + 1;

    const along = this.arcLengths;
    along[0] = 0;
    for (let r = 1; r < this.rings; r++) along[r] = along[r - 1] + centres[r].distance(centres[r - 1]);
    const length = Math.max(along[this.rings - 1], 0.001);

    for (let r = 0; r < this.rings; r++) {
      const t = this.ringT[r];
      const isSkirt = r === 0;
      const centre = centres[r];
      let tangent = isSkirt
        ? normal
        : centres[Math.min(r + 1, this.rings - 1)].sub(centres[r - 1]);
      if (tangent.lengthSquared < 1e-8) tangent = normal;
      tangent = tangent.normalize();

      // Rotation-minimizing frame so the tube doesn't twist as the hand moves.
      side = side.sub(tangent.uniformScale(side.dot(tangent)));
      side = side.lengthSquared < 1e-6 ? this.perpendicular(tangent) : side.normalize();
      const up = tangent.cross(side);

      // The first ring lies flat on the surface, wider than the flare, so the ghost blends in.
      const radius = isSkirt ? shape.baseRadius * SKIRT_SCALE : this.radiusAt(shape, along[r], length);

      for (let s = 0; s <= this.segments; s++) {
        const angle = (s / this.segments) * Math.PI * 2;
        const radial = side.uniformScale(Math.cos(angle)).add(up.uniformScale(Math.sin(angle)));
        const position = centre.add(radial.uniformScale(radius));
        const n = isSkirt ? normal : radial;
        const v = this.vertex;
        v[0] = position.x; v[1] = position.y; v[2] = position.z;
        v[3] = n.x; v[4] = n.y; v[5] = n.z;
        v[6] = s / this.segments; v[7] = t;
        this.builder.setVertexInterleaved(r * columns + s, v);
      }
    }
    this.builder.updateMesh();
  }

  private bezier(a: vec3, c: vec3, b: vec3, t: number): vec3 {
    const u = 1 - t;
    return a.uniformScale(u * u).add(c.uniformScale(2 * u * t)).add(b.uniformScale(t * t));
  }

  private perpendicular(v: vec3): vec3 {
    const reference = Math.abs(v.y) < 0.9 ? vec3.up() : vec3.right();
    return v.cross(reference).normalize();
  }
}
