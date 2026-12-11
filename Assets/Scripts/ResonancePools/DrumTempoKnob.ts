// A halo bead on the far edge of a drum that works as its tempo knob. Pinch it and drag it
// clockwise along the rim: a trail of light grows behind it, thin and dim at low tempo and
// thicker and brighter toward high, and the drum keeps playing its last struck note at that tempo.
// Dragging it back to where it started stops the beat.
import type { Drum } from "./DrumManager";
import { GlowBead, GlowTube, glowLabel } from "../../Taffy/TaffyGlow";

const MIN_BPM = 50;
const MAX_BPM = 200;
// The first bit of travel is a dead zone so a light touch doesn't start a beat.
const DEAD_RAD = 0.14;
const MAX_SWEEP_RAD = Math.PI * 2 * 0.92;
const TRAIL_POINTS = 48;
const LABEL_LINGER_SEC = 1.4;
const LABEL_SIZE = 28;

export class DrumTempoKnob {
  private readonly root: SceneObject;
  private readonly bead: GlowBead;
  private readonly trail: GlowTube;
  private readonly track: GlowTube;
  private readonly labelObject: SceneObject;
  private readonly label: Text;
  // Rim angle (in the drum's surface coordinates) where the knob rests, and which way is "up".
  private readonly home: number;
  private readonly direction: number;
  private sweep = 0;
  private held = false;
  private hover = 0;
  private pulse = 0;
  private labelUntil = -1;
  private nextBeatAt = -1;

  constructor(parent: SceneObject, material: Material, private readonly drum: Drum, private readonly camera: SceneObject,
    private readonly color: vec3) {
    this.root = global.scene.createSceneObject(`Tempo knob ${drum.slot + 1}`);
    this.root.setParent(parent);
    this.root.layer = parent.layer;
    this.track = new GlowTube(this.root, material, TRAIL_POINTS, 6, 192);
    this.trail = new GlowTube(this.root, material, TRAIL_POINTS, 8, 193);
    this.bead = new GlowBead(this.root, material, 196);
    this.labelObject = global.scene.createSceneObject("Tempo");
    this.labelObject.setParent(this.root);
    this.label = this.labelObject.createComponent("Component.Text");
    this.label.depthTest = false;
    this.label.size = LABEL_SIZE;
    this.label.horizontalAlignment = HorizontalAlignment.Center;
    this.label.verticalAlignment = VerticalAlignment.Bottom;
    this.label.textFill.color = new vec4(1, 1, 1, 0.95);
    glowLabel(this.label, color);
    this.labelObject.enabled = false;

    // Rest on the edge furthest from the viewer; "up" is the way that starts toward their right.
    const plane = drum.plane!;
    const eye = plane.local(camera.getTransform().getWorldPosition());
    const away = Math.atan2(drum.center.z - eye.z, drum.center.x - eye.x);
    this.home = away;
    const tangent = plane.world({ x: -Math.sin(away), y: 0, z: Math.cos(away) }).sub(plane.world({ x: 0, y: 0, z: 0 }));
    const look = plane.world({ x: Math.cos(away), y: 0, z: Math.sin(away) }).sub(plane.world({ x: 0, y: 0, z: 0 }));
    const right = look.cross(plane.normal);
    this.direction = tangent.dot(right) >= 0 ? 1 : -1;
  }

  get bpm(): number {
    if (this.sweep < DEAD_RAD) return 0;
    return Math.round(MIN_BPM + (MAX_BPM - MIN_BPM) * (this.sweep - DEAD_RAD) / (MAX_SWEEP_RAD - DEAD_RAD));
  }

  get isHeld(): boolean {
    return this.held;
  }

  get centre(): vec3 {
    return this.pointAt(this.sweep, this.beadHeight());
  }

  get reach(): number {
    return this.beadRadius() * 2.6;
  }

  setHover(on: boolean): void {
    if (on) this.labelUntil = Math.max(this.labelUntil, getTime() + 0.2);
    this.hover = on ? 1 : 0;
  }

  grab(): void {
    this.held = true;
  }

  release(): void {
    this.held = false;
    this.labelUntil = getTime() + LABEL_LINGER_SEC;
  }

  // Follows a hand or mouse point around the rim; the sweep can't wrap past its ends.
  dragTo(point: vec3): void {
    const local = this.drum.plane!.local(point);
    const target = Math.atan2(local.z - this.drum.center.z, local.x - this.drum.center.x);
    const current = this.home + this.direction * this.sweep;
    let delta = target - current;
    while (delta > Math.PI) delta -= Math.PI * 2;
    while (delta < -Math.PI) delta += Math.PI * 2;
    const before = this.bpm;
    this.sweep = Math.max(0, Math.min(MAX_SWEEP_RAD, this.sweep + this.direction * delta));
    if (before === 0 && this.bpm > 0) this.nextBeatAt = getTime();
    this.labelUntil = getTime() + LABEL_LINGER_SEC;
  }

  // True when a beat is due this frame.
  update(dt: number): boolean {
    const now = getTime();
    const bpm = this.bpm;
    let beat = false;
    if (bpm > 0) {
      const interval = 60 / bpm;
      if (this.nextBeatAt < 0 || now - this.nextBeatAt > interval) this.nextBeatAt = now;
      if (now >= this.nextBeatAt) {
        beat = true;
        this.nextBeatAt += interval;
        this.pulse = 1;
      }
    } else {
      this.nextBeatAt = -1;
    }
    this.pulse *= Math.exp(-dt / 0.18);
    this.draw(now);
    return beat;
  }

  destroy(): void {
    this.root.destroy();
  }

  private beadRadius(): number {
    return Math.max(0.75, Math.min(1.3, this.drum.radius * 0.1));
  }

  private beadHeight(): number {
    return this.beadRadius() + 0.25;
  }

  private ringRadius(): number {
    return this.drum.radius + this.beadRadius() * 0.7;
  }

  private pointAt(sweep: number, height: number): vec3 {
    const angle = this.home + this.direction * sweep;
    const r = this.ringRadius();
    return this.drum.plane!.world({
      x: this.drum.center.x + Math.cos(angle) * r, y: height, z: this.drum.center.z + Math.sin(angle) * r
    });
  }

  private draw(now: number): void {
    const level = this.sweep / MAX_SWEEP_RAD;
    const active = this.held ? 1 : this.hover;
    const radius = this.beadRadius() * (1 + 0.12 * active + 0.18 * this.pulse);
    const breathe = 0.85 + 0.15 * Math.sin(now * 2.4 + this.drum.slot);
    this.bead.set(this.centre, radius, this.color, (0.75 + 0.35 * active + 0.6 * this.pulse) * breathe, 1 + this.pulse);

    // Faint full path while handled, so it's clear the bead travels around the rim.
    if (active > 0.01) {
      const path: vec3[] = [];
      for (let i = 0; i < TRAIL_POINTS; i++) path.push(this.pointAt((i / (TRAIL_POINTS - 1)) * MAX_SWEEP_RAD, 0.2));
      this.track.set(path, () => 0.05, this.color, 0.35 * active);
    } else {
      this.track.hide();
    }
    if (this.sweep > 0.03) {
      const points: vec3[] = [];
      for (let i = 0; i < TRAIL_POINTS; i++) points.push(this.pointAt((i / (TRAIL_POINTS - 1)) * this.sweep, 0.25));
      const reached = this.sweep / MAX_SWEEP_RAD;
      this.trail.set(points, u => 0.1 + 0.28 * u * reached, this.color, 0.8 + 0.7 * level + 0.5 * this.pulse);
    } else {
      this.trail.hide();
    }

    const showLabel = now < this.labelUntil || this.held;
    this.labelObject.enabled = showLabel;
    if (!showLabel) return;
    const bpm = this.bpm;
    this.label.text = bpm > 0 ? `${bpm} BPM` : this.held ? "Drag along the rim" : "Tempo";
    const position = this.centre.add(this.drum.plane!.normal.uniformScale(this.beadRadius() * 6.5));
    const t = this.labelObject.getTransform();
    t.setWorldPosition(position);
    const toCamera = this.camera.getTransform().getWorldPosition().sub(position);
    if (toCamera.lengthSquared > 1e-6) t.setWorldRotation(quat.lookAt(toCamera.normalize(), vec3.up()));
  }
}
