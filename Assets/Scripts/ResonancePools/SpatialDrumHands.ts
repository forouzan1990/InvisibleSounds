import { recognizeCircle } from "./CircleRecognition";
import type { DrawnCircle, SurfacePoint } from "./CircleRecognition";
import { MAX_DRUMS } from "./DrumManager";
import type { DrumHit, DrumManager } from "./DrumManager";
import { SurfacePlane } from "./SurfacePlane";
import type { WorldSurfaceQuery } from "../WorldSurfaceQuery";

type SurfaceQuery = Pick<WorldSurfaceQuery, "setActive" | "update" | "fresh">;
/** `pointing`: index straight, other fingers curled — the hand is holding an imaginary pen. */
export type PoolHand = { tip: vec3; pointing: boolean; indexPinching: boolean };
type HandState = {
  previous: vec3 | null;
  armed: boolean[];
  struckSlot: number;
  reserved: boolean;
};
type Drawing = { owner: number; plane: SurfacePlane | null; points: SurfacePoint[] };

const CONTACT_CM = 0.45;
const WITHDRAW_CM = 2.8;
const APPROACH_CM_PER_SEC = 18;
const STRONG_CM_PER_SEC = 65;
// The pen touches down when the fingertip is this close to a surface, and lifts above PEN_UP_CM.
const PEN_DOWN_CM = 3;
const PEN_UP_CM = 5;
const MIN_TRAIL_POINTS = 3;

export class SpatialDrumHands {
  private readonly hands: HandState[] = Array.from({ length: 2 }, () => ({
    previous: null, armed: new Array<boolean>(MAX_DRUMS).fill(false), struckSlot: -1, reserved: false
  }));
  private drawing: Drawing | null = null;

  constructor(
    private readonly query: SurfaceQuery,
    private readonly drums: DrumManager,
    private readonly showTrail: (points: readonly SurfacePoint[], plane?: SurfacePlane) => void,
    private readonly place: (circle: DrawnCircle, plane: SurfacePlane) => void,
    private readonly strike: (hit: DrumHit, strong: boolean) => void
  ) {}

  public usesHand(side: "left" | "right"): boolean {
    return this.hands[side === "left" ? 0 : 1].reserved;
  }

  public isDrawingWith(side: "left" | "right"): boolean {
    const index = side === "left" ? 0 : 1;
    return this.drawing?.owner === index && this.drawing.plane !== null;
  }

  public update(left: PoolHand | null, right: PoolHand | null, eye: vec3, now: number, dt: number): void {
    const hands = [left, right];
    for (const state of this.hands) state.reserved = false;

    if (!this.drawing) {
      const owner = hands.findIndex(hand => hand !== null && hand.pointing && !hand.indexPinching);
      if (owner >= 0) {
        this.drawing = { owner, plane: null, points: [] };
        this.query.setActive(true);
      }
    }
    if (this.drawing) {
      const owner = this.drawing.owner;
      this.advanceDrawing(this.drawing, hands[owner], eye, now);
      // Only a pen that has touched down owns the hand; a hovering point can still poke strings.
      if (this.drawing?.plane) this.hands[owner].reserved = true;
    }
    this.trackStrike(this.hands[0], left, dt);
    this.trackStrike(this.hands[1], right, dt);
  }

  public cancelInput(): void {
    this.cancelDrawing();
    for (const hand of this.hands) {
      hand.reserved = false;
      this.clearStrike(hand);
    }
  }

  private advanceDrawing(drawing: Drawing, hand: PoolHand | null, eye: vec3, now: number): void {
    const pointing = !!hand && hand.pointing && !hand.indexPinching;
    if (!drawing.plane) {
      if (!pointing) {
        this.cancelDrawing();
        return;
      }
      const direction = hand!.tip.sub(eye);
      if (direction.lengthSquared < 0.001) return;
      this.query.update(hand!.tip.sub(direction.normalize().uniformScale(6)), direction, now);
      const hit = this.query.fresh(now);
      if (!hit) return;
      const plane = new SurfacePlane(hit);
      const tip = plane.local(hand!.tip);
      if (Math.abs(tip.y) > PEN_DOWN_CM || this.overDrum(hand!.tip)) return;
      drawing.plane = plane;
      drawing.points.push({ x: tip.x, y: 0, z: tip.z });
      this.query.setActive(false);
      return;
    }

    const point = pointing ? drawing.plane.local(hand!.tip) : null;
    if (!point || point.y > PEN_UP_CM || point.y < -PEN_UP_CM || drawing.points.length >= 512) {
      // Pen up: a closed loop becomes a drum; a short scribble just fades.
      const circle = recognizeCircle(drawing.points);
      if (circle) this.place(circle, drawing.plane);
      else if (drawing.points.length > MIN_TRAIL_POINTS) print("[Resonance Pools] rejected incomplete spatial circle");
      this.cancelDrawing();
      return;
    }
    const last = drawing.points[drawing.points.length - 1];
    if (Math.hypot(last.x - point.x, last.z - point.z) >= 0.45) drawing.points.push({ x: point.x, y: 0, z: point.z });
    if (drawing.points.length >= MIN_TRAIL_POINTS) this.showTrail(drawing.points, drawing.plane);
  }

  private overDrum(tip: vec3): boolean {
    for (const drum of this.drums.all) {
      if (!drum.plane) continue;
      const local = drum.plane.local(tip);
      if (Math.abs(local.y) < PEN_UP_CM && Math.hypot(local.x - drum.center.x, local.z - drum.center.z) < drum.radius * 1.1) {
        return true;
      }
    }
    return false;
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
