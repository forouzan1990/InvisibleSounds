// A palm-up menu on the left hand, like the system hand menu: turn the left palm toward you and a
// button floats well past each of the index, middle and ring fingertips, far enough from the skin
// that the right index finger can press it without brushing the hand. In the editor the same
// buttons stand at the left edge of the view and are clicked.
import type TrackedHand from "InteractionKit.lspkg/Providers/HandInputData/TrackedHand";
import type { Keypoint } from "InteractionKit.lspkg/Providers/HandInputData/Keypoint";
import { TaffyButton } from "./TaffyButton";

export type MenuItem = { label: () => string; action: () => void };

// Buttons sit this far beyond the fingertips, a touch toward the viewer, and at least SPACING apart.
const BEYOND_TIP_CM = 5;
const TOWARD_VIEW_CM = 1;
const SPACING_CM = 3.9;
const BUTTON_RADIUS_CM = 1.4;
const SHOW_AFTER_SEC = 0.25;
const HIDE_AFTER_SEC = 0.3;
const FOLLOW_RATE = 18;
const FADE_RATE = 7;
// Editor layout, as screen positions on a plane this far from the camera.
const EDITOR_DEPTH_CM = 40;
const EDITOR_RADIUS_CM = 1.1;

export class TaffyHandMenu {
  private readonly buttons: TaffyButton[];
  private readonly smoothed: (vec3 | null)[];
  private facingSince = -1;
  private awaySince = -1;
  private open = false;
  private visibility = 0;
  private hovered = -1;

  constructor(parent: SceneObject, material: Material, private readonly camera: SceneObject, private readonly items: MenuItem[],
    private readonly editor: boolean) {
    this.buttons = items.map(item => new TaffyButton(parent, material, camera, item.label()));
    this.smoothed = items.map(() => null);
  }

  get isOpen(): boolean {
    return this.visibility > 0.5;
  }

  // Device: `left` carries the menu, `pressers` are the fingertips allowed to press it.
  updateHand(left: TrackedHand | null, pressers: readonly vec3[], dt: number): void {
    const now = getTime();
    const facing = !!left && left.isTracked() && left.isFacingCamera() && this.fingersOpen(left);
    if (facing) {
      this.awaySince = -1;
      if (this.facingSince < 0) this.facingSince = now;
      if (now - this.facingSince > SHOW_AFTER_SEC) this.open = true;
    } else {
      this.facingSince = -1;
      if (this.awaySince < 0) this.awaySince = now;
      if (now - this.awaySince > HIDE_AFTER_SEC) this.open = false;
    }
    this.visibility += ((this.open ? 1 : 0) - this.visibility) * Math.min(1, dt * FADE_RATE);
    if (!left || !left.isTracked() || this.visibility < 0.02) {
      this.buttons.forEach((button, i) => {
        button.hide();
        if (!this.open) this.smoothed[i] = null;
      });
      return;
    }
    const targets = this.fingertipSlots(left);
    this.buttons.forEach((button, i) => {
      const previous = this.smoothed[i];
      const position = previous ? vec3.lerp(previous, targets[i], Math.min(1, dt * FOLLOW_RATE)) : targets[i];
      this.smoothed[i] = position;
      button.text = this.items[i].label();
      button.show(position, BUTTON_RADIUS_CM, this.visibility);
      if (button.poke(pressers, dt)) this.trigger(i);
    });
  }

  // Editor: a column at the left of the view.
  updateEditor(dt: number): void {
    const camera = this.camera.getComponent("Component.Camera");
    if (!camera) return;
    this.visibility += (1 - this.visibility) * Math.min(1, dt * FADE_RATE);
    this.buttons.forEach((button, i) => {
      const position = camera.screenSpaceToWorldSpace(new vec2(0.08, 0.36 + i * 0.13), EDITOR_DEPTH_CM);
      button.text = this.items[i].label();
      button.setHover(i === this.hovered);
      button.show(position, EDITOR_RADIUS_CM, this.visibility);
    });
  }

  hover(origin: vec3, direction: vec3): boolean {
    this.hovered = this.buttons.findIndex(button => button.rayHits(origin, direction));
    return this.hovered >= 0;
  }

  click(origin: vec3, direction: vec3): boolean {
    const index = this.buttons.findIndex(button => button.rayHits(origin, direction));
    if (index < 0) return false;
    if (this.buttons[index].press()) this.trigger(index);
    return true;
  }

  destroy(): void {
    for (const button of this.buttons) button.destroy();
  }

  private trigger(index: number): void {
    print(`[TaffyPull] Menu: ${this.items[index].label().replace("\n", " ")}`);
    this.items[index].action();
  }

  // A flat open hand: the palm menu shouldn't pop up while the left hand is pinching or pulling.
  private fingersOpen(hand: TrackedHand): boolean {
    if (hand.isPinching()) return false;
    const straight = (tip: Keypoint, mid: Keypoint, knuckle: Keypoint) =>
      tip.position.sub(mid.position).normalize().dot(mid.position.sub(knuckle.position).normalize());
    return straight(hand.indexTip, hand.indexMidJoint, hand.indexKnuckle) > 0.6
      && straight(hand.middleTip, hand.middleMidJoint, hand.middleKnuckle) > 0.6;
  }

  private fingertipSlots(hand: TrackedHand): vec3[] {
    const fingers: [Keypoint, Keypoint][] = [
      [hand.indexTip, hand.indexKnuckle], [hand.middleTip, hand.middleKnuckle], [hand.ringTip, hand.ringKnuckle]
    ];
    const eye = this.camera.getTransform().getWorldPosition();
    const slots = fingers.map(([tip, knuckle]) => {
      const along = tip.position.sub(knuckle.position);
      const dir = along.lengthSquared > 1e-4 ? along.normalize() : vec3.up();
      const base = tip.position.add(dir.uniformScale(BEYOND_TIP_CM));
      const toEye = eye.sub(base);
      return toEye.lengthSquared > 1e-4 ? base.add(toEye.normalize().uniformScale(TOWARD_VIEW_CM)) : base;
    });
    // Fingertips sit closer together than buttons can; fan them out across the hand.
    const across = hand.indexKnuckle.position.sub(hand.pinkyKnuckle.position);
    if (across.lengthSquared < 1e-4) return slots;
    const side = across.normalize();
    const centre = slots[1].dot(side);
    return slots.map((slot, i) => slot.add(side.uniformScale(centre + (1 - i) * SPACING_CM - slot.dot(side))));
  }
}
