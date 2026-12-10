import { HandInputData } from "InteractionKit.lspkg/Providers/HandInputData/HandInputData";
import type TrackedHand from "InteractionKit.lspkg/Providers/HandInputData/TrackedHand";
import { TaffyGeometry } from "./TaffyGeometry";

type SurfacePoint = { position: vec3; normal: vec3; at: number };
type Phase = "idle" | "held" | "release";

const HIT_MAX_RANGE_CM = 250;
const HIT_INTERVAL_SEC = 0.08;
const HIT_FRESH_SEC = 0.3;
const PREVIEW_PLANE_DISTANCE_CM = 50;
const PREVIEW_TABLE_DROP_CM = 8;

@component
export class TaffyPull extends BaseScriptComponent {
  @input cameraObject!: SceneObject;
  @input
  @allowUndefined
  @hint("Optional marker shown where a pinch would grab the surface")
  cursorPrefab: ObjectPrefab;

  @input baseRadiusCm: number = 3.5;
  @input tipRadiusCm: number = 0.25;
  @input @hint("Pull length that counts as fully stretched") maxPullCm: number = 45;
  @input @hint("Beyond this the taffy snaps and springs back") snapPullCm: number = 70;
  @input @hint("Pinch must start within this distance of the surface") grabRadiusCm: number = 6;
  @input springStiffness: number = 260;
  @input springDamping: number = 7;
  @input rings: number = 18;
  @input segments: number = 20;
  @input @widget(new ColorWidget()) color: vec4 = new vec4(0.0, 0.94, 1.0, 0.85);

  private geometry!: TaffyGeometry;
  private visual!: RenderMeshVisual;
  private camera: Camera | null = null;
  private cursor: SceneObject | null = null;

  private phase: Phase = "idle";
  private anchor = vec3.zero();
  private normal = vec3.up();
  private tip = vec3.zero();
  private tipVelocity = vec3.zero();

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
    this.visual = this.getSceneObject().getComponent("Component.RenderMeshVisual");
    this.visual.mesh = this.geometry.mesh;
    this.visual.mainPassOverrides.baseColor = this.color;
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

  private start(): void {
    this.camera = this.cameraObject.getComponent("Component.Camera");
    if (this.editor) {
      this.bindMouse();
    } else {
      this.bindHands();
    }
    print(`[TaffyPull] Ready (${this.editor ? "mouse on preview plane" : "hand pinch + World Query"})`);
  }

  // ---------- Desktop Preview: mouse drag on a camera-facing plane ----------

  private bindMouse(): void {
    // A horizontal "tabletop" in front of and below the viewer, so pulls are seen from the side
    // the way real surfaces are on Specs. The camera looks along `back`.
    // The screen centre lands on the table PREVIEW_PLANE_DISTANCE_CM away; if the camera is
    // nearly level the table is dropped so it isn't seen edge-on.
    const cam = this.cameraObject.getTransform();
    this.planeNormal = vec3.up();
    const centre = cam.getWorldPosition().add(cam.back.uniformScale(PREVIEW_PLANE_DISTANCE_CM));
    const drop = Math.max(0, PREVIEW_TABLE_DROP_CM - (cam.getWorldPosition().y - centre.y));
    this.planeOrigin = centre.add(vec3.down().uniformScale(drop));

    this.createEvent("HoverEvent").bind(e => {
      if (this.phase === "held") return;
      const point = this.planePoint(e.getHoverPosition());
      this.showCursor(point);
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

  // ---------- Shared pull / release behaviour ----------

  private grab(position: vec3, normal: vec3): void {
    this.anchor = position;
    this.normal = normal.normalize();
    this.tip = position.add(this.normal.uniformScale(0.5));
    this.tipVelocity = vec3.zero();
    this.phase = "held";
    const distance = position.distance(this.cameraObject.getTransform().getWorldPosition());
    print(`[TaffyPull] Grab at ${position} (${distance.toFixed(0)} cm from camera)`);
    this.showCursor(null);
    this.visual.enabled = true;
    this.redraw();
  }

  private hold(target: vec3): void {
    const dt = getDeltaTime();
    if (dt > 0) this.tipVelocity = target.sub(this.tip).uniformScale(1 / dt);
    this.tip = target;
    if (this.tip.distance(this.anchor) > this.snapPullCm) {
      this.release();
      return;
    }
    this.redraw();
  }

  private release(): void {
    this.phase = "release";
  }

  private update(dt: number): void {
    if (!this.editor) this.updateHand();
    if (this.phase !== "release" || dt <= 0) return;

    const step = Math.min(dt, 1 / 30);
    const offset = this.tip.sub(this.anchor);
    const accel = offset.uniformScale(-this.springStiffness).sub(this.tipVelocity.uniformScale(this.springDamping));
    this.tipVelocity = this.tipVelocity.add(accel.uniformScale(step));
    this.tip = this.tip.add(this.tipVelocity.uniformScale(step));

    // Bounce off the surface instead of sinking through it.
    const height = this.tip.sub(this.anchor).dot(this.normal);
    if (height < 0) {
      this.tip = this.tip.sub(this.normal.uniformScale(height));
      const into = this.tipVelocity.dot(this.normal);
      if (into < 0) this.tipVelocity = this.tipVelocity.sub(this.normal.uniformScale(into * 1.5));
    }

    if (this.tip.distance(this.anchor) < 0.3 && this.tipVelocity.length < 3) {
      this.phase = "idle";
      this.visual.enabled = false;
      return;
    }
    this.redraw();
  }

  private redraw(): void {
    const length = this.tip.distance(this.anchor);
    const stretch = Math.min(1, length / this.maxPullCm);
    // Base radius grows in from nothing over the first few cm so the grab doesn't pop.
    const grow = Math.min(1, length / 4);
    this.geometry.update({
      anchor: this.anchor,
      normal: this.normal,
      tip: this.tip,
      baseRadius: Math.max(this.tipRadiusCm, this.baseRadiusCm * grow * (1 - 0.35 * stretch)),
      tipRadius: this.tipRadiusCm,
      stretch
    });
  }

  private showCursor(position: vec3 | null): void {
    if (!this.cursor) return;
    this.cursor.enabled = position !== null;
    if (position) this.cursor.getTransform().setWorldPosition(position);
  }
}
