// A round glowing button in the air: a ring of light with a soft core and a short label.
// A fingertip presses it by pushing into it after approaching from outside, so a finger that
// was already resting there never triggers it; a mouse ray clicks it in the editor.
import { GlowSphere, GlowTube, glowLabel } from "./TaffyGlow";

const RING_POINTS = 33;
// The tip must come from beyond ARM_RANGE and reach PRESS_RANGE (both × radius) to press.
const ARM_RANGE = 1.9;
const PRESS_RANGE = 0.85;
const HOVER_RANGE = 3;
const COOLDOWN_SEC = 0.6;
const LABEL_SIZE = 26;
// A two-line label at LABEL_SIZE fits a ring this big; labels scale with the ring.
const LABEL_FIT_RADIUS_CM = 1.1;

export class TaffyButton {
  private readonly root: SceneObject;
  private readonly ring: GlowTube;
  private readonly core: GlowSphere;
  private readonly labelObject: SceneObject;
  private readonly label: Text;
  private position = vec3.zero();
  private facing = vec3.back();
  private radius = 1;
  private armed = false;
  private hover = 0;
  private flash = 0;
  private visible = 0;
  private pressedAt = -Infinity;

  constructor(parent: SceneObject, material: Material, private readonly camera: SceneObject, text: string,
    private readonly color = new vec3(0.45, 0.9, 1.0)) {
    this.root = global.scene.createSceneObject(`Button ${text}`);
    this.root.setParent(parent);
    this.ring = new GlowTube(this.root, material, RING_POINTS, 6, 210);
    this.core = new GlowSphere(this.root, material, 209);
    this.labelObject = global.scene.createSceneObject("Label");
    this.labelObject.setParent(this.root);
    this.label = this.labelObject.createComponent("Component.Text");
    this.label.depthTest = false;
    this.label.horizontalAlignment = HorizontalAlignment.Center;
    this.label.verticalAlignment = VerticalAlignment.Center;
    this.label.size = LABEL_SIZE;
    this.label.textFill.color = new vec4(1, 1, 1, 0.95);
    glowLabel(this.label, color);
    this.label.text = text;
    this.root.enabled = false;
  }

  set text(value: string) {
    this.label.text = value;
  }

  get centre(): vec3 {
    return this.position;
  }

  // Places the button this frame; `visibility` 0..1 fades it in and out.
  show(position: vec3, radius: number, visibility = 1): void {
    this.position = position;
    this.radius = radius;
    this.visible = visibility;
    const toCamera = this.camera.getTransform().getWorldPosition().sub(position);
    this.facing = toCamera.lengthSquared > 1e-6 ? toCamera.normalize() : vec3.back();
    if (visibility < 0.02) {
      this.root.enabled = false;
      this.armed = false;
      return;
    }
    this.root.enabled = true;
    this.draw();
  }

  hide(): void {
    this.visible = 0;
    this.armed = false;
    this.hover = 0;
    this.root.enabled = false;
  }

  // Feeds fingertip positions; returns true on the frame the button is pressed.
  poke(tips: readonly vec3[], dt: number): boolean {
    if (this.visible < 0.6) {
      this.armed = false;
      return false;
    }
    let nearest = Infinity;
    for (const tip of tips) nearest = Math.min(nearest, tip.distance(this.position));
    const target = nearest < this.radius * HOVER_RANGE ? 1 - Math.max(0, nearest - this.radius) / (this.radius * (HOVER_RANGE - 1)) : 0;
    this.hover += (Math.max(0, Math.min(1, target)) - this.hover) * Math.min(1, dt * 12);
    if (nearest > this.radius * ARM_RANGE) this.armed = true;
    if (!this.armed || nearest > this.radius * PRESS_RANGE) return false;
    return this.press();
  }

  // Editor: hover and click with the mouse ray.
  rayHits(origin: vec3, direction: vec3): boolean {
    if (this.visible < 0.6) return false;
    const along = this.position.sub(origin).dot(direction);
    if (along < 0) return false;
    return origin.add(direction.uniformScale(along)).distance(this.position) <= this.radius * 1.35;
  }

  setHover(on: boolean): void {
    this.hover = on ? 1 : 0;
  }

  press(): boolean {
    const now = getTime();
    if (now - this.pressedAt < COOLDOWN_SEC) return false;
    this.pressedAt = now;
    this.armed = false;
    this.flash = 1;
    return true;
  }

  destroy(): void {
    this.root.destroy();
  }

  private draw(): void {
    this.flash *= Math.exp(-getDeltaTime() / 0.25);
    const up = vec3.up().sub(this.facing.uniformScale(this.facing.dot(vec3.up())));
    const u = up.lengthSquared > 1e-4 ? up.normalize() : vec3.forward();
    const v = this.facing.cross(u).normalize();
    // Pushed in a little while pressed, like a real key.
    const press = this.flash * 0.25;
    const size = this.radius * (1 + 0.12 * this.hover - press * 0.4);
    const ring: vec3[] = [];
    for (let i = 0; i < RING_POINTS; i++) {
      const a = (i / (RING_POINTS - 1)) * Math.PI * 2;
      ring.push(this.position.add(u.uniformScale(Math.cos(a) * size)).add(v.uniformScale(Math.sin(a) * size)));
    }
    const alpha = this.visible;
    const light = vec3.lerp(this.color, vec3.one(), 0.35 * this.hover + 0.5 * this.flash);
    this.ring.set(ring, () => this.radius * (0.09 + 0.04 * this.hover), light, alpha * (0.9 + 0.6 * this.hover + this.flash));
    this.core.set(this.position, size * 0.62, light, alpha * (0.35 + 0.45 * this.hover + 0.9 * this.flash));
    // The label sits inside the ring, just in front of the glowing core.
    const t = this.labelObject.getTransform();
    t.setWorldPosition(this.position.add(this.facing.uniformScale(this.radius * 0.7)));
    t.setWorldRotation(quat.lookAt(this.facing, u));
    t.setWorldScale(vec3.one().uniformScale(this.radius / LABEL_FIT_RADIUS_CM));
    this.label.textFill.color = new vec4(1, 1, 1, 0.95 * alpha);
    this.labelObject.enabled = this.label.text.length > 0;
  }
}
