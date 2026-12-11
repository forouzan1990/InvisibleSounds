import { recognizeCircle } from "./CircleRecognition";
import type { DrawnCircle, SurfacePoint } from "./CircleRecognition";
import { DrumManager } from "./DrumManager";
import type { Drum, DrumHit } from "./DrumManager";
import { DrumRenderer } from "./DrumRenderer";
import { DrumAudio } from "./DrumAudio";
import { DrumHarmony, tomNote } from "./DrumHarmony";
import { DrumTempoKnob } from "./DrumTempoKnob";
import { SpatialDrumHands } from "./SpatialDrumHands";
import type { PoolHand } from "./SpatialDrumHands";
import { TomSampleBank } from "./TomSampleBank";
import { WorldSurfaceQuery } from "../WorldSurfaceQuery";
import { SpatialHandRouter } from "../SpatialHandRouter";
import { ModalSynthEngine } from "../ModalSynthEngine";
import { MaterialDetector, surfaceLight } from "../../Taffy/MaterialDetector";
import type { SkinLook } from "./DrumRenderer";
import { SurfacePlane } from "./SurfacePlane";
import { HandInputData } from "InteractionKit.lspkg/Providers/HandInputData/HandInputData";
import type TrackedHand from "InteractionKit.lspkg/Providers/HandInputData/TrackedHand";
import type { Keypoint } from "InteractionKit.lspkg/Providers/HandInputData/Keypoint";

type Side = "left" | "right";

const SAMPLE_SPACING_CM = 0.45;
const MAX_STROKE_POINTS = 512;
const CLICK_SLOP_CM = 1.1;
const HOVER_HEIGHT_CM = 12;
const HOVER_REACH = 1.25;

@component
export class ResonancePoolsDesktop extends BaseScriptComponent {
  @input sourceCameraObject!: SceneObject;
  @input instrumentRoot!: SceneObject;
  @input material!: Material;
  @input liquidMaterial!: Material;
  @input drumSamples!: AudioTrackAsset;
  @input drumOutput!: AudioTrackAsset;
  @input
  @allowUndefined
  @hint("Shares hands with the anchor instrument. Without an active router the drums read the hands themselves.")
  handRouter: SpatialHandRouter;
  @input
  @allowUndefined
  @hint("Synth that plays the toms; defaults to the router's")
  synth: ModalSynthEngine;
  @input
  @allowUndefined
  @hint("Samples the real surface so each drum skin is the surface it was drawn on")
  detector: MaterialDetector;
  @input
  @allowUndefined
  @hint("Normal-blend surface material for the drum skin; without it drums use the liquid look")
  skinMaterial: Material;
  @input
  @hint("Use the top-down mouse view in Lens Studio. SPECS always uses the world-tracked camera.")
  desktopTopDown: boolean = false;

  /** Set by the string instrument: hands it is holding a string with are left alone. */
  public isStringHand: ((side: Side) => boolean) | null = null;
  public onDrumEvent: ((kind: "placed" | "struck") => void) | null = null;
  /** Set by the string instrument: the glowing material its tempo knobs are drawn with. */
  public glowMaterial: Material | null = null;

  private readonly drums = new DrumManager();
  private readonly harmony = new DrumHarmony();
  private readonly stroke: SurfacePoint[] = [];
  private camera!: Camera;
  private view!: DrumRenderer;
  private audio: DrumAudio | null = null;
  private spatial: SpatialDrumHands | null = null;
  private activePointer: number | null = null;
  private pressedDrum: Drum | null = null;
  private pressPoint: SurfacePoint | null = null;
  private rejectedStroke = false;
  private shiftHeld = false;
  private strongStrike = false;
  private originalInstrumentEnabled: boolean | null = null;
  private stroke3d: { plane: SurfacePlane; points: SurfacePoint[] } | null = null;
  private engine: ModalSynthEngine | null = null;
  private readonly hoverTips: vec3[] = [];
  // Per drum slot: its tempo knob and the note it repeats (the last one struck).
  private readonly knobs: (DrumTempoKnob | null)[] = [];
  private readonly lastHits: (DrumHit | null)[] = [];
  private heldKnob: DrumTempoKnob | null = null;

  onAwake(): void {
    if (!global.deviceInfoSystem.isEditor() && !global.deviceInfoSystem.isSpectacles()) return;
    this.createEvent("OnStartEvent").bind(() => this.start());
    this.createEvent("OnDisableEvent").bind(() => this.restoreInstrument());
    this.createEvent("OnDestroyEvent").bind(() => this.restoreInstrument());
  }
  private start(): void {
    const source = this.sourceCameraObject?.getComponent("Component.Camera");
    if (!source?.renderTarget || !this.instrumentRoot || !this.material || !this.liquidMaterial?.mainPass) {
      print("[Resonance Pools] Missing camera render target, materials, or instrument root.");
      return;
    }

    const surface = this.getSceneObject();
    const desktop = global.deviceInfoSystem.isEditor() && this.desktopTopDown;
    if (!desktop) {
      this.startSpatial(source);
      return;
    }
    const layer = LayerSet.makeUnique();
    const cameraObject = global.scene.createSceneObject("Resonance Pools Top View");
    cameraObject.setParent(surface);
    const transform = cameraObject.getTransform();
    transform.setLocalPosition(new vec3(0, 100, 0));
    transform.setLocalRotation(quat.lookAt(vec3.up(), vec3.forward()));
    this.camera = cameraObject.createComponent("Component.Camera");
    this.camera.type = Camera.Type.Orthographic;
    this.camera.devicePropertyUsage = Camera.DeviceProperty.All;
    this.camera.near = 1;
    this.camera.far = 180;
    this.camera.size = 82;
    this.camera.renderOrder = source.renderOrder + 100;
    this.camera.renderLayer = layer;
    this.camera.renderTarget = source.renderTarget;
    const target = this.camera.colorRenderTargets[0];
    target.clearColorOption = ClearColorOption.CustomColor;
    target.clearColor = new vec4(0.026, 0.067, 0.093, 1);
    this.camera.enableClearDepth = true;

    this.view = new DrumRenderer(surface, layer, this.material, this.liquidMaterial, true);
    this.originalInstrumentEnabled = this.instrumentRoot.enabled;
    this.instrumentRoot.enabled = false;
    if (this.drumSamples && this.drumOutput) {
      try {
        this.audio = new DrumAudio(this.drumSamples, this.drumOutput, surface.createComponent("Component.AudioComponent"));
      } catch (error) {
        print(`[Resonance Pools] Drum audio could not start: ${error}`);
      }
    } else {
      print("[Resonance Pools] Missing recorded drum sample bank or PCM output.");
    }
    this.createEvent("TouchStartEvent").bind(event => this.press(event.getTouchId(), event.getTouchPosition()));
    this.createEvent("TouchMoveEvent").bind(event => this.move(event.getTouchId(), event.getTouchPosition()));
    this.createEvent("TouchEndEvent").bind(event => this.release(event.getTouchId(), event.getTouchPosition()));
    this.createEvent("KeyPressEvent").bind(event => this.key(event.key));
    this.createEvent("KeyReleaseEvent").bind(event => {
      if (event.key === Keys.Shift) this.shiftHeld = false;
    });
    this.createEvent("UpdateEvent").bind(() => {
      this.audio?.update();
      this.view.update(getTime());
    });
    print("[Resonance Pools] Desktop ready");
    const center = this.surfacePoint(new vec2(0.5, 0.5));
    const edgeX = this.surfacePoint(new vec2(0.75, 0.5));
    const edgeZ = this.surfacePoint(new vec2(0.5, 0.75));
    print("[Resonance Pools] view " + JSON.stringify({
      sourceActive: source.enabled, sourceLayer: source.renderLayer.numbers,
      layer: this.camera.renderLayer.numbers, target: this.camera.renderTarget.name,
      down: transform.back.y, near: this.camera.near, far: this.camera.far,
      widthCm: center && edgeX ? center.distance(edgeX) * 4 : null,
      heightCm: center && edgeZ ? center.distance(edgeZ) * 4 : null
    }));
  }
  private startSpatial(source: Camera): void {
    const tracking = this.sourceCameraObject.getComponent("Component.DeviceTracking");
    const routed = !!this.handRouter && this.handRouter.getSceneObject().isEnabledInHierarchy;
    this.engine = this.synth ?? (routed ? this.handRouter.synthEngine : null);
    if (!tracking || !this.engine || !this.drumSamples) {
      print("[Resonance Pools] Missing world tracking, synth or recorded toms.");
      return;
    }
    this.view = new DrumRenderer(this.getSceneObject(), source.renderLayer, this.material, this.liquidMaterial, false,
      this.skinMaterial ?? null);
    try {
      this.engine.setTomBank(new TomSampleBank(this.drumSamples));
    } catch (error) {
      print(`[Resonance Pools] Drum audio could not start: ${error}`);
    }
    const hands = HandInputData.getInstance();
    const left = hands.getHand("left");
    const right = hands.getHand("right");
    const spatial = new SpatialDrumHands(
      new WorldSurfaceQuery(), this.drums,
      (points, plane) => this.view.showTrail(points, plane),
      (circle, plane) => this.place(circle, plane),
      (hit, strong) => this.strike(hit, strong)
    );
    this.spatial = spatial;
    const update = (dt: number, blocked: boolean, stringHand?: Side) => {
      const status = tracking.getNativeARTrackingState();
      if (blocked || tracking.getActualDeviceTrackingMode() !== DeviceTrackingMode.World ||
          (status !== NativeARTrackingState.Normal && status !== NativeARTrackingState.Unsupported)) {
        spatial.cancelInput();
        return;
      }
      const eye = this.sourceCameraObject.getTransform().getWorldPosition();
      const owned = (side: Side) => side === stringHand || !!this.isStringHand?.(side);
      const leftHand = owned("left") ? null : this.readHand(left);
      const rightHand = owned("right") ? null : this.readHand(right);
      this.hoverTips.length = 0;
      if (leftHand) this.hoverTips.push(leftHand.tip);
      if (rightHand) this.hoverTips.push(rightHand.tip);
      spatial.update(leftHand, rightHand, eye, getTime(), dt);
    };
    if (routed) {
      this.handRouter.resonancePoolInput = {
        update,
        usesHand: side => spatial.usesHand(side),
        isDrawingWith: side => spatial.isDrawingWith(side)
      };
    } else if (!global.deviceInfoSystem.isEditor()) {
      this.createEvent("UpdateEvent").bind(() => update(getDeltaTime(), false));
    }
    this.createEvent("WorldTrackingResetEvent").bind(() => this.reset());
    this.createEvent("UpdateEvent").bind(() => {
      this.updateHover();
      this.updateKnobs(getDeltaTime());
      this.view.update(getTime());
    });
    print(`[Resonance Pools] Spatial ready (${routed ? "shared hand router" : "own hand input"}, `
      + `${this.skinMaterial ? "real-surface skins" : "liquid skins"})`);
  }

  public usesHand(side: Side): boolean {
    return this.spatial?.usesHand(side) ?? false;
  }

  public isDrawingWith(side: Side): boolean {
    return this.spatial?.isDrawingWith(side) ?? false;
  }

  // ---------- Mouse on the Preview tabletop, driven by the string instrument ----------

  public get hasDrums(): boolean {
    return this.drums.all.length > 0;
  }

  public beginStroke(position: vec3, normal: vec3): void {
    if (!this.view) return;
    const plane = new SurfacePlane({ position, normal });
    this.stroke3d = { plane, points: [plane.local(position)] };
  }

  public extendStroke(position: vec3): void {
    const stroke = this.stroke3d;
    if (!stroke) return;
    const point = stroke.plane.local(position);
    const last = stroke.points[stroke.points.length - 1];
    if (Math.hypot(point.x - last.x, point.z - last.z) < SAMPLE_SPACING_CM) return;
    if (stroke.points.length >= MAX_STROKE_POINTS) return;
    stroke.points.push({ x: point.x, y: 0, z: point.z });
    this.view.showTrail(stroke.points, stroke.plane);
  }

  public endStroke(): boolean {
    const stroke = this.stroke3d;
    this.stroke3d = null;
    if (!stroke) return false;
    this.view.showTrail([]);
    const circle = recognizeCircle(stroke.points);
    if (!circle) {
      print(`[Resonance Pools] rejected invalid circle (${stroke.points.length} points)`);
      return false;
    }
    this.place(circle, stroke.plane);
    return true;
  }

  public strikeAt(position: vec3, strong: boolean): boolean {
    const hit = this.hitAt(position, 3);
    if (!hit) return false;
    this.strike(hit, strong);
    return true;
  }

  public drumAt(position: vec3): boolean {
    return this.hitAt(position, 3) !== null;
  }

  public hoverAt(position: vec3 | null): void {
    this.hoverTips.length = 0;
    if (position) this.hoverTips.push(position);
  }

  // ---------- Tempo knobs ----------

  public get handlingKnob(): boolean {
    return this.heldKnob !== null;
  }

  /** The knob within reach of `point`, nearest first. */
  public knobNear(point: vec3, extraCm = 0): DrumTempoKnob | null {
    let best: DrumTempoKnob | null = null;
    let bestDistance = Infinity;
    for (const knob of this.knobs) {
      if (!knob) continue;
      const distance = knob.centre.distance(point);
      if (distance <= knob.reach + extraCm && distance < bestDistance) {
        best = knob;
        bestDistance = distance;
      }
    }
    return best;
  }

  public knobOnRay(origin: vec3, direction: vec3): DrumTempoKnob | null {
    for (const knob of this.knobs) {
      if (!knob) continue;
      const along = knob.centre.sub(origin).dot(direction);
      if (along > 0 && origin.add(direction.uniformScale(along)).distance(knob.centre) <= knob.reach) return knob;
    }
    return null;
  }

  public hoverKnob(knob: DrumTempoKnob | null): void {
    for (const k of this.knobs) k?.setHover(k === knob);
  }

  public grabKnob(knob: DrumTempoKnob): void {
    this.heldKnob?.release();
    this.heldKnob = knob;
    knob.grab();
  }

  public dragKnob(point: vec3): void {
    this.heldKnob?.dragTo(point);
  }

  public releaseKnob(): void {
    if (!this.heldKnob) return;
    print(`[Resonance Pools] tempo ${this.heldKnob.bpm} BPM`);
    this.heldKnob.release();
    this.heldKnob = null;
  }

  /** Clears every drum, beat and knob. */
  public clearDrums(): void {
    this.reset();
  }

  private updateKnobs(dt: number): void {
    for (const drum of this.drums.all) {
      const knob = this.knobs[drum.slot];
      if (!knob || !knob.update(dt)) continue;
      const hit = this.lastHits[drum.slot] ?? this.drums.hitDrum(drum, { x: drum.center.x, y: 0, z: drum.center.z });
      if (hit) this.strike(hit, false, true);
    }
  }

  private hitAt(position: vec3, depthCm: number): DrumHit | null {
    for (const drum of this.drums.all) {
      if (!drum.plane) continue;
      const local = drum.plane.local(position);
      if (Math.abs(local.y) > depthCm) continue;
      const hit = this.drums.hitDrum(drum, local);
      if (hit) return hit;
    }
    return null;
  }

  private updateHover(): void {
    for (const drum of this.drums.all) {
      let amount = 0;
      if (drum.plane) {
        for (const tip of this.hoverTips) {
          const local = drum.plane.local(tip);
          const radial = Math.hypot(local.x - drum.center.x, local.z - drum.center.z) / drum.radius;
          if (local.y < -3 || local.y > HOVER_HEIGHT_CM || radial > HOVER_REACH) continue;
          amount = Math.max(amount, (1 - Math.max(0, local.y) / HOVER_HEIGHT_CM)
            * Math.min(1, (HOVER_REACH - radial) / (HOVER_REACH - 1)));
        }
      }
      this.view.setHover(drum.slot, amount);
    }
  }

  private skinLook(drum: Drum): SkinLook | null {
    if (!this.skinMaterial || !drum.plane) return null;
    const centre = drum.plane.world({ x: drum.center.x, y: 0, z: drum.center.z });
    const appearance = this.detector?.appearanceAt(centre, drum.plane.normal) ?? null;
    const detector = this.detector;
    const view = detector?.liveTexture ? {
      get texture() { return detector.liveTexture; },
      uvAt: (world: vec3) => detector.surfaceUV(world)
    } : null;
    const c = appearance?.color;
    print(`[Resonance Pools] skin: colour ${c ? `${c.x.toFixed(2)} ${c.y.toFixed(2)} ${c.z.toFixed(2)}` : "none"}, `
      + `texture ${appearance?.patch ? "frozen" : "none"}, live ${view ? "yes" : "no"}`);
    return {
      view,
      frozen: appearance?.texture ?? null,
      patch: appearance?.patch ?? null,
      light: c ? surfaceLight(c) : new vec3(0.85, 0.88, 0.92)
    };
  }
  private readHand(hand: TrackedHand): PoolHand | null {
    if (!hand.isTracked() || !hand.indexTip || !hand.middleTip || !hand.thumbTip) return null;
    const tip = hand.indexTip.position;
    if (!Number.isFinite(tip.x + tip.y + tip.z)) return null;
    return { tip, pointing: this.isPointing(hand), indexPinching: hand.isPinching() };
  }
  // Index straight like a pen, middle, ring and pinky curled in.
  private isPointing(hand: TrackedHand): boolean {
    const straight = (tip: Keypoint, mid: Keypoint, knuckle: Keypoint) =>
      tip.position.sub(mid.position).normalize().dot(mid.position.sub(knuckle.position).normalize());
    return straight(hand.indexTip, hand.indexMidJoint, hand.indexKnuckle) > 0.8
      && straight(hand.middleTip, hand.middleMidJoint, hand.middleKnuckle) < 0.55
      && straight(hand.ringTip, hand.ringMidJoint, hand.ringKnuckle) < 0.55
      && straight(hand.pinkyTip, hand.pinkyMidJoint, hand.pinkyKnuckle) < 0.6;
  }
  private restoreInstrument(): void {
    this.audio?.clear();
    this.harmony.clear();
    this.shiftHeld = false;
    if (this.spatial) {
      this.spatial.cancelInput();
      if (this.handRouter?.resonancePoolInput) this.handRouter.resonancePoolInput = null;
      this.engine?.setTomBank(null);
      this.spatial = null;
    }
    if (this.originalInstrumentEnabled !== null && !isNull(this.instrumentRoot)) {
      this.instrumentRoot.enabled = this.originalInstrumentEnabled;
      this.originalInstrumentEnabled = null;
    }
  }
  private key(key: Keys): void {
    if (key === Keys.Shift) this.shiftHeld = true;
    if (key === Keys.R) this.reset();
    if (key === Keys.Z) this.view.toggleSurfaceGuides();
  }
  private surfacePoint(screen: vec2): vec3 | null {
    if (screen.x < 0 || screen.x > 1 || screen.y < 0 || screen.y > 1) return null;
    const inverse = this.getSceneObject().getTransform().getInvertedWorldTransform();
    const start = inverse.multiplyPoint(this.camera.screenSpaceToWorldSpace(screen, 0));
    const end = inverse.multiplyPoint(this.camera.screenSpaceToWorldSpace(screen, 160));
    const heightChange = end.y - start.y;
    if (Math.abs(heightChange) < 0.001) return null;
    const t = -start.y / heightChange;
    return t >= 0 && t <= 1 ? new vec3(start.x + (end.x - start.x) * t, 0, start.z + (end.z - start.z) * t) : null;
  }
  private press(id: number, screen: vec2): void {
    if (this.activePointer !== null) return;
    const point = this.surfacePoint(screen);
    if (!point) return;
    this.activePointer = id;
    this.pressPoint = point;
    this.pressedDrum = this.drums.hit(point)?.drum ?? null;
    this.strongStrike = this.shiftHeld;
    this.rejectedStroke = false;
    if (!this.pressedDrum) this.stroke.push(point);
  }
  private move(id: number, screen: vec2): void {
    if (id !== this.activePointer) return;
    const point = this.surfacePoint(screen);
    if (!point) {
      this.rejectedStroke = true;
      this.view.showTrail([]);
      return;
    }
    if (this.pressedDrum) {
      const start = this.pressPoint!;
      if (Math.hypot(point.x - start.x, point.z - start.z) > CLICK_SLOP_CM) this.rejectedStroke = true;
    } else if (!this.rejectedStroke && this.sample(point)) {
      this.view.showTrail(this.stroke);
    }
  }
  private sample(point: SurfacePoint): boolean {
    const previous = this.stroke[this.stroke.length - 1];
    if (Math.hypot(point.x - previous.x, point.z - previous.z) < SAMPLE_SPACING_CM) return false;
    if (this.stroke.length >= MAX_STROKE_POINTS) {
      this.rejectedStroke = true;
      this.view.showTrail([]);
      return false;
    }
    this.stroke.push(point);
    return true;
  }
  private release(id: number, screen: vec2): void {
    if (id !== this.activePointer) return;
    const point = this.surfacePoint(screen);
    if (point && !this.rejectedStroke) {
      if (this.pressedDrum) {
        const start = this.pressPoint!;
        const hit = this.drums.hit(point);
        if (hit && hit.drum === this.pressedDrum && Math.hypot(point.x - start.x, point.z - start.z) <= CLICK_SLOP_CM) {
          this.strike(hit, this.strongStrike);
        }
      } else {
        this.sample(point);
        this.finishDrawing();
      }
    }
    this.clearPointer();
  }
  // `beat` strikes come from a tempo knob: they repeat a note rather than being played.
  private strike(hit: DrumHit, strong: boolean, beat = false): void {
    const time = getTime();
    const note = tomNote(hit);
    if (this.spatial) this.engine?.triggerTom(note.index, strong);
    else this.audio?.strike(note.index, strong);
    this.view.strike(hit.drum, hit.local, time, false, strong);
    if (beat) return;
    this.lastHits[hit.drum.slot] = hit;
    this.harmony.strike(hit, time, (name, a, b, c) => {
      this.view.strike(a.drum, a.local, time, true);
      this.view.strike(b.drum, b.local, time, true);
      this.view.strike(c.drum, c.local, time, true);
      print(`[Resonance Pools] chord ${name}`);
    });
    print("[Resonance Pools] hit " + JSON.stringify({
      drumId: hit.drum.id, note: note.name, frequencyHz: note.hz, strong, localHitCm: hit.local
    }));
    this.onDrumEvent?.("struck");
  }
  private finishDrawing(): void {
    const circle = this.rejectedStroke ? null : recognizeCircle(this.stroke);
    if (!circle) {
      if (this.stroke.length > 1) print("[Resonance Pools] rejected invalid circle");
      return;
    }
    this.place(circle);
  }
  private place(circle: DrawnCircle, plane?: SurfacePlane): void {
    let drum = this.drums.add(circle, plane);
    if (drum === "capacity") {
      // A fourth drum starts a fresh set rather than being refused.
      this.reset();
      drum = this.drums.add(circle, plane);
    }
    if (typeof drum === "string") {
      print(`[Resonance Pools] rejected ${drum}`);
      return;
    }
    const look = this.skinLook(drum);
    this.view.showDrum(drum.slot, drum, look);
    if (this.glowMaterial && drum.plane) {
      const light = look ? vec3.lerp(look.light, new vec3(0.35, 0.85, 1.0), 0.5) : new vec3(0.35, 0.85, 1.0);
      this.knobs[drum.slot] = new DrumTempoKnob(this.getSceneObject(), this.glowMaterial, drum, this.sourceCameraObject, light);
    }
    const normal = plane?.normal;
    print("[Resonance Pools] placed " + JSON.stringify({
      id: drum.id, center: drum.center, radius: drum.radius,
      normal: normal ? [normal.x, normal.y, normal.z] : undefined
    }));
    this.onDrumEvent?.("placed");
  }
  private clearPointer(): void {
    this.activePointer = null;
    this.pressedDrum = null;
    this.pressPoint = null;
    this.stroke.length = 0;
    this.rejectedStroke = false;
    this.view.showTrail([]);
  }
  private reset(): void {
    this.clearPointer();
    this.audio?.clear();
    if (this.spatial) {
      this.spatial.cancelInput();
      this.engine?.clearTomVoices();
    }
    this.harmony.clear();
    this.drums.clear();
    this.view.clear();
    this.heldKnob = null;
    for (const knob of this.knobs) knob?.destroy();
    this.knobs.length = 0;
    this.lastHits.length = 0;
    print("[Resonance Pools] reset");
  }
}
