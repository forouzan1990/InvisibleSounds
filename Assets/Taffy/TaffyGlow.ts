// Light-shaped meshes drawn with the string material (Mat_TaffyGhostShader): edges seen side-on
// glow brightest, so tubes and spheres read as soft light rather than flat plastic.
// Vertices carry uv0 = (0, 0) (plain string light) and uv1 = (-1, -1) (no surface texture).

const FLOATS = 10;

function glowBuilder(): MeshBuilder {
  const builder = new MeshBuilder([
    { name: "position", components: 3 },
    { name: "normal", components: 3, normalized: true },
    { name: "texture0", components: 2 },
    { name: "texture1", components: 2 }
  ]);
  builder.topology = MeshTopology.Triangles;
  builder.indexType = MeshIndexType.UInt16;
  return builder;
}

function glowVisual(parent: SceneObject, name: string, material: Material, renderOrder: number): { object: SceneObject; visual: RenderMeshVisual; pass: Pass } {
  const object = global.scene.createSceneObject(name);
  object.setParent(parent);
  object.layer = parent.layer;
  const visual = object.createComponent("Component.RenderMeshVisual");
  const clone = material.clone();
  visual.mainMaterial = clone;
  visual.setRenderOrder(renderOrder);
  return { object, visual, pass: clone.mainPass };
}

// `energy` is brightness; around 1 matches a real string.
function setLight(pass: Pass, color: vec3, energy: number): void {
  pass.baseColor = new vec4(color.x, color.y, color.z, Math.max(0, energy));
  (pass as Pass & { endColor?: vec4 }).endColor = new vec4(color.x, color.y, color.z, 1);
}

// A glowing tube along a polyline, resampled to a fixed number of rings.
export class GlowTube {
  readonly object: SceneObject;
  private readonly builder: MeshBuilder;
  private readonly pass: Pass;
  private readonly vertex = new Array<number>(FLOATS).fill(0);

  constructor(parent: SceneObject, material: Material, private readonly rings = 40, private readonly sides = 8, renderOrder = 190) {
    const made = glowVisual(parent, "Glow Tube", material, renderOrder);
    this.object = made.object;
    this.pass = made.pass;
    this.builder = glowBuilder();
    const columns = sides + 1;
    const vertices = new Array<number>(rings * columns * FLOATS).fill(0);
    for (let i = 0; i < rings * columns; i++) {
      vertices[i * FLOATS + 8] = -1;
      vertices[i * FLOATS + 9] = -1;
    }
    this.builder.appendVerticesInterleaved(vertices);
    const indices: number[] = [];
    for (let i = 0; i < rings - 1; i++) {
      for (let s = 0; s < sides; s++) {
        const a = i * columns + s;
        const b = a + columns;
        indices.push(a, b, a + 1, a + 1, b, b + 1);
      }
    }
    this.builder.appendIndices(indices);
    this.builder.updateMesh();
    made.visual.mesh = this.builder.getMesh();
    this.object.enabled = false;
  }

  // `radius(u, length)` gives the width at fraction `u` along a tube `length` long.
  set(points: readonly vec3[], radius: (u: number, length: number) => number, color: vec3, energy: number): void {
    if (points.length < 2 || energy < 0.01) {
      this.hide();
      return;
    }
    const lengths = [0];
    for (let i = 1; i < points.length; i++) lengths.push(lengths[i - 1] + points[i].distance(points[i - 1]));
    const total = lengths[lengths.length - 1];
    if (total < 0.05) {
      this.hide();
      return;
    }
    const rings = this.rings;
    const centres: vec3[] = [];
    let segment = 1;
    for (let i = 0; i < rings; i++) {
      const d = (i / (rings - 1)) * total;
      while (segment < points.length - 1 && lengths[segment] < d) segment++;
      const span = Math.max(1e-6, lengths[segment] - lengths[segment - 1]);
      const t = (d - lengths[segment - 1]) / span;
      centres.push(points[segment - 1].add(points[segment].sub(points[segment - 1]).uniformScale(t)));
    }
    let side = vec3.up();
    const v = this.vertex;
    for (let i = 0; i < rings; i++) {
      const tangent = centres[Math.min(rings - 1, i + 1)].sub(centres[Math.max(0, i - 1)]).normalize();
      let across = side.sub(tangent.uniformScale(side.dot(tangent)));
      if (across.lengthSquared < 1e-4) across = vec3.right().sub(tangent.uniformScale(tangent.x));
      across = across.normalize();
      side = across;
      const other = tangent.cross(across);
      const width = radius(i / (rings - 1), total);
      for (let s = 0; s <= this.sides; s++) {
        const angle = (s / this.sides) * Math.PI * 2;
        const normal = across.uniformScale(Math.cos(angle)).add(other.uniformScale(Math.sin(angle)));
        const p = centres[i].add(normal.uniformScale(width));
        v[0] = p.x; v[1] = p.y; v[2] = p.z;
        v[3] = normal.x; v[4] = normal.y; v[5] = normal.z;
        v[8] = -1; v[9] = -1;
        this.builder.setVertexInterleaved(i * (this.sides + 1) + s, v);
      }
    }
    this.builder.updateMesh();
    setLight(this.pass, color, energy);
    this.object.enabled = true;
  }

  hide(): void {
    this.object.enabled = false;
  }

  destroy(): void {
    this.object.destroy();
  }
}

let sharedSphere: RenderMesh | null = null;

// Unit sphere; the rim glow makes it read as a bead of light with a bright edge.
function sphereMesh(): RenderMesh {
  if (sharedSphere) return sharedSphere;
  const builder = glowBuilder();
  const rows = 14;
  const columns = 20;
  const vertices: number[] = [];
  for (let r = 0; r <= rows; r++) {
    const phi = (r / rows) * Math.PI;
    for (let c = 0; c <= columns; c++) {
      const theta = (c / columns) * Math.PI * 2;
      const x = Math.sin(phi) * Math.cos(theta);
      const y = Math.cos(phi);
      const z = Math.sin(phi) * Math.sin(theta);
      vertices.push(x, y, z, x, y, z, 0, 0, -1, -1);
    }
  }
  const indices: number[] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < columns; c++) {
      const a = r * (columns + 1) + c;
      const b = a + columns + 1;
      indices.push(a, a + 1, b, a + 1, b + 1, b);
    }
  }
  builder.appendVerticesInterleaved(vertices);
  builder.appendIndices(indices);
  builder.updateMesh();
  sharedSphere = builder.getMesh();
  return sharedSphere;
}

export class GlowSphere {
  readonly object: SceneObject;
  private readonly pass: Pass;

  constructor(parent: SceneObject, material: Material, renderOrder = 195) {
    const made = glowVisual(parent, "Glow Sphere", material, renderOrder);
    made.visual.mesh = sphereMesh();
    this.object = made.object;
    this.pass = made.pass;
  }

  set(position: vec3, radius: number, color: vec3, energy: number): void {
    const t = this.object.getTransform();
    t.setWorldPosition(position);
    t.setWorldScale(vec3.one().uniformScale(Math.max(0.001, radius)));
    setLight(this.pass, color, energy);
    this.object.enabled = energy > 0.01;
  }

  hide(): void {
    this.object.enabled = false;
  }

  destroy(): void {
    this.object.destroy();
  }
}

// A bright core inside a wide faint shell: the shell's glowing edge reads as a halo around it.
export class GlowBead {
  private readonly core: GlowSphere;
  private readonly halo: GlowSphere;

  constructor(parent: SceneObject, material: Material, renderOrder = 195) {
    this.halo = new GlowSphere(parent, material, renderOrder);
    this.core = new GlowSphere(parent, material, renderOrder + 1);
  }

  set(position: vec3, radius: number, color: vec3, energy: number, halo = 1): void {
    const white = vec3.lerp(color, vec3.one(), 0.2);
    this.core.set(position, radius, white, energy * 1.15);
    this.halo.set(position, radius * (1.6 + 0.2 * halo), color, energy * 0.7 * halo);
  }

  hide(): void {
    this.core.hide();
    this.halo.hide();
  }

  destroy(): void {
    this.core.destroy();
    this.halo.destroy();
  }
}

export function glowLabel(text: Text, color: vec3): void {
  text.outlineSettings.enabled = true;
  text.outlineSettings.size = 0.18;
  text.outlineSettings.fill.color = new vec4(color.x, color.y, color.z, 0.45);
}
