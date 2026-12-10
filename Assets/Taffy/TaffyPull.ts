import { HandInputData } from "InteractionKit.lspkg/Providers/HandInputData/HandInputData";
import type TrackedHand from "InteractionKit.lspkg/Providers/HandInputData/TrackedHand";
import { ModalSynthEngine } from "../Scripts/ModalSynthEngine";
import type { MaterialPreset } from "../Scripts/ModalSynthEngine";
import { MaterialDetector } from "./MaterialDetector";
import { TaffyGeometry, TaffyShape } from "./TaffyGeometry";

type SurfacePoint = { position: vec3; normal: vec3; at: number };
type Phase = "idle" | "held" | "release";

const HIT_MAX_RANGE_CM = 250;
const HIT_INTERVAL_SEC = 0.08;
const HIT_FRESH_SEC = 0.3;
const PREVIEW_PLANE_DISTANCE_CM = 50;
const PREVIEW_TABLE_DROP_CM = 8;
const MATERIALS: MaterialPreset[] = ["WOOD", "GLASS", "METAL", "FABRIC", "PLASTIC"];
// Multipliers on the inspector tuning; decay is the twang's exponential rate per second.
type MaterialFeel = {
  twangHz: number; decay: number; amplitude: number;
  stiffness: number; damping: number; lag: number; thickness: number;
};
const MATERIAL_FEEL: Record<MaterialPreset, MaterialFeel> = {
  WOOD: { twangHz: 1, decay: 3.2, amplitude: 1, stiffness: 1, damping: 1, lag: 1, thickness: 1 },
  GLASS: { twangHz: 1.6, decay: 2, amplitude: 0.7, stiffness: 1.3, damping: 0.8, lag: 0.6, thickness: 0.8 },
  METAL: { twangHz: 2, decay: 1.2, amplitude: 0.6, stiffness: 1.6, damping: 0.6, lag: 0.4, thickness: 0.7 },
  FABRIC: { twangHz: 0.45, decay: 7, amplitude: 1.5, stiffness: 0.5, damping: 1.6, lag: 1.6, thickness: 1.3 },
  PLASTIC: { twangHz: 1.2, decay: 4.5, amplitude: 0.9, stiffness: 1.1, damping: 1.1, lag: 0.9, thickness: 1 }
};
const MATERIAL_TINTS: Record<MaterialPreset, vec3> = {
  WOOD: new vec3(1.0, 0.62, 0.25),
  GLASS: new vec3(0.55, 0.9, 1.0),
  METAL: new vec3(0.75, 0.82, 1.0),
  FABRIC: new vec3(1.0, 0.45, 0.7),
  PLASTIC: new vec3(0.4, 1.0, 0.5)
};

@component
export class TaffyPull extends BaseScriptComponent {
  @input cameraObject!: SceneObject;
  @input
  @allowUndefined
  @hint("Optional marker shown where a pinch would grab the surface")
  cursorPrefab: ObjectPrefab;
  @input
  @allowUndefined
  @hint("Optional synth; plays a note when the taffy is released")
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
  @hint("Optional; detects the real surface material from the camera")
  detector: MaterialDetector;
  @input @hint("Tint the ghost by the detected material") colorByMaterial: boolean = true;

  @input baseRadiusCm: number = 3.5;
  @input tipRadiusCm: number = 0.12;
  @input @hint("Length of the thick flare before it becomes string") coneLengthCm: number = 5;
  @input @hint("Pull length that counts as fully stretched") maxPullCm: number = 45;
  @input @hint("Beyond this the taffy snaps and springs back") snapPullCm: number = 70;
  @input @hint("Pinch must start within this distance of the surface") grabRadiusCm: number = 6;
  @input springStiffness: number = 140;
  @input springDamping: number = 9;
  @input @hint("How loosely the strand trails the hand (0 = rigid)") lag: number = 0.55;
  @input @hint("Visible twang frequency on release, in Hz") twangHz: number = 9;
  @input rings: number = 22;
  @input segments: number = 20;
  @input @widget(new ColorWidget()) color: vec4 = new vec4(0.0, 0.94, 1.0, 1.0);

  private geometry!: TaffyGeometry;
  private visual!: RenderMeshVisual;
  private camera: Camera | null = null;
  private cursor: SceneObject | null = null;

  private phase: Phase = "idle";
  private anchor = vec3.zero();
  private normal = vec3.up();
  private tip = vec3.zero();
  private tipTarget = vec3.zero();
  private tipVelocity = vec3.zero();

  private targets: vec3[] = [];
  private previousTargets: vec3[] = [];
  private offsets: vec3[] = [];
  private offsetVelocities: vec3[] = [];
  private centres: vec3[] = [];

  private releasedAt = 0;
  private twangAmplitude = 0;
  private twangSide = vec3.right();
  private energy = 0;
  private anchorMaterial: MaterialPreset = "WOOD";
  private materialDetected = false;
  private grabSerial = 0;
  private thickness = 1;

  private hand: TrackedHand | null = null;
  private wasPinching = false;
  private session: HitTestSession | null = null;
  private hoverHit: SurfacePoint | null = null;
  private nextHitAt = 0;
  private hitSerial = 0;

  private editor = false;
  private mouseTouchId: number | null = null;
  private planeOrigin = vec3.zero();
  private planeNormal = vec3.up();

  onAwake(): void {
    const transform = this.getSceneObject().getTransform();
    transform.setWorldPosition(vec3.zero());
    transform.setWorldRotation(quat.quatIdentity());
    transform.setWorldScale(vec3.one());

    this.geometry = new TaffyGeometry(Math.max(4, this.rings), Math.max(6, this.segments));
    for (let i = 0; i < this.geometry.rings; i++) {
      this.targets.push(vec3.zero());
      this.previousTargets.push(vec3.zero());
      this.offsets.push(vec3.zero());
      this.offsetVelocities.push(vec3.zero());
      this.centres.push(vec3.zero());
    }
    this.visual = this.getSceneObject().getComponent("Component.RenderMeshVisual");
    this.visual.mesh = this.geometry.mesh;
    this.visual.enabled = false;

    if (this.cursorPrefab) {
      this.cursor = this.cursorPrefab.instantiate(this.getSceneObject());
      this.cursor.name = "Taffy Grab Cursor";
      this.cursor.enabled = false;
    }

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
      this.bindMouse();
    } else {
      this.bindHands();
    }
    print(`[TaffyPull] Ready (${this.editor ? "mouse on preview plane" : "hand pinch + World Query"})`);
  }

  // ---------- Desktop Preview: mouse drag on a test tabletop ----------

  private bindMouse(): void {
    // The screen centre lands on the table PREVIEW_PLANE_DISTANCE_CM away; if the camera is
    // nearly level the table is dropped so it isn't seen edge-on. The camera looks along `back`.
    const cam = this.cameraObject.getTransform();
    this.planeNormal = vec3.up();
    const centre = cam.getWorldPosition().add(cam.back.uniformScale(PREVIEW_PLANE_DISTANCE_CM));
    const drop = Math.max(0, PREVIEW_TABLE_DROP_CM - (cam.getWorldPosition().y - centre.y));
    this.planeOrigin = centre.add(vec3.down().uniformScale(drop));

    this.createEvent("HoverEvent").bind(e => {
      if (this.phase === "held") return;
      this.showCursor(this.planePoint(e.getHoverPosition()));
    });
    this.createEvent("HoverEndEvent").bind(() => this.showCursor(null));
    this.createEvent("TouchStartEvent").bind(e => {
      if (this.mouseTouchId !== null) return;
      const point = this.planePoint(e.getTouchPosition());
      if (!point) return;
      this.mouseTouchId = e.getTouchId();
      this.grab(point, this.planeNormal);
    });
    this.createEvent("TouchMoveEvent").bind(e => {
      if (e.getTouchId() !== this.mouseTouchId || this.phase !== "held") return;
      const point = this.planePoint(e.getTouchPosition());
      if (point) this.hold(this.mouseToTip(point));
    });
    this.createEvent("TouchEndEvent").bind(e => {
      if (e.getTouchId() !== this.mouseTouchId) return;
      this.mouseTouchId = null;
      if (this.phase === "held") this.release();
    });
  }

  private planePoint(screen: vec2): vec3 | null {
    if (!this.camera) return null;
    const near = this.camera.screenSpaceToWorldSpace(screen, 0);
    const ray = this.camera.screenSpaceToWorldSpace(screen, 100).sub(near);
    const denominator = ray.dot(this.planeNormal);
    if (Math.abs(denominator) < 1e-4) return null;
    const t = this.planeOrigin.sub(near).dot(this.planeNormal) / denominator;
    return t >= 0 ? near.add(ray.uniformScale(t)) : null;
  }

  // A mouse can only move along the plane, so dragging distance is also used as pull-out height.
  private mouseToTip(point: vec3): vec3 {
    const drag = point.sub(this.anchor);
    return this.anchor.add(drag.uniformScale(0.6)).add(this.normal.uniformScale(drag.length * 0.8));
  }

  // ---------- Specs: dominant-hand pinch + World Query hit test ----------

  private bindHands(): void {
    try {
      this.hand = HandInputData.getInstance().getHand("right");
    } catch (error) {
      print(`[TaffyPull] Hand tracking unavailable: ${error}`);
    }
    try {
      const module = require("LensStudio:WorldQueryModule") as WorldQueryModule;
      const options = HitTestSessionOptions.create();
      options.filter = true;
      this.session = module.createHitTestSessionWithOptions(options);
      this.session.start();
    } catch (error) {
      print(`[TaffyPull] World Query unavailable: ${error}`);
    }
  }

  private updateHand(): void {
    const hand = this.hand;
    if (!hand || !hand.isTracked() || !hand.indexTip || !hand.thumbTip) {
      if (this.phase === "held") this.release();
      this.wasPinching = false;
      this.showCursor(null);
      return;
    }
    const pinchPoint = hand.indexTip.position.add(hand.thumbTip.position).uniformScale(0.5);
    const pinching = hand.isPinching();

    if (this.phase === "held") {
      if (pinching) this.hold(pinchPoint);
      else this.release();
    } else {
      this.requestHit(pinchPoint);
      const hit = this.freshHit();
      const grabbable = hit !== null && hit.position.distance(pinchPoint) <= this.grabRadiusCm;
      this.showCursor(grabbable ? hit.position : null);
      if (grabbable) this.detector?.detect(hit.position);
      if (pinching && !this.wasPinching && grabbable) this.grab(hit.position, hit.normal);
    }
    this.wasPinching = pinching;
  }

  private requestHit(target: vec3): void {
    const now = getTime();
    if (!this.session || now < this.nextHitAt) return;
    this.nextHitAt = now + HIT_INTERVAL_SEC;
    const origin = this.cameraObject.getTransform().getWorldPosition();
    const direction = target.sub(origin).normalize();
    const id = ++this.hitSerial;
    this.session.hitTest(origin, origin.add(direction.uniformScale(HIT_MAX_RANGE_CM)), result => {
      if (id !== this.hitSerial) return;
      if (!result || result.normal.lengthSquared < 1e-4) {
        this.hoverHit = null;
        return;
      }
      let normal = result.normal.normalize();
      if (normal.dot(direction) > 0) normal = normal.uniformScale(-1);
      this.hoverHit = { position: result.position, normal, at: getTime() };
    });
  }

  private freshHit(): SurfacePoint | null {
    const hit = this.hoverHit;
    return hit && getTime() - hit.at <= HIT_FRESH_SEC ? hit : null;
  }

  // ---------- Pull, release and secondary motion ----------

  private grab(position: vec3, normal: vec3): void {
    this.anchor = position;
    this.normal = normal.normalize();
    this.tip = position.add(this.normal.uniformScale(0.5));
    this.tipTarget = this.tip;
    this.tipVelocity = vec3.zero();
    this.twangAmplitude = 0;
    for (let i = 0; i < this.offsets.length; i++) {
      this.offsets[i] = vec3.zero();
      this.offsetVelocities[i] = vec3.zero();
    }
    this.geometry.centreline(this.shape(), this.targets);
    for (let i = 0; i < this.targets.length; i++) this.previousTargets[i] = this.targets[i];
    this.phase = "held";
    this.showCursor(null);
    this.visual.enabled = true;
    this.pickMaterial(position);
    this.thickness = this.feel.thickness;
  }

  private get feel(): MaterialFeel {
    return MATERIAL_FEEL[this.anchorMaterial];
  }

  private pickMaterial(position: vec3): void {
    const serial = ++this.grabSerial;
    const known = this.detector?.materialNear(position) ?? null;
    this.anchorMaterial = known ?? this.material;
    this.materialDetected = known !== null;
    if (known || !this.detector) return;
    this.detector.detect(position, material => {
      if (serial !== this.grabSerial) return;
      this.anchorMaterial = material;
      this.materialDetected = true;
    });
  }

  private hold(target: vec3): void {
    this.tipTarget = target;
    if (target.distance(this.anchor) > this.snapPullCm) this.release();
  }

  private release(): void {
    if (this.phase !== "held") return;
    const length = this.tip.distance(this.anchor);
    const stretch = Math.min(1, length / this.maxPullCm);
    this.phase = "release";
    this.releasedAt = getTime();
    this.twangAmplitude = Math.min(3.5, 0.6 + length * 0.07) * this.feel.amplitude;
    this.energy = 1.6;

    const axis = this.tip.sub(this.anchor);
    const toCamera = this.cameraObject.getTransform().getWorldPosition().sub(this.anchor);
    const side = axis.cross(toCamera);
    this.twangSide = side.lengthSquared > 1e-6 ? side.normalize() : this.normal.cross(vec3.right()).normalize();

    if (this.synth) {
      // Longer pulls ring lower, like a longer string; the synth snaps it to the current scale.
      const frequency = Math.max(90, Math.min(1100, 260 * Math.pow(25 / Math.max(length, 3), 0.75)));
      const velocity = Math.min(1, 0.35 + 0.65 * stretch);
      this.synth.triggerNote(frequency, velocity, this.anchorMaterial, false, false);
    }
  }

  private update(dt: number): void {
    if (!this.editor) this.updateHand();
    if (this.phase === "idle" || dt <= 0) return;
    const step = Math.min(dt, 1 / 30);

    if (this.phase === "held") {
      this.tipVelocity = this.tipTarget.sub(this.tip).uniformScale(1 / step);
      this.tip = this.tipTarget;
      this.energy = 0.8 + 0.5 * Math.min(1, this.tip.distance(this.anchor) / this.maxPullCm);
    } else {
      this.springTipHome(step);
      // Ringing materials keep glowing longer.
      this.energy = Math.max(0.5, this.energy - step * 0.47 * this.feel.decay);
      if (this.tip.distance(this.anchor) < 0.3 && this.tipVelocity.length < 3) {
        this.phase = "idle";
        this.visual.enabled = false;
        return;
      }
    }

    // Ease thickness so a late detection result doesn't pop the shape.
    this.thickness += (this.feel.thickness - this.thickness) * Math.min(1, step * 6);
    const shape = this.shape();
    this.geometry.centreline(shape, this.targets);
    this.updateCentres(step);
    this.geometry.update(shape, this.centres);
    const tint = this.colorByMaterial && this.materialDetected
      ? MATERIAL_TINTS[this.anchorMaterial]
      : new vec3(this.color.x, this.color.y, this.color.z);
    this.visual.mainPassOverrides.baseColor = new vec4(tint.x, tint.y, tint.z, this.energy);
  }

  private springTipHome(step: number): void {
    const offset = this.tip.sub(this.anchor);
    const feel = this.feel;
    const accel = offset.uniformScale(-this.springStiffness * feel.stiffness)
      .sub(this.tipVelocity.uniformScale(this.springDamping * feel.damping));
    this.tipVelocity = this.tipVelocity.add(accel.uniformScale(step));
    this.tip = this.tip.add(this.tipVelocity.uniformScale(step));

    // Bounce off the surface instead of sinking through it.
    const height = this.tip.sub(this.anchor).dot(this.normal);
    if (height < 0) {
      this.tip = this.tip.sub(this.normal.uniformScale(height));
      const into = this.tipVelocity.dot(this.normal);
      if (into < 0) this.tipVelocity = this.tipVelocity.sub(this.normal.uniformScale(into * 1.5));
    }
  }

  // Each ring trails its rest position on a damped spring, pinned at the surface (and at the
  // hand while held), plus a decaying standing-wave twang after release.
  private updateCentres(step: number): void {
    const held = this.phase === "held";
    const sinceRelease = getTime() - this.releasedAt;
    const feel = this.feel;
    const twang = held ? 0 : this.twangAmplitude * Math.exp(-sinceRelease * feel.decay)
      * Math.sin(sinceRelease * this.twangHz * feel.twangHz * Math.PI * 2);
    const stiffness = 90 * feel.stiffness;
    const damping = 11 * feel.damping;
    const lag = Math.min(0.9, this.lag * feel.lag);

    for (let i = 0; i < this.targets.length; i++) {
      const t = this.geometry.ringT[i];
      const pin = held ? Math.sin(Math.PI * t) : Math.pow(t, 0.8);
      const moved = this.targets[i].sub(this.previousTargets[i]);
      this.previousTargets[i] = this.targets[i];

      let offset = this.offsets[i].sub(moved.uniformScale(lag));
      let velocity = this.offsetVelocities[i];
      const accel = offset.uniformScale(-stiffness).sub(velocity.uniformScale(damping));
      velocity = velocity.add(accel.uniformScale(step));
      offset = offset.add(velocity.uniformScale(step));
      this.offsets[i] = offset;
      this.offsetVelocities[i] = velocity;

      const wave = this.twangSide.uniformScale(twang * Math.sin(Math.PI * t));
      this.centres[i] = this.targets[i].add(offset.uniformScale(pin)).add(wave);
    }
  }

  private shape(): TaffyShape {
    const length = this.tip.distance(this.anchor);
    const stretch = Math.min(1, length / this.maxPullCm);
    // Base radius grows in over the first few cm so the grab doesn't pop.
    const grow = Math.min(1, length / 4);
    return {
      anchor: this.anchor,
      normal: this.normal,
      tip: this.tip,
      baseRadius: Math.max(this.tipRadiusCm, this.baseRadiusCm * this.thickness * grow * (1 - 0.3 * stretch)),
      tipRadius: this.tipRadiusCm * this.thickness,
      coneLength: this.coneLengthCm,
      stretch
    };
  }

  private showCursor(position: vec3 | null): void {
    if (!this.cursor) return;
    this.cursor.enabled = position !== null;
    if (position) this.cursor.getTransform().setWorldPosition(position);
  }
}
