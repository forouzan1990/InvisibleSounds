import { recognizeCircle } from "./CircleRecognition";
import type { DrawnCircle, SurfacePoint } from "./CircleRecognition";
import { MAX_DRUMS } from "./DrumManager";
import type { DrumHit, DrumManager } from "./DrumManager";
import { SurfacePlane } from "./SurfacePlane";
import type { WorldSurfaceQuery } from "../WorldSurfaceQuery";

type SurfaceQuery = Pick<WorldSurfaceQuery, "setActive" | "update" | "fresh">;
export type PoolHand = { tip: vec3; middlePinchCm: number; indexPinching: boolean };
type HandState = {
  previous: vec3 | null;
  armed: boolean[];
  struckSlot: number;
  drawHeld: boolean;
  opened: boolean;
  reserved: boolean;
};
type Drawing = { owner: number; plane: SurfacePlane | null; points: SurfacePoint[] };

const CONTACT_CM = 0.45;
const WITHDRAW_CM = 2.8;
const APPROACH_CM_PER_SEC = 18;
const STRONG_CM_PER_SEC = 65;
const START_DEPTH_CM = 9;
const DRAW_DEPTH_CM = 14;
const RESET_HOLD_SEC = 0.8;

export class SpatialDrumHands {
  private readonly hands: HandState[] = Array.from({ length: 2 }, () => ({
    previous: null, armed: new Array<boolean>(MAX_DRUMS).fill(false), struckSlot: -1,
    drawHeld: false, opened: false, reserved: false
  }));
  private drawing: Drawing | null = null;
  private bothHeldAt = -1;

  constructor(
    private readonly query: SurfaceQuery,
    private readonly drums: DrumManager,
    private readonly showTrail: (points: readonly SurfacePoint[], plane?: SurfacePlane) => void,
    private readonly place: (circle: DrawnCircle, plane: SurfacePlane) => void,
    private readonly strike: (hit: DrumHit, strong: boolean) => void,
    private readonly reset: () => void
  ) {}

  public usesHand(side: "left" | "right"): boolean {
    return this.hands[side === "left" ? 0 : 1].reserved;
  }

  public isDrawingWith(side: "left" | "right"): boolean {
    const index = side === "left" ? 0 : 1;
    return this.hands[index].drawHeld || this.drawing?.owner === index;
  }

  public update(left: PoolHand | null, right: PoolHand | null, eye: vec3, now: number, dt: number): void {
    this.prepareHand(this.hands[0], left);
    this.prepareHand(this.hands[1], right);
    const leftHeld = this.hands[0].drawHeld;
    const rightHeld = this.hands[1].drawHeld;

    if (leftHeld && rightHeld) {
      if (this.bothHeldAt < 0) {
        this.bothHeldAt = now;
        this.cancelDrawing();
        for (const hand of this.hands) this.clearStrike(hand);
      }
      if (now - this.bothHeldAt >= RESET_HOLD_SEC) this.reset();
      return;
    }
    if (this.bothHeldAt >= 0) {
      if (leftHeld || rightHeld) return;
      this.bothHeldAt = -1;
    }

    if (!this.drawing && (leftHeld || rightHeld)) {
      this.drawing = { owner: leftHeld ? 0 : 1, plane: null, points: [] };
      this.query.setActive(true);
    }
    if (this.drawing) {
      const owner = this.drawing.owner;
      this.advanceDrawing(this.drawing, owner === 0 ? left : right, eye, now);
      this.hands[owner].reserved = true;
    }
    this.trackStrike(this.hands[0], left, dt);
    this.trackStrike(this.hands[1], right, dt);
  }

  public cancelInput(): void {
    this.cancelDrawing();
    this.bothHeldAt = -1;
    for (const hand of this.hands) this.prepareHand(hand, null);
  }

  private prepareHand(state: HandState, hand: PoolHand | null): void {
    if (!hand || hand.indexPinching) {
      state.opened = false;
      state.drawHeld = false;
      state.reserved = false;
      this.clearStrike(state);
      return;
    }
    if (hand.middlePinchCm >= 3.2) state.opened = true;
    state.drawHeld = state.opened && hand.middlePinchCm <= (state.drawHeld ? 3.1 : 2.2);
    state.reserved = state.drawHeld;
  }

  private advanceDrawing(drawing: Drawing, hand: PoolHand | null, eye: vec3, now: number): void {
    if (!hand || hand.indexPinching) {
      this.cancelDrawing();
      return;
    }
    const held = this.hands[drawing.owner].drawHeld;
    if (!drawing.plane) {
      if (!held) {
        this.cancelDrawing();
        return;
      }
      const direction = hand.tip.sub(eye);
      if (direction.lengthSquared < 0.001) return;
      this.query.update(hand.tip.add(direction.normalize().uniformScale(1.5)), direction, now);
      const hit = this.query.fresh(now);
      if (!hit) return;
      const plane = new SurfacePlane(hit);
      if (Math.abs(plane.local(hand.tip).y) > START_DEPTH_CM) return;
      drawing.plane = plane;
      this.query.setActive(false);
    }

    const point = drawing.plane.local(hand.tip);
    if (Math.abs(point.y) > DRAW_DEPTH_CM || drawing.points.length >= 512) {
      // Require reopening before another stroke after an invalid path.
      this.hands[drawing.owner].opened = false;
      this.cancelDrawing();
      return;
    }
    const last = drawing.points[drawing.points.length - 1];
    if (!last || Math.hypot(last.x - point.x, last.z - point.z) >= 0.45) {
      drawing.points.push({ x: point.x, y: 0, z: point.z });
    }
    if (held) {
      this.showTrail(drawing.points, drawing.plane);
    } else {
      const circle = recognizeCircle(drawing.points);
      if (circle) this.place(circle, drawing.plane);
      else if (drawing.points.length > 1) print("[Resonance Pools] rejected incomplete spatial circle");
      this.cancelDrawing();
    }
  }

  private cancelDrawing(): void {
    if (this.drawing) this.showTrail([]);
    this.drawing = null;
    this.query.setActive(false);
  }

  private clearStrike(state: HandState): void {
    state.previous = null;
    state.armed.fill(false);
    state.struckSlot = -1;
  }

  private trackStrike(state: HandState, hand: PoolHand | null, dt: number): void {
    if (!hand || hand.indexPinching || state.reserved) {
      this.clearStrike(state);
      return;
    }
    const previous = state.previous;
    state.previous = hand.tip;
    const continuous = previous && dt > 0 && dt < 0.12 && previous.distance(hand.tip) < 18;
    if (!continuous) {
      state.armed.fill(false);
      state.struckSlot = -1;
    }
    let bestHit: DrumHit | null = null;
    let firstCrossing = Infinity;
    let strong = false;
    for (const drum of this.drums.all) {
      if (!drum.plane) continue;
      const point = drum.plane.local(hand.tip);
      const radius = Math.hypot(point.x - drum.center.x, point.z - drum.center.z);
      if (state.struckSlot === drum.slot) {
        if (radius > drum.radius + 1.5 || point.y >= WITHDRAW_CM || point.y < -3) state.struckSlot = -1;
        else state.reserved = true;
      }
      if (point.y >= WITHDRAW_CM) state.armed[drum.slot] = true;
      if (!continuous || !state.armed[drum.slot] || point.y > WITHDRAW_CM + 1 || point.y < -3) continue;
      const from = drum.plane.local(previous);
      if (from.y <= CONTACT_CM) continue;
      const speed = (from.y - point.y) / dt;
      if (speed < APPROACH_CM_PER_SEC) continue;
      if (point.y > CONTACT_CM) {
        if (radius <= drum.radius) state.reserved = true;
        continue;
      }
      const fraction = (from.y - CONTACT_CM) / (from.y - point.y);
      if (fraction >= firstCrossing) continue;
      const hit = this.drums.hitDrum(drum, {
        x: from.x + (point.x - from.x) * fraction,
        y: 0,
        z: from.z + (point.z - from.z) * fraction
      });
      if (!hit) continue;
      bestHit = hit;
      strong = speed >= STRONG_CM_PER_SEC;
      firstCrossing = fraction;
    }
    if (bestHit) {
      state.armed[bestHit.drum.slot] = false;
      state.struckSlot = bestHit.drum.slot;
      state.reserved = true;
      this.strike(bestHit, strong);
    }
  }
}
