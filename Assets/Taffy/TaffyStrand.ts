import type { MaterialPreset } from "../Scripts/ModalSynthEngine";
import { SKIRT_SCALE, StrandEnd, SurfacePatch, TaffyGeometry, TaffyShape } from "./TaffyGeometry";
import { SurfaceView, TaffyRipple } from "./TaffyRipple";

// Shifts a patch's UVs into one half of a side-by-side atlas (u0..u0+span).
function remapPatchUVs(patch: SurfacePatch, u0: number, span: number): SurfacePatch {
  const map = (uv: vec2) => new vec2(u0 + uv.x * span, uv.y);
  const inner = patch.uvAt;
  return {
    centre: map(patch.centre),
    e1: patch.e1,
    e2: patch.e2,
    a1: patch.a1.uniformScale(span),
    a2: patch.a2.uniformScale(span),
    uvAt: inner
      ? (world) => {
          const uv = inner(world);
          return uv ? map(uv) : null;
        }
      : undefined
  };
}

export type StrandPhase = "held" | "attached" | "retract" | "gone";

export type StrandTuning = {
  rings: number;
  segments: number;
  baseRadiusCm: number;
  tipRadiusCm: number;
  coneLengthCm: number;
  maxPullCm: number;
  springStiffness: number;
  springDamping: number;
  lag: number;
  twangHz: number;
};

// Multipliers on the inspector tuning; decay is the vibration's exponential rate per second.
export type MaterialFeel = {
  twangHz: number; decay: number; amplitude: number;
  stiffness: number; damping: number; lag: number; thickness: number;
};
export const MATERIAL_FEEL: Record<MaterialPreset, MaterialFeel> = {
  WOOD: { twangHz: 1, decay: 3.2, amplitude: 1, stiffness: 1, damping: 1, lag: 1, thickness: 1 },
  GLASS: { twangHz: 1.6, decay: 2, amplitude: 0.7, stiffness: 1.3, damping: 0.8, lag: 0.6, thickness: 0.8 },
  METAL: { twangHz: 2, decay: 1.2, amplitude: 0.6, stiffness: 1.6, damping: 0.6, lag: 0.4, thickness: 0.7 },
  FABRIC: { twangHz: 0.45, decay: 7, amplitude: 1.5, stiffness: 0.5, damping: 1.6, lag: 1.6, thickness: 1.3 },
  PLASTIC: { twangHz: 1.2, decay: 4.5, amplitude: 0.9, stiffness: 1.1, damping: 1.1, lag: 0.9, thickness: 1 }
};

type Pluck = { at: number; p: number; amplitude: number; side: vec3 };

export type StringHit = { p: number; distance: number; point: vec3 };

const MODES = 4;
const MAX_PLUCKS = 4;
const MAX_BEND_CM = 7;
// Speed of the visible pulse that runs from a pluck to each anchored surface.
const PULSE_SPEED_CM_PER_SEC = 110;
const PULSE_WIDTH = 0.06; // fraction of the string length

type RippleHit = { at: number; atStart: boolean; strength: number };

// One taffy string: pulled out of a surface by a hand, optionally connected to a second
// surface, and playable by poking or pinch-plucking anywhere along its length.
export class TaffyStrand {
  readonly object: SceneObject;
  readonly geometry: TaffyGeometry;
  private readonly visual: RenderMeshVisual;
  private readonly pass: Pass;

  phase: StrandPhase = "held";
  material: MaterialPreset = "WOOD";
  materialDetected = false;
  // Start-surface light colour; endColor is the second surface once connected.
  color = new vec3(0, 0.94, 1);
  endColor = new vec3(0, 0.94, 1);
  lastPluckP = 0.5;
  lastPluckSide = vec3.up();

  start: StrandEnd;
  end: StrandEnd | null = null;
  private tip: vec3;
  private tipTarget: vec3;
  private tipVelocity = vec3.zero();
  private thickness = 1;
  private tension = 1;
  private energy = 1;

  private readonly targets: vec3[] = [];
  private readonly previousTargets: vec3[] = [];
  private readonly offsets: vec3[] = [];
  private readonly offsetVelocities: vec3[] = [];
  private readonly centres: vec3[] = [];
  private readonly plucks: Pluck[] = [];
  private bend: { p: number; target: vec3 } | null = null;
  private resetTrail = false;
  private texture: Texture | null;
  private startTexture: Texture | null;
  private startRipple: TaffyRipple | null = null;
  private endRipple: TaffyRipple | null = null;
  private readonly rippleHits: RippleHit[] = [];

  constructor(
    parent: SceneObject,
    private readonly baseMaterial: Material,
    private readonly tuning: StrandTuning,
    start: StrandEnd,
    texture: Texture | null,
    private readonly surfaceView: SurfaceView | null = null,
    private readonly rippleMaterial: Material | null = null
  ) {
    this.object = global.scene.createSceneObject("Taffy Strand");
    this.object.setParent(parent);
    this.geometry = new TaffyGeometry(Math.max(4, tuning.rings), Math.max(6, tuning.segments));
    for (let i = 0; i < this.geometry.rings; i++) {
      this.targets.push(vec3.zero());
      this.previousTargets.push(vec3.zero());
      this.offsets.push(vec3.zero());
      this.offsetVelocities.push(vec3.zero());
      this.centres.push(vec3.zero());
    }
    this.visual = this.object.createComponent("Component.RenderMeshVisual");
    this.visual.mesh = this.geometry.mesh;
    const material = baseMaterial.clone();
    this.visual.mainMaterial = material;
    this.pass = material.mainPass;
    this.texture = texture;
    this.startTexture = texture;
    if (texture) this.pass.baseTex = texture;
    this.endColor = this.color;

    this.start = start.patch && !texture ? { position: start.position, normal: start.normal, patch: null } : start;
    this.startRipple = this.makeRipple(this.start, texture);
    this.tip = start.position.add(start.normal.uniformScale(0.5));
    this.tipTarget = this.tip;
    this.geometry.centreline(this.shape(), this.targets);
    for (let i = 0; i < this.targets.length; i++) this.previousTargets[i] = this.targets[i];
  }

  get feel(): MaterialFeel {
    return MATERIAL_FEEL[this.material];
  }

  get length(): number {
    return this.tip.distance(this.start.position);
  }

  setMaterial(material: MaterialPreset, detected: boolean, snap: boolean): void {
    this.material = material;
    this.materialDetected = detected;
    if (snap) this.thickness = this.feel.thickness;
  }

  holdAt(target: vec3): void {
    this.tipTarget = target;
  }

  // Connects the free end to a second surface; the string then stays put and can be played.
  // Each end keeps its own surface patch/colour — different frames are packed into one atlas.
  attach(end: StrandEnd, texture: Texture | null, endColor: vec3 | null = null): void {
    this.endRipple?.destroy();
    this.endRipple = this.makeRipple(end, texture);
    this.endColor = endColor ?? this.color;

    const startTex = this.startTexture;
    if (startTex && texture && texture !== startTex) {
      const atlas = TaffyStrand.sideBySideAtlas(startTex, texture);
      if (atlas) {
        this.texture = atlas;
        this.pass.baseTex = atlas;
        if (this.start.patch) this.start = { ...this.start, patch: remapPatchUVs(this.start.patch, 0, 0.5) };
        end = { ...end, patch: end.patch ? remapPatchUVs(end.patch, 0.5, 0.5) : null };
      } else {
        // Can't show two frames on one material — keep the end's colour, drop its patch.
        end = { position: end.position, normal: end.normal, patch: null };
      }
    } else if (texture && !this.texture) {
      this.texture = texture;
      this.pass.baseTex = texture;
    }

    this.end = end;
    this.tip = end.position;
    this.tipTarget = end.position;
    this.tipVelocity = vec3.zero();
    this.phase = "attached";
    this.resetTrail = true;
  }

  // Lets go of the free end so the taffy springs back into its surface.
  retract(towardCamera: vec3): void {
    const length = this.length;
    this.phase = "retract";
    const axis = this.tip.sub(this.start.position);
    const side = axis.cross(towardCamera.sub(this.start.position));
    const amplitude = Math.min(3.5, 0.6 + length * 0.07);
    this.pluck(0.5, amplitude, side.lengthSquared > 1e-6 ? side.normalize() : this.geometry.perpendicular(axis));
  }

  // Picks up a connected end again; `atStart` swaps ends so the hand always holds the tip.
  detach(atStart: boolean): void {
    if (!this.end) return;
    if (atStart) {
      const previous = this.start;
      this.start = this.end;
      this.end = previous;
      const ripple = this.startRipple;
      this.startRipple = this.endRipple;
      this.endRipple = ripple;
      this.offsets.reverse();
      this.offsetVelocities.reverse();
      this.previousTargets.reverse();
    }
    this.endRipple?.destroy();
    this.endRipple = null;
    this.rippleHits.length = 0;
    this.tip = this.end.position;
    this.tipTarget = this.tip;
    this.end = null;
    this.plucks.length = 0;
    this.phase = "held";
    this.resetTrail = true;
  }

  // Closest point of the string (not the flares' outer surface) to a world point.
  nearest(point: vec3): StringHit {
    return this.closest(c => point.distance(c));
  }

  // Closest point of the string to a ray; used for mouse picking in Preview.
  nearestToRay(origin: vec3, direction: vec3): StringHit {
    return this.closest(c => {
      const along = Math.max(0, c.sub(origin).dot(direction));
      return c.distance(origin.add(direction.uniformScale(along)));
    });
  }

  pointAt(p: number): vec3 {
    const ts = this.geometry.ringT(this.shape());
    for (let i = 1; i < ts.length; i++) {
      if (ts[i] >= p) {
        const f = (p - ts[i - 1]) / Math.max(1e-6, ts[i] - ts[i - 1]);
        return vec3.lerp(this.targets[i - 1], this.targets[i], f);
      }
    }
    return this.targets[ts.length - 1];
  }

  pluck(p: number, amplitude: number, side: vec3): void {
    this.lastPluckP = Math.max(0.03, Math.min(0.97, p));
    this.lastPluckSide = side;
    const now = getTime();
    this.plucks.push({ at: now, p: this.lastPluckP, amplitude, side });
    if (this.plucks.length > MAX_PLUCKS) this.plucks.shift();
    this.energy = 1.7;

    // The pulse reaches each anchored surface after travelling along the string.
    const length = Math.max(1, this.length);
    const strength = Math.min(1, amplitude / 3);
    this.rippleHits.push({ at: now + (this.lastPluckP * length) / PULSE_SPEED_CM_PER_SEC, atStart: true, strength });
    if (this.end) {
      this.rippleHits.push({ at: now + ((1 - this.lastPluckP) * length) / PULSE_SPEED_CM_PER_SEC, atStart: false, strength });
    }
  }

  private makeRipple(end: StrandEnd, frozen: Texture | null = null): TaffyRipple | null {
    // Needs a live camera or a frozen surface frame so the real surface can appear to lift.
    if (!this.surfaceView?.texture && !frozen) return null;
    const material = this.rippleMaterial ?? this.baseMaterial;
    const view = this.surfaceView ?? { texture: frozen, uvAt: () => null };
    const inner = this.tuning.baseRadiusCm * SKIRT_SCALE * 0.75;
    return new TaffyRipple(
      this.object, material, view, end.position, end.normal, inner, end.patch, frozen
    );
  }

  private updateRipples(dt: number): void {
    const now = getTime();
    for (let i = this.rippleHits.length - 1; i >= 0; i--) {
      const hit = this.rippleHits[i];
      if (now < hit.at) continue;
      (hit.atStart ? this.startRipple : this.endRipple)?.trigger(hit.strength);
      this.rippleHits.splice(i, 1);
    }
    this.startRipple?.update(dt);
    this.endRipple?.update(dt);
  }

  beginBend(p: number, target: vec3): void {
    this.bend = { p, target };
  }

  // Returns the pluck amplitude once the string slips off the finger, otherwise 0.
  bendTo(target: vec3): number {
    if (!this.bend) return 0;
    this.bend.target = target;
    const pull = target.sub(this.pointAt(this.bend.p)).length;
    return pull > MAX_BEND_CM * 1.3 ? this.endBend() : 0;
  }

  endBend(): number {
    if (!this.bend) return 0;
    const offset = this.bendOffset();
    const p = this.bend.p;
    this.bend = null;
    const amplitude = Math.max(0.8, offset.length) * this.feel.amplitude;
    const side = offset.lengthSquared > 1e-4 ? offset.normalize() : this.sideToward(vec3.up());
    this.pluck(p, amplitude, side);
    return amplitude;
  }

  sideToward(direction: vec3): vec3 {
    const axis = this.tip.sub(this.start.position).normalize();
    const side = direction.sub(axis.uniformScale(direction.dot(axis)));
    return side.lengthSquared > 1e-6 ? side.normalize() : this.geometry.perpendicular(axis);
  }

  // Returns false once the strand has fully retracted and should be destroyed.
  update(dt: number): boolean {
    if (this.phase === "gone") return false;
    const step = Math.min(dt, 1 / 30);
    const feel = this.feel;

    if (this.phase === "held") {
      this.tipVelocity = this.tipTarget.sub(this.tip).uniformScale(1 / step);
      this.tip = this.tipTarget;
    } else if (this.phase === "retract") {
      this.springTipHome(step);
      if (this.tip.distance(this.start.position) < 0.3 && this.tipVelocity.length < 3) {
        this.phase = "gone";
        this.object.enabled = false;
        return false;
      }
    }

    const rest = this.phase === "attached" ? 0.75 : 0.8 + 0.5 * Math.min(1, this.length / this.tuning.maxPullCm);
    this.energy = Math.max(rest, this.energy - step * 0.47 * feel.decay);
    this.thickness += (feel.thickness - this.thickness) * Math.min(1, step * 6);
    // A string anchored at both ends is under tension, so its flares pull in tighter.
    this.tension += ((this.end ? 0.65 : 1) - this.tension) * Math.min(1, step * 4);

    const shape = this.shape();
    this.geometry.centreline(shape, this.targets);
    this.updateCentres(step, shape);
    this.geometry.update(shape, this.centres);
    this.pass.baseColor = new vec4(this.color.x, this.color.y, this.color.z, this.energy);
    const end = this.end ? this.endColor : this.color;
    // endColor is a custom shader param on Mat_TaffyGhostShader for the second surface light.
    (this.pass as Pass & { endColor?: vec4 }).endColor = new vec4(end.x, end.y, end.z, 1);
    this.updateRipples(step);
    return true;
  }

  // Packs two frozen frames side by side so one material can show both surfaces.
  private static sideBySideAtlas(left: Texture, right: Texture): Texture | null {
    try {
      const lw = left.getWidth();
      const lh = left.getHeight();
      const rw = right.getWidth();
      const rh = right.getHeight();
      const half = Math.max(lw, rw);
      const height = Math.max(lh, rh);
      const atlas = ProceduralTextureProvider.createWithFormat(half * 2, height, TextureFormat.RGBA8Unorm);
      const out = atlas.control as ProceduralTextureProvider;
      const blit = (src: Texture, x: number) => {
        const w = src.getWidth();
        const h = src.getHeight();
        const data = new Uint8Array(w * h * 4);
        (src.control as ProceduralTextureProvider).getPixels(0, 0, w, h, data);
        out.setPixels(x, 0, w, h, data);
      };
      blit(left, 0);
      blit(right, half);
      return atlas;
    } catch (error) {
      print(`[TaffyStrand] Could not build a two-surface atlas: ${error}`);
      return null;
    }
  }

  destroy(): void {
    this.phase = "gone";
    this.object.destroy();
  }

  private shape(): TaffyShape {
    const length = this.tip.distance(this.start.position);
    const stretch = Math.min(1, length / this.tuning.maxPullCm);
    // Base radius grows in over the first few cm so the grab doesn't pop.
    const grow = Math.min(1, length / 4);
    const tension = this.tension;
    const t = this.tuning;
    return {
      start: this.start,
      end: this.end,
      tip: this.tip,
      baseRadius: Math.max(t.tipRadiusCm, t.baseRadiusCm * tension * this.thickness * grow * (1 - 0.3 * stretch)),
      tipRadius: t.tipRadiusCm * this.thickness,
      coneLength: t.coneLengthCm,
      stretch
    };
  }

  private springTipHome(step: number): void {
    const feel = this.feel;
    const offset = this.tip.sub(this.start.position);
    const accel = offset.uniformScale(-this.tuning.springStiffness * feel.stiffness)
      .sub(this.tipVelocity.uniformScale(this.tuning.springDamping * feel.damping));
    this.tipVelocity = this.tipVelocity.add(accel.uniformScale(step));
    this.tip = this.tip.add(this.tipVelocity.uniformScale(step));

    // Bounce off the surface instead of sinking through it.
    const normal = this.start.normal;
    const height = this.tip.sub(this.start.position).dot(normal);
    if (height < 0) {
      this.tip = this.tip.sub(normal.uniformScale(height));
      const into = this.tipVelocity.dot(normal);
      if (into < 0) this.tipVelocity = this.tipVelocity.sub(normal.uniformScale(into * 1.5));
    }
  }

  private bendOffset(): vec3 {
    if (!this.bend) return vec3.zero();
    const offset = this.bend.target.sub(this.pointAt(this.bend.p));
    const length = offset.length;
    return length > MAX_BEND_CM ? offset.uniformScale(MAX_BEND_CM / length) : offset;
  }

  // Each ring trails its rest position on a damped spring (pinned at both ends), plus a finger
  // bend and the standing waves of every recent pluck, like a string fixed at both ends.
  private updateCentres(step: number, shape: TaffyShape): void {
    const feel = this.feel;
    const ts = this.geometry.ringT(shape);
    const free = this.phase === "retract";
    const stiffness = 90 * feel.stiffness;
    const damping = 11 * feel.damping;
    // Trailing the hand bends a held string into an arc, so it stays taut until it's bridged.
    const lag = this.phase === "held" ? 0 : Math.min(0.9, this.tuning.lag * feel.lag);
    const now = getTime();
    const visibleHz = this.tuning.twangHz * feel.twangHz * Math.sqrt(25 / Math.max(5, this.length));
    const bendOffset = this.bendOffset();
    const bendP = this.bend ? this.bend.p : 0;
    const pulseSpeed = PULSE_SPEED_CM_PER_SEC / Math.max(1, this.length);

    // Ring spacing changes when an end connects or detaches; don't read that as motion.
    if (this.resetTrail) {
      this.resetTrail = false;
      for (let i = 0; i < this.targets.length; i++) this.previousTargets[i] = this.targets[i];
    }

    while (this.plucks.length > 0 && now - this.plucks[0].at > 6 / feel.decay) this.plucks.shift();

    for (let i = 0; i < this.targets.length; i++) {
      const t = ts[i];
      const pin = free ? Math.pow(t, 0.8) : Math.sin(Math.PI * t);
      const moved = this.targets[i].sub(this.previousTargets[i]);
      this.previousTargets[i] = this.targets[i];

      let offset = this.offsets[i].sub(moved.uniformScale(lag));
      let velocity = this.offsetVelocities[i];
      const accel = offset.uniformScale(-stiffness).sub(velocity.uniformScale(damping));
      velocity = velocity.add(accel.uniformScale(step));
      offset = offset.add(velocity.uniformScale(step));
      this.offsets[i] = offset;
      this.offsetVelocities[i] = velocity;

      let centre = this.targets[i].add(offset.uniformScale(pin));
      if (this.bend) {
        const tent = t < bendP ? t / bendP : (1 - t) / (1 - bendP);
        centre = centre.add(bendOffset.uniformScale(tent));
      }
      for (const pluck of this.plucks) {
        const age = now - pluck.at;
        const wave = this.waveAt(pluck, t, age, visibleHz) + this.pulseAt(pluck, t, age, pulseSpeed);
        centre = centre.add(pluck.side.uniformScale(wave));
      }
      this.centres[i] = centre;
    }
  }

  // Two bumps leaving the pluck point toward each end, gone once they reach the surfaces.
  private pulseAt(pluck: Pluck, s: number, age: number, speed: number): number {
    const travelled = age * speed;
    if (travelled > 1) return 0;
    const fade = 0.45 * pluck.amplitude * (1 - travelled);
    let sum = 0;
    for (const front of [pluck.p - travelled, pluck.p + travelled]) {
      if (front < 0 || front > 1) continue;
      const d = (s - front) / PULSE_WIDTH;
      sum += Math.exp(-d * d);
    }
    return fade * sum * Math.sin(Math.PI * s);
  }

  // A plucked string fixed at both ends: a triangle released at p, split into its first modes.
  private waveAt(pluck: Pluck, s: number, age: number, hz: number): number {
    let sum = 0;
    let norm = 0;
    for (let k = 1; k <= MODES; k++) {
      const weight = Math.sin(k * Math.PI * pluck.p) / (k * k);
      norm += weight * Math.sin(k * Math.PI * pluck.p);
      sum += weight * Math.sin(k * Math.PI * s) * Math.cos(2 * Math.PI * k * hz * age);
    }
    const envelope = Math.exp(-age * this.feel.decay);
    return norm > 1e-4 ? pluck.amplitude * envelope * sum / norm : 0;
  }

  private closest(distanceTo: (c: vec3) => number): StringHit {
    const ts = this.geometry.ringT(this.shape());
    let best: StringHit = { p: 0, distance: Infinity, point: this.centres[0] };
    const steps = 4;
    for (let i = 1; i < this.centres.length; i++) {
      for (let k = 0; k < steps; k++) {
        const f = k / steps;
        const point = vec3.lerp(this.centres[i - 1], this.centres[i], f);
        const distance = distanceTo(point);
        if (distance < best.distance) best = { p: ts[i - 1] + (ts[i] - ts[i - 1]) * f, distance, point };
      }
    }
    return best;
  }
}
