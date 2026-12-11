// First-run walkthrough: a ghost hand acts out each feature on a real surface in front of the
// viewer, with a one-line caption, and moves on once the viewer has done it themselves:
// 1. pinch a surface and pull a straight string, 2. bridge a string to another spot,
// 3. point one finger to draw a drum, then tap it.
import { blendPose, HandPose, POSE_OPEN, POSE_PINCH, POSE_POINT, POSE_READY, TaffyGhostHand } from "./TaffyGhostHand";
import { TaffyCursor } from "./TaffyCursor";

// `scale` shrinks the whole demonstration, hand included; the editor's narrow view needs it.
export type TutorialStage = { origin: vec3; normal: vec3; forward: vec3; scale: number };
export type TutorialEvent = "pulled" | "bridged" | "drumPlaced" | "drumStruck";

type Caption = { device: string; editor: string };
const CAPTIONS: Caption[] = [
  { device: "Pinch a surface and pull straight up", editor: "Drag up from the table to pull a string" },
  { device: "Pull it over and let go on another spot", editor: "Drag across the table to bridge it" },
  { device: "Point one finger and draw a circle", editor: "Drag a circle on the table" }
];
const TAP_CAPTION: Caption = { device: "Tap the drum to play it", editor: "Click the drum to play it" };
const DONE_CAPTION = "You've got it. Play!";
const LOOP_SEC = [4.4, 5.6, 6.4];
const TAP_LOOP_SEC = 2.4;
const DONE_SEC = 2.5;
const BRIDGE_HALF_CM = 9;
const DRUM_RADIUS_CM = 6;
// The caption sits up and to the left of the demonstration, clear of the right hand reaching in.
const CAPTION_HEIGHT_CM = 24;
const CAPTION_BEHIND_CM = 6;
const CAPTION_LEFT_CM = 10;
const CAPTION_SIZE = 44;
// While the viewer is busy the ghost steps back so it doesn't get in the way.
const BUSY_ALPHA = 0.18;
const HAND_YAW_DEG = 30;

const TUBE_RINGS = 40;
const TUBE_SIDES = 8;

export class TaffyTutorial {
  private readonly hand: TaffyGhostHand;
  private readonly string: GhostTube;
  private readonly drum: GhostTube;
  private readonly marker: TaffyCursor;
  private readonly caption: TaffyCursor;
  private stage: TutorialStage | null = null;
  private step = 0;
  private tapOnly = false;
  private clock = 0;
  private doneAt = -1;
  private presence = 0;
  private gone = false;

  constructor(
    parent: SceneObject,
    camera: SceneObject,
    labelMaterial: Material,
    ghostMaterial: Material,
    rig: ObjectPrefab,
    mesh: ObjectPrefab,
    private readonly editor: boolean
  ) {
    this.hand = new TaffyGhostHand(parent, rig, mesh, ghostMaterial);
    this.string = new GhostTube(parent, ghostMaterial);
    this.drum = new GhostTube(parent, ghostMaterial);
    this.marker = new TaffyCursor(parent, labelMaterial, camera);
    this.caption = new TaffyCursor(parent, labelMaterial, camera);
  }

  get finished(): boolean {
    return this.gone;
  }

  get hasStage(): boolean {
    return this.stage !== null;
  }

  get stageOrigin(): vec3 | null {
    return this.stage?.origin ?? null;
  }

  setStage(stage: TutorialStage): void {
    this.stage = stage;
  }

  notify(event: TutorialEvent): void {
    if (this.doneAt >= 0) return;
    if (event === "pulled") this.advance(1);
    else if (event === "bridged") this.advance(2);
    else if (event === "drumPlaced") {
      this.advance(2);
      if (!this.tapOnly) this.clock = 0;
      this.tapOnly = true;
    } else if (event === "drumStruck" && this.step === 2) {
      this.doneAt = 0;
      print("[Tutorial] complete");
    }
  }

  update(dt: number, busy: boolean): void {
    if (this.gone) return;
    this.clock += dt;
    if (this.doneAt >= 0) {
      this.doneAt += dt;
      this.hand.setAlpha(0);
      this.string.hide();
      this.drum.hide();
      this.marker.hide();
      if (this.stage) this.showCaption(DONE_CAPTION);
      if (this.doneAt > DONE_SEC) this.dispose();
      return;
    }
    if (!this.stage) {
      this.caption.hide();
      return;
    }
    const target = busy ? BUSY_ALPHA : 1;
    this.presence += (target - this.presence) * Math.min(1, dt * 4);
    const caption = this.tapOnly ? TAP_CAPTION : CAPTIONS[this.step];
    this.showCaption(`${this.step + 1} / 3\n${this.editor ? caption.editor : caption.device}`);
    if (this.tapOnly) this.playTaps(this.clock % TAP_LOOP_SEC);
    else if (this.step === 0) this.playPull(this.clock % LOOP_SEC[0]);
    else if (this.step === 1) this.playBridge(this.clock % LOOP_SEC[1]);
    else this.playDrum(this.clock % LOOP_SEC[2]);
  }

  private advance(step: number): void {
    if (step <= this.step) return;
    this.step = step;
    this.tapOnly = false;
    this.clock = 0;
    this.string.hide();
    this.drum.hide();
    print(`[Tutorial] step ${step + 1}`);
  }

  private dispose(): void {
    this.gone = true;
    this.caption.hide();
    this.hand.destroy();
    this.string.destroy();
    this.drum.destroy();
  }

  private showCaption(text: string): void {
    const { origin, n, f, r } = this.frame();
    const position = origin.add(n.uniformScale(CAPTION_HEIGHT_CM)).add(f.uniformScale(CAPTION_BEHIND_CM))
      .sub(r.uniformScale(CAPTION_LEFT_CM));
    this.caption.showLabel(position, text, CAPTION_SIZE);
  }

  // ---------- Demonstrations ----------

  // Pinch the surface, pull a straight string up, let go so it snaps back.
  private playPull(t: number): void {
    const { origin: a, n, f } = this.frame();
    const alpha = this.envelope(t, LOOP_SEC[0]);
    const start = a.add(n.uniformScale(11)).sub(f.uniformScale(4));
    const grab = a.add(n.uniformScale(0.6));
    const top = a.add(n.uniformScale(20));
    let point: vec3;
    let pose: HandPose;
    let tip: vec3 | null = null;
    if (t < 0.9) {
      point = lerp(start, grab, ease(t / 0.9));
      pose = blendPose(POSE_OPEN, POSE_READY, ease(t / 0.9));
    } else if (t < 1.2) {
      point = grab;
      pose = blendPose(POSE_READY, POSE_PINCH, ease((t - 0.9) / 0.3));
    } else if (t < 3.0) {
      point = lerp(grab, top, ease(Math.min(1, (t - 1.2) / 1.4)));
      pose = POSE_PINCH;
      tip = point;
    } else {
      const u = Math.min(1, (t - 3.0) / 0.25);
      point = top.add(n.uniformScale(5 * ease(Math.min(1, (t - 3.0) / 1.2))));
      pose = blendPose(POSE_PINCH, POSE_OPEN, ease(u));
      const back = ease(Math.min(1, (t - 3.0) / 0.4));
      if (back < 1) tip = lerp(top, a, back);
    }
    this.hand.setAlpha(alpha * this.presence);
    this.hand.place(pose, point, this.fingerDir(45), this.palmDir(45), false, this.stage!.scale);
    if (t > 0.8 && t < 1.6) this.marker.show(a, n, "surface", "");
    else this.marker.hide();
    if (tip) this.tube(this.string, [a, tip], taffyRadius, alpha * this.presence);
    else this.string.hide();
  }

  // Pinch, carry the string over to another spot and let go: it bridges and can be poked.
  private playBridge(t: number): void {
    const { origin: o, n, f, r } = this.frame();
    const alpha = this.envelope(t, LOOP_SEC[1]);
    const a = o.sub(r.uniformScale(BRIDGE_HALF_CM));
    const b = o.add(r.uniformScale(BRIDGE_HALF_CM));
    const start = a.add(n.uniformScale(11)).sub(f.uniformScale(4));
    const grab = a.add(n.uniformScale(0.6));
    const sag = o.add(n.uniformScale(6));
    const middle = bezier(a, sag, b, 0.5);
    let point: vec3;
    let pose: HandPose;
    let anchorIndex = false;
    let held: vec3 | null = null;
    let bridged = false;
    let wobbleFrom = -1;
    if (t < 0.9) {
      point = lerp(start, grab, ease(t / 0.9));
      pose = blendPose(POSE_OPEN, POSE_READY, ease(t / 0.9));
    } else if (t < 1.2) {
      point = grab;
      pose = blendPose(POSE_READY, POSE_PINCH, ease((t - 0.9) / 0.3));
    } else if (t < 3.0) {
      const s = (t - 1.2) / 1.8;
      point = lerp(a, b, ease(s)).add(n.uniformScale(0.6 + 16 * Math.sin(Math.PI * s)));
      pose = POSE_PINCH;
      held = point;
    } else if (t < 3.9) {
      const s = (t - 3.0) / 0.9;
      const above = middle.add(n.uniformScale(9)).sub(f.uniformScale(2));
      point = lerp(b.add(n.uniformScale(0.6)), above, ease(s));
      pose = blendPose(POSE_PINCH, POSE_POINT, ease(Math.min(1, s * 1.5)));
      anchorIndex = s > 0.5;
      bridged = true;
      wobbleFrom = 3.0;
    } else {
      const s = Math.min(1, (t - 3.9) / 0.6);
      const above = middle.add(n.uniformScale(9)).sub(f.uniformScale(2));
      point = lerp(above, middle.add(n.uniformScale(0.4)), Math.sin(Math.PI * s));
      pose = blendPose(POSE_POINT, POSE_OPEN, ease(Math.max(0, (t - 4.6) / 0.6)));
      anchorIndex = true;
      bridged = true;
      wobbleFrom = t > 4.2 ? 4.2 : 3.0;
    }
    this.hand.setAlpha(alpha * this.presence);
    this.hand.place(pose, point, this.fingerDir(anchorIndex ? 55 : 45), this.palmDir(anchorIndex ? 55 : 45), anchorIndex, this.stage!.scale);
    const grabbing = t > 0.8 && t < 1.6;
    const landing = t > 2.6 && t < 3.4;
    if (grabbing || landing) this.marker.show(grabbing ? a : b, n, grabbing ? "surface" : "connect", "");
    else this.marker.hide();

    if (held) {
      this.tube(this.string, [a, held], taffyRadius, alpha * this.presence);
    } else if (bridged) {
      const age = t - wobbleFrom;
      const wobble = 1.6 * Math.sin(age * Math.PI * 2 * 6) * Math.exp(-age * 3);
      const points: vec3[] = [];
      for (let i = 0; i <= 24; i++) {
        const u = i / 24;
        points.push(bezier(a, sag, b, u).add(n.uniformScale(wobble * Math.sin(Math.PI * u))));
      }
      this.tube(this.string, points, bridgeRadius, alpha * this.presence);
    } else {
      this.string.hide();
    }
  }

  // Point one finger, trace a circle on the surface, lift, then tap the new drum.
  private playDrum(t: number): void {
    const { origin: c, n, f, r } = this.frame();
    const alpha = this.envelope(t, LOOP_SEC[2]);
    const onCircle = (angle: number) =>
      c.add(r.uniformScale(Math.cos(angle) * DRUM_RADIUS_CM)).add(f.uniformScale(Math.sin(angle) * DRUM_RADIUS_CM))
        .add(n.uniformScale(0.3));
    const sweep = Math.PI * 2 * 1.04;
    let tip: vec3;
    let pose: HandPose = POSE_POINT;
    let traced = 0;
    if (t < 0.8) {
      tip = lerp(onCircle(0).add(n.uniformScale(10)), onCircle(0), ease(t / 0.8));
      pose = blendPose(POSE_OPEN, POSE_POINT, ease(t / 0.8));
    } else if (t < 3.4) {
      traced = sweep * ease((t - 0.8) / 2.6);
      tip = onCircle(traced);
    } else if (t < 3.8) {
      traced = sweep;
      tip = lerp(onCircle(sweep), c.add(n.uniformScale(6)), ease((t - 3.4) / 0.4));
    } else {
      traced = sweep;
      this.playTaps(t - 3.8, false);
      return;
    }
    this.hand.setAlpha(alpha * this.presence);
    this.hand.place(pose, tip, this.fingerDir(55), this.palmDir(55), true, this.stage!.scale);
    this.marker.hide();
    if (traced > 0.05) {
      const points: vec3[] = [];
      const count = Math.max(2, Math.ceil(traced / sweep * 48));
      for (let i = 0; i <= count; i++) points.push(onCircle(traced * i / count));
      this.tube(this.drum, points, () => 0.22, alpha * this.presence * (t < 3.4 ? 0.8 : 1));
    } else {
      this.drum.hide();
    }
  }

  // Two taps on a drum outline at the stage; each contact flashes the rim.
  private playTaps(t: number, own = true): void {
    const { origin: c, n, f, r } = this.frame();
    const length = own ? TAP_LOOP_SEC : LOOP_SEC[2] - 3.8;
    const alpha = own ? this.envelope(t, length) : this.envelope(t + 3.8, LOOP_SEC[2]);
    const taps = [0.35, 0.95];
    let height = 6;
    let flash = 0;
    for (const at of taps) {
      const d = t - at;
      if (d > -0.18 && d < 0.18) height = Math.min(height, 0.3 + 5.7 * Math.pow(Math.abs(d) / 0.18, 1.6));
      if (d >= 0) flash = Math.max(flash, Math.exp(-d * 5));
    }
    const tip = c.add(n.uniformScale(height)).sub(f.uniformScale(1));
    this.hand.setAlpha(alpha * this.presence);
    this.hand.place(POSE_POINT, tip, this.fingerDir(55), this.palmDir(55), true, this.stage!.scale);
    this.marker.hide();
    const radius = DRUM_RADIUS_CM * (1 + 0.06 * flash);
    const points: vec3[] = [];
    for (let i = 0; i <= 48; i++) {
      const angle = (i / 48) * Math.PI * 2;
      points.push(c.add(r.uniformScale(Math.cos(angle) * radius)).add(f.uniformScale(Math.sin(angle) * radius))
        .add(n.uniformScale(0.3)));
    }
    this.tube(this.drum, points, () => 0.22 + 0.18 * flash, alpha * this.presence * (0.75 + 0.5 * flash));
  }

  // ---------- Helpers ----------

  // Stage axes pre-scaled, so offsets below can be written in life-size centimetres.
  private frame(): { origin: vec3; n: vec3; f: vec3; r: vec3 } {
    const { origin, normal, forward, scale } = this.stage!;
    const right = forward.cross(normal).normalize();
    return { origin, n: normal.uniformScale(scale), f: forward.uniformScale(scale), r: right.uniformScale(scale) };
  }

  private tube(tube: GhostTube, points: readonly vec3[], radius: (u: number, length: number) => number, alpha: number): void {
    const scale = this.stage!.scale;
    tube.set(points, (u, length) => radius(u, length / scale) * scale, alpha);
  }

  private envelope(t: number, length: number): number {
    return Math.min(1, t / 0.35, (length - t) / 0.5);
  }

  // Fingers run away from the viewer and a little to the left, as a right hand reaches in, tipped
  // down toward the surface by `tilt` degrees.
  private fingerDir(tilt: number): vec3 {
    const { normal: n, forward: f } = this.stage!;
    const yaw = HAND_YAW_DEG * Math.PI / 180;
    const ahead = f.uniformScale(Math.cos(yaw)).sub(f.cross(n).normalize().uniformScale(Math.sin(yaw)));
    const angle = tilt * Math.PI / 180;
    return ahead.uniformScale(Math.cos(angle)).sub(n.uniformScale(Math.sin(angle))).normalize();
  }

  private palmDir(tilt: number): vec3 {
    const down = this.stage!.normal.uniformScale(-1);
    const along = this.fingerDir(tilt);
    return down.sub(along.uniformScale(down.dot(along))).normalize();
  }
}

// A held taffy string: a thick foot on the surface that thins into string.
function taffyRadius(u: number, length: number): number {
  const foot = Math.min(1, (u * length) / 4);
  return 0.16 + 1.1 * Math.pow(1 - foot, 2);
}

function bridgeRadius(u: number, length: number): number {
  const foot = Math.min(1, (Math.min(u, 1 - u) * length) / 3);
  return 0.16 + 0.9 * Math.pow(1 - foot, 2);
}

function ease(t: number): number {
  const x = Math.max(0, Math.min(1, t));
  return x * x * (3 - 2 * x);
}

function lerp(a: vec3, b: vec3, t: number): vec3 {
  return a.add(b.sub(a).uniformScale(t));
}

function bezier(a: vec3, control: vec3, b: vec3, t: number): vec3 {
  return lerp(lerp(a, control, t), lerp(control, b, t), t);
}

// A glowing tube along a polyline, resampled to a fixed number of rings.
class GhostTube {
  private readonly object: SceneObject;
  private readonly builder: MeshBuilder;
  private readonly pass: Pass;

  constructor(parent: SceneObject, material: Material) {
    this.object = global.scene.createSceneObject("Ghost Tube");
    this.object.setParent(parent);
    this.builder = new MeshBuilder([
      { name: "position", components: 3 },
      { name: "normal", components: 3, normalized: true }
    ]);
    this.builder.topology = MeshTopology.Triangles;
    this.builder.indexType = MeshIndexType.UInt16;
    const columns = TUBE_SIDES + 1;
    this.builder.appendVerticesInterleaved(new Array<number>(TUBE_RINGS * columns * 6).fill(0));
    const indices: number[] = [];
    for (let i = 0; i < TUBE_RINGS - 1; i++) {
      for (let s = 0; s < TUBE_SIDES; s++) {
        const a = i * columns + s;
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
    visual.setRenderOrder(190);
    this.pass = clone.mainPass;
    this.object.enabled = false;
  }

  set(points: readonly vec3[], radius: (u: number, length: number) => number, alpha: number): void {
    if (points.length < 2 || alpha < 0.01) {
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
    const centres: vec3[] = [];
    let segment = 1;
    for (let i = 0; i < TUBE_RINGS; i++) {
      const d = (i / (TUBE_RINGS - 1)) * total;
      while (segment < points.length - 1 && lengths[segment] < d) segment++;
      const span = Math.max(1e-6, lengths[segment] - lengths[segment - 1]);
      centres.push(lerp(points[segment - 1], points[segment], (d - lengths[segment - 1]) / span));
    }
    let side = vec3.up();
    for (let i = 0; i < TUBE_RINGS; i++) {
      const tangent = centres[Math.min(TUBE_RINGS - 1, i + 1)].sub(centres[Math.max(0, i - 1)]).normalize();
      let across = side.sub(tangent.uniformScale(side.dot(tangent)));
      if (across.lengthSquared < 1e-4) across = vec3.right().sub(tangent.uniformScale(tangent.x));
      across = across.normalize();
      side = across;
      const other = tangent.cross(across);
      const u = i / (TUBE_RINGS - 1);
      const width = radius(u, total);
      for (let s = 0; s <= TUBE_SIDES; s++) {
        const angle = (s / TUBE_SIDES) * Math.PI * 2;
        const normal = across.uniformScale(Math.cos(angle)).add(other.uniformScale(Math.sin(angle)));
        const p = centres[i].add(normal.uniformScale(width));
        this.builder.setVertexInterleaved(i * (TUBE_SIDES + 1) + s, [p.x, p.y, p.z, normal.x, normal.y, normal.z]);
      }
    }
    this.builder.updateMesh();
    this.pass.baseColor = new vec4(0.85, 0.95, 1.0, Math.min(1, alpha) * 0.8);
    this.object.enabled = true;
  }

  hide(): void {
    this.object.enabled = false;
  }

  destroy(): void {
    this.object.destroy();
  }
}
