// Burst of glowing note symbols and the played note's name from the point a string was plucked.

type Particle = {
  object: SceneObject;
  pass: Pass;
  position: vec3;
  velocity: vec3;
  color: vec3;
  age: number;
  life: number;
  size: number;
  spin: number;
  angle: number;
};

type Label = { object: SceneObject; text: Text; position: vec3; age: number; color: vec3 };

const PARTICLES = 28;
const LABELS = 4;
const PARTICLE_LIFE_SEC = 1.3;
const LABEL_LIFE_SEC = 1.4;
const LABEL_RISE_CM = 7;
const DRAG = 2.2;
const FLOAT_UP = 6;
const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

export function noteName(frequency: number): string {
  const midi = Math.round(69 + 12 * Math.log(frequency / 440) / Math.LN2);
  return `${NOTE_NAMES[((midi % 12) + 12) % 12]}${Math.floor(midi / 12) - 1}`;
}

export class TaffyNotes {
  private readonly particles: Particle[] = [];
  private readonly labels: Label[] = [];
  private nextParticle = 0;
  private nextLabel = 0;

  constructor(parent: SceneObject, material: Material, private readonly camera: SceneObject) {
    const root = global.scene.createSceneObject("Taffy Notes");
    root.setParent(parent);
    const meshes = [buildEighthNote(), buildBeamedNotes()];
    for (let i = 0; i < PARTICLES; i++) {
      const object = global.scene.createSceneObject("Note");
      object.setParent(root);
      const visual = object.createComponent("Component.RenderMeshVisual");
      visual.mesh = meshes[i % meshes.length];
      const clone = material.clone();
      visual.mainMaterial = clone;
      object.enabled = false;
      this.particles.push({
        object, pass: clone.mainPass, position: vec3.zero(), velocity: vec3.zero(), color: vec3.one(),
        age: 0, life: 0, size: 1, spin: 0, angle: 0
      });
    }
    for (let i = 0; i < LABELS; i++) {
      const object = global.scene.createSceneObject("Note Name");
      object.setParent(root);
      const text = object.createComponent("Component.Text");
      text.size = 36;
      text.depthTest = false;
      text.horizontalAlignment = HorizontalAlignment.Center;
      text.verticalAlignment = VerticalAlignment.Center;
      object.enabled = false;
      this.labels.push({ object, text, position: vec3.zero(), age: 0, color: vec3.one() });
    }
  }

  // `side` is the direction the string was struck; `strength` 0..1 scales count and speed.
  burst(position: vec3, side: vec3, color: vec3, name: string | null, strength: number): void {
    const count = 3 + Math.round(4 * Math.max(0, Math.min(1, strength)));
    const speed = 12 + 16 * strength;
    for (let i = 0; i < count; i++) {
      const p = this.particles[this.nextParticle];
      this.nextParticle = (this.nextParticle + 1) % this.particles.length;
      const scatter = new vec3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).uniformScale(1.4);
      const direction = side.uniformScale(Math.random() < 0.5 ? 1 : -1).add(vec3.up().uniformScale(0.9)).add(scatter);
      p.position = position;
      p.velocity = direction.normalize().uniformScale(speed * (0.6 + 0.6 * Math.random()));
      p.color = color;
      p.age = 0;
      p.life = PARTICLE_LIFE_SEC * (0.75 + 0.5 * Math.random());
      p.size = 0.5 + 0.35 * Math.random();
      p.spin = (Math.random() - 0.5) * 3;
      p.angle = (Math.random() - 0.5) * 0.6;
      p.object.enabled = true;
    }
    if (!name) return;
    const label = this.labels[this.nextLabel];
    this.nextLabel = (this.nextLabel + 1) % this.labels.length;
    label.text.text = name;
    label.position = position.add(vec3.up().uniformScale(2));
    label.age = 0;
    label.color = color;
    label.object.enabled = true;
  }

  update(dt: number): void {
    if (dt <= 0) return;
    const cameraPosition = this.camera.getTransform().getWorldPosition();
    for (const p of this.particles) {
      if (!p.object.enabled) continue;
      p.age += dt;
      if (p.age >= p.life) {
        p.object.enabled = false;
        continue;
      }
      p.velocity = p.velocity.uniformScale(Math.exp(-DRAG * dt)).add(vec3.up().uniformScale(FLOAT_UP * dt));
      p.position = p.position.add(p.velocity.uniformScale(dt));
      p.angle += p.spin * dt;
      const k = p.age / p.life;
      // Pop in quickly, then shrink and fade out.
      const scale = p.size * Math.min(1, p.age / 0.08) * (1 - 0.35 * k);
      const fade = 1 - k * k;
      const t = p.object.getTransform();
      t.setWorldPosition(p.position);
      t.setWorldRotation(this.facing(p.position, cameraPosition).multiply(quat.angleAxis(p.angle, vec3.forward())));
      t.setWorldScale(vec3.one().uniformScale(scale));
      p.pass.baseColor = new vec4(p.color.x, p.color.y, p.color.z, 2.4 * fade);
    }
    for (const label of this.labels) {
      if (!label.object.enabled) continue;
      label.age += dt;
      const k = label.age / LABEL_LIFE_SEC;
      if (k >= 1) {
        label.object.enabled = false;
        continue;
      }
      const position = label.position.add(vec3.up().uniformScale(LABEL_RISE_CM * (1 - Math.pow(1 - k, 2))));
      const t = label.object.getTransform();
      t.setWorldPosition(position);
      t.setWorldRotation(this.facing(position, cameraPosition));
      const alpha = k < 0.15 ? k / 0.15 : 1 - Math.pow((k - 0.15) / 0.85, 2);
      const c = label.color;
      label.text.textFill.color = new vec4(0.6 + 0.4 * c.x, 0.6 + 0.4 * c.y, 0.6 + 0.4 * c.z, alpha);
    }
  }

  private facing(position: vec3, cameraPosition: vec3): quat {
    const toCamera = cameraPosition.sub(position);
    return toCamera.lengthSquared > 1e-6 ? quat.lookAt(toCamera.normalize(), vec3.up()) : quat.quatIdentity();
  }
}

// ---------- Glyph meshes: flat, facing +Z, about 2.4 cm tall, UVs mark them as light ----------

class GlyphBuilder {
  readonly vertices: number[] = [];
  readonly indices: number[] = [];

  private vertex(x: number, y: number): number {
    this.vertices.push(x, y, 0, 0, 0, 1, 0, 0, -1, -1);
    return this.vertices.length / 10 - 1;
  }

  ellipse(cx: number, cy: number, rx: number, ry: number, tilt: number): void {
    const centre = this.vertex(cx, cy);
    const segments = 20;
    const c = Math.cos(tilt), s = Math.sin(tilt);
    const first = this.vertices.length / 10;
    for (let i = 0; i < segments; i++) {
      const a = (i / segments) * Math.PI * 2;
      const x = Math.cos(a) * rx, y = Math.sin(a) * ry;
      this.vertex(cx + x * c - y * s, cy + x * s + y * c);
    }
    for (let i = 0; i < segments; i++) this.indices.push(centre, first + i, first + ((i + 1) % segments));
  }

  quad(a: vec2, b: vec2, c: vec2, d: vec2): void {
    const i = [a, b, c, d].map(p => this.vertex(p.x, p.y));
    this.indices.push(i[0], i[1], i[2], i[0], i[2], i[3]);
  }

  build(): RenderMesh {
    const builder = new MeshBuilder([
      { name: "position", components: 3 },
      { name: "normal", components: 3, normalized: true },
      { name: "texture0", components: 2 },
      { name: "texture1", components: 2 }
    ]);
    builder.topology = MeshTopology.Triangles;
    builder.indexType = MeshIndexType.UInt16;
    // Centre the glyph on its origin so it spins around its middle.
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (let i = 0; i < this.vertices.length; i += 10) {
      minX = Math.min(minX, this.vertices[i]); maxX = Math.max(maxX, this.vertices[i]);
      minY = Math.min(minY, this.vertices[i + 1]); maxY = Math.max(maxY, this.vertices[i + 1]);
    }
    const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
    for (let i = 0; i < this.vertices.length; i += 10) {
      this.vertices[i] -= cx;
      this.vertices[i + 1] -= cy;
    }
    builder.appendVerticesInterleaved(this.vertices);
    builder.appendIndices(this.indices);
    builder.updateMesh();
    return builder.getMesh();
  }
}

function buildEighthNote(): RenderMesh {
  const g = new GlyphBuilder();
  g.ellipse(0, 0, 0.55, 0.38, 0.4);
  g.quad(new vec2(0.4, 0.1), new vec2(0.55, 0.1), new vec2(0.55, 2.3), new vec2(0.4, 2.3));
  g.quad(new vec2(0.55, 2.3), new vec2(0.55, 1.85), new vec2(1.15, 1.25), new vec2(1.15, 1.6));
  return g.build();
}

function buildBeamedNotes(): RenderMesh {
  const g = new GlyphBuilder();
  g.ellipse(0, 0, 0.5, 0.35, 0.4);
  g.ellipse(1.5, 0.3, 0.5, 0.35, 0.4);
  g.quad(new vec2(0.37, 0.1), new vec2(0.51, 0.1), new vec2(0.51, 2.2), new vec2(0.37, 2.2));
  g.quad(new vec2(1.87, 0.4), new vec2(2.01, 0.4), new vec2(2.01, 2.5), new vec2(1.87, 2.5));
  g.quad(new vec2(0.37, 1.85), new vec2(2.01, 2.15), new vec2(2.01, 2.5), new vec2(0.37, 2.2));
  return g.build();
}
