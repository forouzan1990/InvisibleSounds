import { HandInputData } from "InteractionKit.lspkg/Providers/HandInputData/HandInputData";
import type TrackedHand from "InteractionKit.lspkg/Providers/HandInputData/TrackedHand";
import { ModalSynthEngine } from "../Scripts/ModalSynthEngine";
import type { MaterialPreset } from "../Scripts/ModalSynthEngine";
import { MaterialDetector, SurfaceAppearance, surfaceLight } from "./MaterialDetector";
import { ResonancePoolsDesktop } from "../Scripts/ResonancePools/ResonancePoolsDesktop";
import { TaffyCursor } from "./TaffyCursor";
import { TaffyHandMenu } from "./TaffyHandMenu";
import { TaffyTutorial } from "./TaffyTutorial";
import { noteName, TaffyNotes } from "./TaffyNotes";
import type { StrandEnd } from "./TaffyGeometry";
import { StrandTuning, TaffyStrand } from "./TaffyStrand";

type SurfacePoint = { position: vec3; normal: vec3; at: number };

type HandState = {
  hand: TrackedHand | null;
  cursor: TaffyCursor;
  holding: TaffyStrand | null;
  bending: TaffyStrand | null;
  // Turning a drum's tempo knob.
  knob: boolean;
  wasPinching: boolean;
  lastPinchAt: number;
  lostAt: number | null;
  hit: SurfacePoint | null;
  nextHitAt: number;
  hitSerial: number;
  lastIndex: vec3 | null;
  indexVelocity: vec3;
  touching: TaffyStrand[];
};

const HIT_MAX_RANGE_CM = 250;
const HIT_INTERVAL_SEC = 0.08;
const HIT_FRESH_SEC = 0.3;
// Brief pinch flickers and tracking drops at full stretch shouldn't let go of the string.
const PINCH_RELEASE_GRACE_SEC = 0.15;
const TRACKING_GRACE_SEC = 0.6;
// Fingers this close count as "about to pinch", which is when the in-air indicator appears.
const PINCH_READY_CM = 4;
// Air strings sample the object just past the fingertips, so the fingers aren't what gets sampled.
const AIR_SAMPLE_AHEAD_CM = 3;
// The tutorial looks for a surface this far below the line of sight, and floats if none is found.
const STAGE_TILT_RAD = 40 * Math.PI / 180;
const STAGE_RETRY_SEC = 0.5;
const STAGE_FALLBACK_SEC = 5;
const STAGE_LOST_SEC = 1.5;
// The editor camera sees only ~30 cm of the table, so the demonstration plays smaller and further back.
const EDITOR_STAGE_SCALE = 0.55;
const EDITOR_STAGE_AHEAD_CM = 6;
const PREVIEW_PLANE_DISTANCE_CM = 50;
const PREVIEW_TABLE_DROP_CM = 8;
const MOUSE_PATH_STEP_CM = 0.8;
// A bit more than half a loop, over at least DRUM_PATH_CM of dragging.
const DRUM_TURN_RAD = 3.5;
const DRUM_PATH_CM = 10;
const MATERIALS: MaterialPreset[] = ["WOOD", "GLASS", "METAL", "FABRIC", "PLASTIC"];
const MATERIAL_TINTS: Record<MaterialPreset, vec3> = {
  WOOD: new vec3(1.0, 0.62, 0.25),
  GLASS: new vec3(0.55, 0.9, 1.0),
  METAL: new vec3(0.75, 0.82, 1.0),
  FABRIC: new vec3(1.0, 0.45, 0.7),
  PLASTIC: new vec3(0.4, 1.0, 0.5)
};

// Pinch a real surface to pull a taffy string out of it. Let go while touching another surface
// to connect it there; poke or pinch-pluck any string with either hand to play it.
@component
export class TaffyPull extends BaseScriptComponent implements StrandTuning {
  @input cameraObject!: SceneObject;
  @input
  @allowUndefined
  @hint("Optional synth; plays notes when strings are plucked or released")
  synth: ModalSynthEngine;
  @input
  @widget(new ComboBoxWidget([
    new ComboBoxItem("Wood", 0), new ComboBoxItem("Glass", 1), new ComboBoxItem("Metal", 2),
    new ComboBoxItem("Fabric", 3), new ComboBoxItem("Plastic", 4)
  ]))
  @hint("Sound material used when nothing has been detected")
  materialIndex: number = 0;
  @input
  @allowUndefined
  @hint("Optional; samples the real surface look and material from the camera")
  detector: MaterialDetector;
  @input
  @allowUndefined
  @hint("Normal-blend material used to lift the real surface; falls back to the string material")
  rippleMaterial: Material;
  @input
  @allowUndefined
  @hint("Optional drums drawn on surfaces; hands drawing or striking them don't pull strings")
  drums: ResonancePoolsDesktop;
  @input @hint("Colour strings by the sampled surface colour") colorByMaterial: boolean = true;
  @input @hint("Ghost-hand walkthrough of pulling, bridging and drums on start") showTutorial: boolean = true;
  @input @allowUndefined @hint("Interaction Kit RightHandRig prefab, posed by the tutorial") ghostHandRig: ObjectPrefab;
  @input @allowUndefined @hint("Interaction Kit RightHandMeshFull prefab") ghostHandMesh: ObjectPrefab;
  @input @allowUndefined @hint("Translucent material for the tutorial hand and its strings") ghostMaterial: Material;

  @input baseRadiusCm: number = 3.5;
  @input tipRadiusCm: number = 0.12;
  @input @hint("Length of the thick flare before it becomes string") coneLengthCm: number = 5;
  @input @hint("Pull length that counts as fully stretched") maxPullCm: number = 45;
  @input @hint("Pinch must start within this distance of the surface") grabRadiusCm: number = 6;
  @input
  @hint("Pinching where no surface is found (glass, small objects) starts the string at the fingers")
  allowAirStrings: boolean = true;
  @input @hint("Letting go this close to another surface connects the string to it") attachRadiusCm: number = 10;
  @input @hint("Shortest string that can be connected") minAttachCm: number = 8;
  @input @hint("A pinch this close to a string plucks it") stringGrabRadiusCm: number = 3;
  @input @hint("A fingertip this close to a string pokes it") pokeRadiusCm: number = 1.5;
  @input @hint("Note of a string plucked 20 cm from its first surface, in Hz") referenceHz: number = 220;
  @input @hint("Oldest strings retract beyond this many") maxStrings: number = 6;
  @input springStiffness: number = 140;
  @input springDamping: number = 9;
  @input @hint("How loosely the strand trails the hand (0 = rigid)") lag: number = 0.55;
  @input @hint("Visible vibration frequency, in Hz") twangHz: number = 9;
  @input rings: number = 32;
  @input segments: number = 20;
  @input @widget(new ColorWidget()) color: vec4 = new vec4(0.0, 0.94, 1.0, 1.0);

  private baseMaterial!: Material;
  private camera: Camera | null = null;
  private readonly strands: TaffyStrand[] = [];
  private readonly hands: HandState[] = [];
  private session: HitTestSession | null = null;
  private editor = false;
  private tutorial: TaffyTutorial | null = null;
  private tutorialStartedAt = 0;
  private nextStageAt = 0;
  private stageLostAt = -1;
  private notes: TaffyNotes | null = null;
  private menu: TaffyHandMenu | null = null;

  private mouse: HandState | null = null;
  private mouseTouchId: number | null = null;
  // Plane points of the current mouse drag, so a loop drawn on the table can become a drum.
  private readonly mousePath: vec3[] = [];
  private mouseTurn = 0;
  private mouseTravel = 0;
  private mouseDrawing = false;
  private shiftHeld = false;
  private planeOrigin = vec3.zero();
  private planeNormal = vec3.up();

  onAwake(): void {
    const transform = this.getSceneObject().getTransform();
    transform.setWorldPosition(vec3.zero());
    transform.setWorldRotation(quat.quatIdentity());
    transform.setWorldScale(vec3.one());

    // The visual on this object is only the template for each strand's own material.
    const template = this.getSceneObject().getComponent("Component.RenderMeshVisual");
    this.baseMaterial = template.mainMaterial;
    template.enabled = false;

    this.editor = global.deviceInfoSystem.isEditor();
    this.createEvent("OnStartEvent").bind(() => this.start());
    this.createEvent("UpdateEvent").bind(() => this.update(getDeltaTime()));
  }

  get material(): MaterialPreset {
    return MATERIALS[Math.max(0, Math.min(MATERIALS.length - 1, this.materialIndex))];
  }

  private start(): void {
    this.camera = this.cameraObject.getComponent("Component.Camera");
    if (this.editor) {
      this.mouse = this.newHandState(null);
      this.bindMouse();
    } else {
      this.bindHands();
    }
    if (this.drums) {
      this.drums.isStringHand = side => this.hands.some(state =>
        state.hand?.handType === side && (state.holding !== null || state.bending !== null || state.knob));
      this.drums.glowMaterial = this.baseMaterial;
    }
    this.menu = new TaffyHandMenu(this.getSceneObject(), this.baseMaterial, this.cameraObject, [
      { label: () => this.tutorial ? "Skip\nguide" : "Replay\nguide", action: () => this.toggleTutorial() },
      { label: () => "Clear\nstrings", action: () => this.clearStrings() },
      { label: () => "Clear\ndrums", action: () => this.drums?.clearDrums() }
    ], this.editor);
    this.startTutorial();
    this.notes = new TaffyNotes(this.getSceneObject(), this.baseMaterial, this.cameraObject);
    print(`[TaffyPull] Ready (${this.editor ? "mouse on preview plane" : "two-hand pinch + World Query"})`);
  }

  private newHandState(hand: TrackedHand | null): HandState {
    return {
      hand, cursor: new TaffyCursor(this.getSceneObject(), this.baseMaterial, this.cameraObject), holding: null, bending: null,
      knob: false, wasPinching: false, lastPinchAt: -Infinity,
      lostAt: null, hit: null, nextHitAt: 0, hitSerial: 0, lastIndex: null,
      indexVelocity: vec3.zero(), touching: []
    };
  }

  // ---------- Desktop Preview: mouse on a test tabletop ----------

  private bindMouse(): void {
    // The screen centre lands on the table PREVIEW_PLANE_DISTANCE_CM away; if the camera is
    // nearly level the table is dropped so it isn't seen edge-on. The camera looks along `back`.
    const cam = this.cameraObject.getTransform();
    const centre = cam.getWorldPosition().add(cam.back.uniformScale(PREVIEW_PLANE_DISTANCE_CM));
    const drop = Math.max(0, PREVIEW_TABLE_DROP_CM - (cam.getWorldPosition().y - centre.y));
    this.planeOrigin = centre.add(vec3.down().uniformScale(drop));
    const state = this.mouse!;

    this.createEvent("KeyPressEvent").bind(e => {
      if (e.key === Keys.Shift) this.shiftHeld = true;
    });
    this.createEvent("KeyReleaseEvent").bind(e => {
      if (e.key === Keys.Shift) this.shiftHeld = false;
    });
    this.createEvent("HoverEvent").bind(e => {
      if (state.holding || state.bending || state.knob) return;
      this.drums?.hoverAt(this.planePoint(e.getHoverPosition()));
      const ray = this.screenRay(e.getHoverPosition());
      if (ray) {
        const overButton = (this.menu?.hover(ray.origin, ray.direction) ?? false)
          || (this.tutorial?.hoverSkip(ray.origin, ray.direction) ?? false);
        const knob = overButton ? null : this.drums?.knobOnRay(ray.origin, ray.direction) ?? null;
        this.drums?.hoverKnob(knob);
        if (overButton) {
          state.cursor.hide();
          return;
        }
        if (knob) {
          state.cursor.show(knob.centre, this.planeNormal, "string", "Drag along the rim to set the tempo");
          return;
        }
      }
      const picked = ray && this.pickStrand(s => s.nearestToRay(ray.origin, ray.direction), this.stringGrabRadiusCm);
      if (picked) {
        this.showString(state, picked.point);
        return;
      }
      const point = this.planePoint(e.getHoverPosition());
      if (point && this.drums?.drumAt(point)) {
        state.cursor.show(point, this.planeNormal, "string", "Click to play the drum");
      } else if (point) {
        this.showSurface(state, point, this.planeNormal);
        this.prefetch(point, this.planeNormal);
      } else {
        state.cursor.hide();
      }
    });
    this.createEvent("HoverEndEvent").bind(() => state.cursor.hide());
    this.createEvent("TouchStartEvent").bind(e => {
      if (this.mouseTouchId !== null) return;
      this.mouseTouchId = e.getTouchId();
      this.mouseDown(state, e.getTouchPosition());
    });
    this.createEvent("TouchMoveEvent").bind(e => {
      if (e.getTouchId() === this.mouseTouchId) this.mouseMove(state, e.getTouchPosition());
    });
    this.createEvent("TouchEndEvent").bind(e => {
      if (e.getTouchId() !== this.mouseTouchId) return;
      this.mouseTouchId = null;
      this.mouseUp(state, e.getTouchPosition());
    });
  }

  private mouseDown(state: HandState, screen: vec2): void {
    const ray = this.screenRay(screen);
    if (!ray) return;
    const point = this.planePoint(screen);
    this.mousePath.length = 0;
    this.mouseTurn = 0;
    this.mouseTravel = 0;
    this.mouseDrawing = false;
    if (this.menu?.click(ray.origin, ray.direction) || this.tutorial?.clickSkip(ray.origin, ray.direction)) return;
    const knob = this.drums?.knobOnRay(ray.origin, ray.direction);
    if (knob) {
      this.drums!.grabKnob(knob);
      state.knob = true;
      state.cursor.hide();
      return;
    }
    const picked = this.pickStrand(s => s.nearestToRay(ray.origin, ray.direction), this.stringGrabRadiusCm);
    if (picked) {
      this.takeString(state, picked.strand, picked.p, this.closestOnRay(ray, picked.point));
      return;
    }
    if (point && this.drums?.strikeAt(point, this.shiftHeld)) {
      return;
    }
    if (point) {
      this.startStrand(state, point, this.planeNormal);
      this.mousePath.push(point);
    }
  }

  // A drag that keeps turning is a pen drawing a loop, not a pull: the string sinks back
  // into the table and the stroke so far becomes a drum outline.
  private traceMouse(state: HandState, point: vec3): void {
    const path = this.mousePath;
    if (path.length === 0 || point.distance(path[path.length - 1]) < MOUSE_PATH_STEP_CM) return;
    path.push(point);
    this.mouseTravel += point.distance(path[path.length - 2]);
    if (path.length >= 3) {
      const a = path[path.length - 2].sub(path[path.length - 3]);
      const b = point.sub(path[path.length - 2]);
      const n = this.planeNormal;
      this.mouseTurn += Math.atan2(n.dot(a.cross(b)), a.dot(b));
    }
    if (this.mouseDrawing || !this.drums || !state.holding || Math.abs(this.mouseTurn) < DRUM_TURN_RAD
      || this.mouseTravel < DRUM_PATH_CM) return;
    state.holding.retract(this.cameraPosition());
    state.holding = null;
    state.cursor.hide();
    this.mouseDrawing = true;
    this.drums.beginStroke(path[0], this.planeNormal);
    for (let i = 1; i < path.length; i++) this.drums.extendStroke(path[i]);
  }

  private mouseMove(state: HandState, screen: vec2): void {
    if (state.knob) {
      const point = this.planePoint(screen);
      if (point) this.drums!.dragKnob(point);
      return;
    }
    if (this.mouseDrawing) {
      const point = this.planePoint(screen);
      if (point) this.drums!.extendStroke(point);
      return;
    }
    if (state.holding) {
      const point = this.planePoint(screen);
      if (!point) return;
      this.traceMouse(state, point);
      if (!state.holding) return;
      state.holding.holdAt(this.mouseToTip(state.holding, point));
      if (point.distance(state.holding.start.position) >= this.minAttachCm) {
        state.cursor.show(point, this.planeNormal, "connect", "Release to connect");
      } else {
        state.cursor.hide();
      }
    } else if (state.bending) {
      const ray = this.screenRay(screen);
      if (!ray) return;
      const hit = state.bending.nearestToRay(ray.origin, ray.direction);
      const amplitude = state.bending.bendTo(this.closestOnRay(ray, hit.point));
      if (amplitude > 0) this.finishBend(state, amplitude);
    }
  }

  private mouseUp(state: HandState, screen: vec2): void {
    if (state.knob) {
      state.knob = false;
      this.drums!.releaseKnob();
      return;
    }
    if (this.mouseDrawing) {
      this.mouseDrawing = false;
      const point = this.planePoint(screen);
      if (point) this.drums!.extendStroke(point);
      this.drums!.endStroke();
      return;
    }
    if (state.holding) {
      // A mouse can't touch a second surface, so a long drag connects where it ends on the table.
      const point = this.planePoint(screen);
      const strand = state.holding;
      if (point && point.distance(strand.start.position) >= this.minAttachCm) {
        this.connect(state, { position: point, normal: this.planeNormal, at: getTime() });
      } else {
        this.letGo(state);
      }
    } else if (state.bending) {
      this.finishBend(state, state.bending.endBend());
    }
  }

  private screenRay(screen: vec2): { origin: vec3; direction: vec3 } | null {
    if (!this.camera) return null;
    const origin = this.camera.screenSpaceToWorldSpace(screen, 0);
    const direction = this.camera.screenSpaceToWorldSpace(screen, 100).sub(origin).normalize();
    return { origin, direction };
  }

  private closestOnRay(ray: { origin: vec3; direction: vec3 }, point: vec3): vec3 {
    const along = Math.max(0, point.sub(ray.origin).dot(ray.direction));
    return ray.origin.add(ray.direction.uniformScale(along));
  }

  private planePoint(screen: vec2): vec3 | null {
    const ray = this.screenRay(screen);
    if (!ray) return null;
    const denominator = ray.direction.dot(this.planeNormal);
    if (Math.abs(denominator) < 1e-4) return null;
    const t = this.planeOrigin.sub(ray.origin).dot(this.planeNormal) / denominator;
    return t >= 0 ? ray.origin.add(ray.direction.uniformScale(t)) : null;
  }

  // A mouse can only move along the plane, so dragging distance is also used as pull-out height.
  private mouseToTip(strand: TaffyStrand, point: vec3): vec3 {
    const anchor = strand.start.position;
    const drag = point.sub(anchor);
    return anchor.add(drag.uniformScale(0.6)).add(strand.start.normal.uniformScale(drag.length * 0.8));
  }

  // ---------- Specs: both hands, pinch + World Query hit test ----------

  private bindHands(): void {
    for (const side of ["right", "left"] as const) {
      try {
        this.hands.push(this.newHandState(HandInputData.getInstance().getHand(side)));
      } catch (error) {
        print(`[TaffyPull] ${side} hand unavailable: ${error}`);
      }
    }
    try {
      const module = require("LensStudio:WorldQueryModule") as WorldQueryModule;
      const options = HitTestSessionOptions.create();
      // Raw hits track walls better while the hand is moving; smoothing stuck on tabletops.
      options.filter = false;
      this.session = module.createHitTestSessionWithOptions(options);
      this.session.start();
    } catch (error) {
      print(`[TaffyPull] World Query unavailable: ${error}`);
    }
  }

  private updateHand(state: HandState, dt: number): void {
    const hand = state.hand;
    const now = getTime();
    if (!hand || !hand.isTracked() || !hand.indexTip || !hand.thumbTip) {
      if (state.lostAt === null) state.lostAt = now;
      if (now - state.lostAt > TRACKING_GRACE_SEC) this.dropEverything(state);
      state.lastIndex = null;
      state.cursor.hide();
      return;
    }
    state.lostAt = null;

    // A hand drawing or striking a drum belongs to the drums until it lets go.
    if (!state.holding && !state.bending && this.drums?.usesHand(hand.handType)) {
      state.wasPinching = hand.isPinching();
      state.lastIndex = null;
      state.cursor.hide();
      return;
    }

    const index = hand.indexTip.position;
    const pinchPoint = index.add(hand.thumbTip.position).uniformScale(0.5);
    if (state.lastIndex && dt > 0) state.indexVelocity = index.sub(state.lastIndex).uniformScale(1 / dt);
    state.lastIndex = index;

    const rawPinch = hand.isPinching();
    if (rawPinch) state.lastPinchAt = now;
    const pinching = rawPinch || (state.wasPinching && now - state.lastPinchAt < PINCH_RELEASE_GRACE_SEC);
    const pinchStarted = pinching && !state.wasPinching;
    state.wasPinching = pinching;

    if (state.knob) {
      if (pinching) {
        this.drums!.dragKnob(pinchPoint);
      } else {
        state.knob = false;
        this.drums!.releaseKnob();
      }
      state.cursor.hide();
      return;
    }

    this.requestHit(state, pinchPoint, state.holding);
    const hit = this.freshHit(state);
    const nearSurface = hit !== null && this.withinReach(hit, pinchPoint, this.grabRadiusCm);

    if (state.holding) {
      const strand = state.holding;
      const canConnect = hit !== null && this.withinReach(hit, pinchPoint, this.attachRadiusCm)
        && hit.position.distance(strand.start.position) >= this.minAttachCm;
      if (canConnect) {
        state.cursor.show(hit.position, hit.normal, "connect", "Release to connect");
        this.prefetch(hit.position, hit.normal);
      } else {
        state.cursor.hide();
      }
      if (pinching) strand.holdAt(pinchPoint);
      else if (canConnect) this.connect(state, hit);
      else this.letGo(state);
      return;
    }

    if (state.bending) {
      state.cursor.hide();
      if (pinching) {
        const amplitude = state.bending.bendTo(pinchPoint);
        if (amplitude > 0) this.finishBend(state, amplitude);
      } else {
        this.finishBend(state, state.bending.endBend());
      }
      return;
    }

    // A tempo knob near the fingers wins over the surface under it.
    const knob = this.drums?.handlingKnob ? null : this.drums?.knobNear(pinchPoint, 1.5) ?? null;
    if (knob) {
      state.cursor.show(knob.centre, this.towardCamera(knob.centre), "string", "Pinch and drag along the rim: tempo");
      knob.setHover(true);
      if (pinchStarted) {
        this.drums!.grabKnob(knob);
        state.knob = true;
        state.cursor.hide();
      }
      return;
    }

    if (!pinching) this.pokeStrings(state, index);
    const picked = this.pickStrand(s => s.nearest(pinchPoint), this.stringGrabRadiusCm);
    const fingersClose = index.distance(hand.thumbTip.position) < PINCH_READY_CM;
    const ahead = this.airSamplePoint(hand, pinchPoint);
    if (picked) {
      this.showString(state, picked.point);
    } else if (nearSurface) {
      this.showSurface(state, hit.position, hit.normal);
      this.prefetch(hit.position, hit.normal);
    } else if (this.allowAirStrings && (fingersClose || pinching)) {
      const label = this.materialLabel(ahead, "Pinch to pull from here");
      state.cursor.show(pinchPoint, this.towardCamera(pinchPoint), "air", label);
      this.prefetch(ahead, this.towardCamera(ahead));
    } else {
      state.cursor.hide();
    }

    if (!pinchStarted) return;
    if (picked) this.takeString(state, picked.strand, picked.p, pinchPoint);
    else if (nearSurface) this.startStrand(state, hit.position, hit.normal);
    else if (this.allowAirStrings) this.startStrand(state, pinchPoint, this.towardCamera(pinchPoint), ahead);
  }

  // A point just beyond the fingertips, on the object being pinched rather than on the fingers.
  private airSamplePoint(hand: TrackedHand, pinchPoint: vec3): vec3 {
    const finger = hand.indexTip.position.sub(hand.indexMidJoint.position);
    if (finger.lengthSquared < 1e-4) return pinchPoint;
    return pinchPoint.add(finger.normalize().uniformScale(AIR_SAMPLE_AHEAD_CM));
  }

  private towardCamera(point: vec3): vec3 {
    const direction = this.cameraPosition().sub(point);
    return direction.lengthSquared > 1e-6 ? direction.normalize() : vec3.back();
  }

  private showSurface(state: HandState, position: vec3, normal: vec3): void {
    state.cursor.show(position, normal, "surface", this.materialLabel(position, "Pinch to pull"));
  }

  private showString(state: HandState, point: vec3): void {
    state.cursor.show(point, this.towardCamera(point), "string", "Pinch or poke to play");
  }

  private materialLabel(position: vec3, action: string): string {
    if (!this.detector) return action;
    const material = this.detector.materialNear(position);
    if (material) return `${action}\n${material.toLowerCase()}`;
    return this.detector.isClassifying ? `${action}\nreading material…` : action;
  }

  // A fingertip passing through a string plucks it once, harder the faster it moves.
  private pokeStrings(state: HandState, index: vec3): void {
    for (const strand of this.strands) {
      if (strand.phase === "retract") continue;
      const hit = strand.nearest(index);
      const touching = state.touching.indexOf(strand);
      if (touching >= 0) {
        if (hit.distance > this.pokeRadiusCm * 2) state.touching.splice(touching, 1);
        continue;
      }
      if (hit.distance > this.pokeRadiusCm) continue;
      state.touching.push(strand);
      const speed = state.indexVelocity.length;
      const amplitude = Math.min(2.5, Math.max(0.5, speed * 0.02)) * strand.feel.amplitude;
      strand.pluck(hit.p, amplitude, strand.sideToward(state.indexVelocity));
      this.playPluck(strand, hit.p, Math.min(1, 0.3 + speed / 150));
    }
  }

  private requestHit(state: HandState, target: vec3, holding: TaffyStrand | null = null): void {
    const now = getTime();
    if (!this.session || now < state.nextHitAt) return;
    state.nextHitAt = now + HIT_INTERVAL_SEC;
    const origin = this.cameraObject.getTransform().getWorldPosition();
    const toTarget = target.sub(origin);
    if (toTarget.lengthSquared < 1e-6) return;
    const id = ++state.hitSerial;
    // Camera through the fingers — works for tabletops in view.
    this.castHit(state, id, origin, toTarget.normalize(), holding, target);
    // Stretch-forward ray — finds walls/objects ahead of a pulled string, which the camera ray often misses.
    if (holding) {
      const stretch = target.sub(holding.start.position);
      if (stretch.lengthSquared > 1e-4) {
        const dir = stretch.normalize();
        this.castHit(state, id, target.sub(dir.uniformScale(3)), dir, holding, target);
      }
      // Finger-forward ray — short cast past the pinch for nearby vertical surfaces.
      if (state.hand?.indexTip && state.hand.indexMidJoint) {
        const finger = state.hand.indexTip.position.sub(state.hand.indexMidJoint.position);
        if (finger.lengthSquared > 1e-4) {
          this.castHit(state, id, target, finger.normalize(), holding, target);
        }
      }
    }
  }

  private castHit(
    state: HandState,
    serial: number,
    origin: vec3,
    direction: vec3,
    holding: TaffyStrand | null,
    pinch: vec3
  ): void {
    if (!this.session) return;
    this.session.hitTest(origin, origin.add(direction.uniformScale(HIT_MAX_RANGE_CM)), result => {
      if (serial !== state.hitSerial) return;
      if (!result || result.normal.lengthSquared < 1e-4) return;
      let normal = result.normal.normalize();
      if (normal.dot(direction) > 0) normal = normal.uniformScale(-1);
      const candidate: SurfacePoint = { position: result.position, normal, at: getTime() };
      state.hit = this.preferHit(state.hit, candidate, pinch, holding);
    });
  }

  // Keep the hit that is closest to the fingers and faces the string; walls often lose to tabletops otherwise.
  private preferHit(
    current: SurfacePoint | null,
    next: SurfacePoint,
    pinch: vec3,
    holding: TaffyStrand | null
  ): SurfacePoint {
    if (!current || getTime() - current.at > HIT_FRESH_SEC) return next;
    const score = (hit: SurfacePoint): number => {
      const reach = this.reachDistance(hit, pinch);
      let value = 40 - reach;
      if (holding) {
        const toStart = holding.start.position.sub(hit.position);
        if (toStart.lengthSquared > 1e-4) {
          // Surfaces that face the first anchor are better connect targets.
          value += Math.max(0, hit.normal.dot(toStart.normalize())) * 12;
        }
        // Prefer walls/objects over the ground when stretching sideways.
        value += (1 - Math.abs(hit.normal.y)) * 8;
      }
      return value;
    };
    return score(next) >= score(current) ? next : current;
  }

  // Distance to the surface plane, not just the 3D hit point — better for vertical walls.
  private reachDistance(hit: SurfacePoint, point: vec3): number {
    const into = Math.abs(point.sub(hit.position).dot(hit.normal));
    const along = point.sub(hit.position).sub(hit.normal.uniformScale(point.sub(hit.position).dot(hit.normal))).length;
    return Math.max(into, along * 0.5);
  }

  private withinReach(hit: SurfacePoint, point: vec3, radius: number): boolean {
    return this.reachDistance(hit, point) <= radius;
  }

  private freshHit(state: HandState): SurfacePoint | null {
    const hit = state.hit;
    return hit && getTime() - hit.at <= HIT_FRESH_SEC ? hit : null;
  }

  // ---------- Strings ----------

  private pickStrand(
    measure: (strand: TaffyStrand) => { p: number; distance: number; point: vec3 },
    radius: number
  ): { strand: TaffyStrand; p: number; point: vec3 } | null {
    let best: { strand: TaffyStrand; p: number; point: vec3 } | null = null;
    let bestDistance = radius;
    for (const strand of this.strands) {
      if (strand.phase === "retract" || this.isBent(strand)) continue;
      const hit = measure(strand);
      if (hit.distance < bestDistance) {
        best = { strand, p: hit.p, point: hit.point };
        bestDistance = hit.distance;
      }
    }
    return best;
  }

  private isBent(strand: TaffyStrand): boolean {
    return this.allStates().some(s => s.bending === strand);
  }

  private allStates(): HandState[] {
    return this.mouse ? [this.mouse, ...this.hands] : this.hands;
  }

  // Pinching near a connected end picks that end up again; anywhere else pulls the string to pluck it.
  private takeString(state: HandState, strand: TaffyStrand, p: number, point: vec3): void {
    const heldElsewhere = this.allStates().some(s => s.holding === strand);
    if (strand.phase === "attached" && !heldElsewhere && (p < 0.12 || p > 0.88)) {
      strand.detach(p < 0.12);
      state.holding = strand;
      return;
    }
    strand.beginBend(p, point);
    state.bending = strand;
  }

  // `airSample` is set when no surface was found: the string starts at the fingers and takes its
  // look from the object just past them, colour only (a patch there would show the fingers).
  private startStrand(state: HandState, position: vec3, normal: vec3, airSample?: vec3): void {
    const samplePoint = airSample ?? position;
    let appearance = this.appearance(samplePoint, normal);
    if (airSample) appearance = { texture: null, patch: null, color: appearance.color };
    const start: StrandEnd = { position, normal: normal.normalize(), patch: appearance.patch };
    const strand = new TaffyStrand(
      this.getSceneObject(),
      this.baseMaterial,
      this,
      start,
      appearance.texture,
      this.surfaceView(),
      this.rippleMaterial ?? this.baseMaterial
    );
    this.applyMaterial(strand, samplePoint, appearance);
    this.strands.push(strand);
    const c = appearance.color;
    print(`[TaffyPull] New string from ${airSample ? "the air at the fingers" : "a surface"}: colour `
      + `${c ? `${c.x.toFixed(2)} ${c.y.toFixed(2)} ${c.z.toFixed(2)}` : "none"}, texture ${appearance.patch ? "yes" : "no"}`);
    state.holding = strand;
    state.cursor.hide();

    const playable = this.strands.filter(s => s.phase !== "retract");
    if (playable.length > this.maxStrings) {
      const oldest = playable.find(s => s.phase === "attached" && !this.isBent(s));
      if (oldest) oldest.retract(this.cameraPosition());
    }
  }

  private connect(state: HandState, hit: SurfacePoint): void {
    const strand = state.holding!;
    state.holding = null;
    const appearance = this.appearance(hit.position, hit.normal);
    const endColor = appearance.color ? this.toLight(appearance.color) : null;
    strand.attach(
      { position: hit.position, normal: hit.normal, patch: appearance.patch },
      appearance.texture,
      endColor
    );
    // Prefer a side across the string, falling back to world up when the surface is a wall.
    const across = hit.normal.cross(hit.position.sub(strand.start.position));
    const side = across.lengthSquared > 1e-6 ? across.normalize() : strand.sideToward(vec3.up());
    strand.pluck(0.5, 0.8 * strand.feel.amplitude, side);
    this.playPluck(strand, 0.5, 0.45);
    state.cursor.hide();
    this.tutorial?.notify("bridged");
  }

  private letGo(state: HandState): void {
    const strand = state.holding!;
    state.holding = null;
    state.cursor.hide();
    const length = strand.length;
    const middle = strand.pointAt(0.5);
    strand.retract(this.cameraPosition());
    // Longer pulls ring lower, like a longer string; the synth snaps it to the current scale.
    const frequency = Math.max(90, Math.min(1100, 260 * Math.pow(25 / Math.max(length, 3), 0.75)));
    const velocity = Math.min(1, 0.35 + 0.65 * Math.min(1, length / this.maxPullCm));
    this.playNote(strand, frequency, velocity, middle);
    this.tutorial?.notify("pulled");
  }

  private finishBend(state: HandState, amplitude: number): void {
    const strand = state.bending!;
    state.bending = null;
    this.playPluck(strand, strand.lastPluckP, Math.min(1, 0.3 + amplitude / 6));
  }

  private dropEverything(state: HandState): void {
    if (state.holding) this.letGo(state);
    if (state.bending) this.finishBend(state, state.bending.endBend());
    if (state.knob) {
      state.knob = false;
      this.drums?.releaseKnob();
    }
  }

  // Every string sinks back into its surface.
  private clearStrings(): void {
    for (const state of this.allStates()) {
      state.bending?.endBend();
      state.holding = null;
      state.bending = null;
      state.touching.length = 0;
      state.cursor.hide();
    }
    const eye = this.cameraPosition();
    for (const strand of this.strands) {
      if (strand.phase !== "retract" && strand.phase !== "gone") strand.retract(eye);
    }
  }

  // Pitch follows the length from the first surface to the plucked point, like stopping a
  // string there: short segments near the surface ring high, far along the string ring low.
  private playPluck(strand: TaffyStrand, p: number, velocity: number): void {
    const segment = Math.max(2, p * strand.length);
    const frequency = Math.max(80, Math.min(1500, this.referenceHz * (20 / segment)));
    const played = this.playNote(strand, frequency, velocity, strand.pointAt(p));
    print(`[TaffyPull] Pluck ${segment.toFixed(1)} cm from the surface: ${played.toFixed(0)} Hz (${noteName(played)}), `
      + strand.material);
  }

  // Plays the note and bursts note symbols from `at`; returns the frequency actually played.
  private playNote(strand: TaffyStrand, frequency: number, velocity: number, at: vec3): number {
    const played = this.synth ? this.synth.triggerNote(frequency, velocity, strand.material, false, false) : frequency;
    this.notes?.burst(at, strand.lastPluckSide, strand.color, noteName(played), velocity);
    return played;
  }

  // ---------- Surface appearance ----------

  // Live camera view so ripples can lift the real surface instead of a stamped VFX layer.
  private surfaceView(): { texture: Texture | null; uvAt(world: vec3): vec2 | null } | null {
    if (!this.detector?.liveTexture) return null;
    const detector = this.detector;
    return {
      get texture() { return detector.liveTexture; },
      uvAt: (world) => detector.surfaceUV(world)
    };
  }

  private prefetch(position: vec3, normal: vec3): void {
    if (!this.detector) return;
    this.detector.prefetchAppearance(position, normal);
    this.detector.detect(position);
  }

  private appearance(position: vec3, normal: vec3): SurfaceAppearance {
    if (!this.detector) return { texture: null, patch: null, color: null };
    return this.detector.appearanceAt(position, normal);
  }

  private applyMaterial(strand: TaffyStrand, position: vec3, appearance: SurfaceAppearance): void {
    const known = this.detector?.materialNear(position) ?? null;
    strand.setMaterial(known ?? this.material, known !== null, true);
    const sampled = appearance.color;
    const refresh = () => {
      if (!this.colorByMaterial) strand.color = new vec3(this.color.x, this.color.y, this.color.z);
      else if (sampled) strand.color = this.toLight(sampled);
      else if (strand.materialDetected) strand.color = MATERIAL_TINTS[strand.material];
      else strand.color = new vec3(this.color.x, this.color.y, this.color.z);
      // Until a second surface is attached, both lights match the first surface.
      if (!strand.end) strand.endColor = strand.color;
    };
    refresh();
    if (known || !this.detector) return;
    this.detector.detect(position, material => {
      if (strand.phase === "gone") return;
      strand.setMaterial(material, true, false);
      refresh();
    });
  }

  private toLight(color: vec3): vec3 {
    return surfaceLight(color);
  }

  // ---------- Frame ----------

  private update(dt: number): void {
    if (!this.editor) for (const state of this.hands) this.updateHand(state, dt);
    this.updateMenu(dt);
    this.updateTutorial(dt);
    this.notes?.update(dt);
    if (dt <= 0) return;
    for (let i = this.strands.length - 1; i >= 0; i--) {
      const strand = this.strands[i];
      if (!strand.update(dt)) {
        strand.destroy();
        this.strands.splice(i, 1);
        for (const state of this.allStates()) {
          const touching = state.touching.indexOf(strand);
          if (touching >= 0) state.touching.splice(touching, 1);
        }
      }
    }
  }

  private cameraPosition(): vec3 {
    return this.cameraObject.getTransform().getWorldPosition();
  }

  // ---------- Menu ----------

  private updateMenu(dt: number): void {
    if (!this.menu) return;
    if (this.editor) {
      this.menu.updateEditor(dt);
      return;
    }
    const hand = (side: "left" | "right") => this.hands.find(state => state.hand?.handType === side)?.hand ?? null;
    const right = hand("right");
    const pressers = right && right.isTracked() && right.indexTip ? [right.indexTip.position] : [];
    this.menu.updateHand(hand("left"), pressers, dt);
  }

  private indexTips(): vec3[] {
    const tips: vec3[] = [];
    for (const state of this.hands) {
      if (state.hand?.isTracked() && state.hand.indexTip) tips.push(state.hand.indexTip.position);
    }
    return tips;
  }

  private toggleTutorial(): void {
    if (this.tutorial) {
      this.tutorial.skip();
      this.tutorial = null;
    } else {
      this.startTutorial(true);
    }
  }

  // ---------- Tutorial ----------

  private startTutorial(replay = false): void {
    if ((!this.showTutorial && !replay) || !this.ghostHandRig || !this.ghostHandMesh || !this.ghostMaterial) return;
    this.nextStageAt = 0;
    this.stageLostAt = -1;
    const tutorial = new TaffyTutorial(this.getSceneObject(), this.cameraObject, this.baseMaterial,
      this.ghostMaterial, this.ghostHandRig, this.ghostHandMesh, this.editor);
    this.tutorial = tutorial;
    this.tutorialStartedAt = getTime();
    if (this.drums) {
      this.drums.onDrumEvent = kind => this.tutorial?.notify(kind === "placed" ? "drumPlaced" : "drumStruck");
    }
    if (this.editor) {
      const forward = this.flatLook(this.planeNormal);
      tutorial.setStage({
        origin: this.planeOrigin.add(forward.uniformScale(EDITOR_STAGE_AHEAD_CM)),
        normal: this.planeNormal, forward, scale: EDITOR_STAGE_SCALE
      });
    }
  }

  private updateTutorial(dt: number): void {
    const tutorial = this.tutorial;
    if (!tutorial) return;
    if (tutorial.finished) {
      this.tutorial = null;
      return;
    }
    if (!this.editor) {
      if (tutorial.pokeSkip(this.indexTips(), dt)) {
        this.tutorial = null;
        return;
      }
      this.seekStage(tutorial);
    }
    const busy = this.mouseTouchId !== null
      || this.allStates().some(state => state.holding !== null || state.bending !== null || state.knob)
      || (this.drums?.usesHand("left") ?? false) || (this.drums?.usesHand("right") ?? false);
    tutorial.update(dt, busy);
  }

  // Keeps the demonstration on a real surface in view: a tabletop below the line of sight.
  private seekStage(tutorial: TaffyTutorial): void {
    const now = getTime();
    const camera = this.cameraObject.getTransform();
    const eye = camera.getWorldPosition();
    const origin = tutorial.stageOrigin;
    if (origin) {
      const toStage = origin.sub(eye);
      if (toStage.length < 150 && toStage.normalize().dot(camera.back) > 0.5) {
        this.stageLostAt = -1;
        return;
      }
      if (this.stageLostAt < 0) this.stageLostAt = now;
      if (now - this.stageLostAt < STAGE_LOST_SEC) return;
    }
    if (now < this.nextStageAt) return;
    this.nextStageAt = now + STAGE_RETRY_SEC;
    const forward = this.flatLook(vec3.up());
    if (!origin && now - this.tutorialStartedAt > STAGE_FALLBACK_SEC) {
      tutorial.setStage({ origin: eye.add(forward.uniformScale(45)).add(vec3.down().uniformScale(30)), normal: vec3.up(), forward, scale: 1 });
      return;
    }
    if (!this.session) return;
    const direction = forward.uniformScale(Math.cos(STAGE_TILT_RAD)).add(vec3.down().uniformScale(Math.sin(STAGE_TILT_RAD)));
    this.session.hitTest(eye, eye.add(direction.uniformScale(HIT_MAX_RANGE_CM)), result => {
      if (!result || !this.tutorial || result.normal.lengthSquared < 1e-4) return;
      const normal = result.normal.normalize();
      if (normal.y < 0.8) return;
      this.tutorial.setStage({ origin: result.position, normal, forward: this.flatLook(normal), scale: 1 });
      this.stageLostAt = -1;
    });
  }

  // The viewing direction laid flat on a surface with this normal.
  private flatLook(normal: vec3): vec3 {
    const look = this.cameraObject.getTransform().back;
    const flat = look.sub(normal.uniformScale(look.dot(normal)));
    return flat.lengthSquared > 1e-6 ? flat.normalize() : vec3.forward();
  }
}
