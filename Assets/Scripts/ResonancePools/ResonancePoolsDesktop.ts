import { recognizeCircle } from "./CircleRecognition";
import type { DrawnCircle, SurfacePoint } from "./CircleRecognition";
import { DrumManager } from "./DrumManager";
import type { Drum, DrumHit } from "./DrumManager";
import { DrumRenderer } from "./DrumRenderer";
import { DrumAudio } from "./DrumAudio";
import { DrumHarmony, tomNote } from "./DrumHarmony";
import { SpatialDrumHands } from "./SpatialDrumHands";
import type { PoolHand } from "./SpatialDrumHands";
import type { SurfacePlane } from "./SurfacePlane";
import { TomSampleBank } from "./TomSampleBank";
import { WorldSurfaceQuery } from "../WorldSurfaceQuery";
import { SpatialHandRouter } from "../SpatialHandRouter";
import { HandInputData } from "InteractionKit.lspkg/Providers/HandInputData/HandInputData";
import type TrackedHand from "InteractionKit.lspkg/Providers/HandInputData/TrackedHand";

const SAMPLE_SPACING_CM = 0.45;
const MAX_STROKE_POINTS = 512;
const CLICK_SLOP_CM = 1.1;

@component
export class ResonancePoolsDesktop extends BaseScriptComponent {
  @input sourceCameraObject!: SceneObject;
  @input instrumentRoot!: SceneObject;
  @input material!: Material;
  @input liquidMaterial!: Material;
  @input drumSamples!: AudioTrackAsset;
  @input drumOutput!: AudioTrackAsset;
  @input handRouter!: SpatialHandRouter;
  @input
  @hint("Use the top-down mouse view in Lens Studio. SPECS always uses the world-tracked camera.")
  desktopTopDown: boolean = false;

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
    if (!tracking || !this.handRouter || !this.drumSamples) {
      print("[Resonance Pools] Missing world tracking, hand router or recorded toms.");
      return;
    }
    this.view = new DrumRenderer(this.getSceneObject(), source.renderLayer, this.material, this.liquidMaterial, false);
    try {
      this.handRouter.synthEngine.setTomBank(new TomSampleBank(this.drumSamples));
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
      (hit, strong) => this.strike(hit, strong),
      () => this.reset()
    );
    this.spatial = spatial;
    this.handRouter.resonancePoolInput = {
      update: (dt, blocked, stringHand) => {
        const status = tracking.getNativeARTrackingState();
        if (blocked || tracking.getActualDeviceTrackingMode() !== DeviceTrackingMode.World ||
            (status !== NativeARTrackingState.Normal && status !== NativeARTrackingState.Unsupported)) {
          spatial.cancelInput();
          return;
        }
        const eye = this.sourceCameraObject.getTransform().getWorldPosition();
        spatial.update(stringHand === "left" ? null : this.readHand(left),
          stringHand === "right" ? null : this.readHand(right), eye, getTime(), dt);
      },
      usesHand: side => spatial.usesHand(side),
      isDrawingWith: side => spatial.isDrawingWith(side)
    };
    this.createEvent("WorldTrackingResetEvent").bind(() => this.reset());
    this.createEvent("UpdateEvent").bind(() => this.view.update(getTime()));
    print("[Resonance Pools] Spatial ready");
  }
  private readHand(hand: TrackedHand): PoolHand | null {
    if (!hand.isTracked() || !hand.indexTip || !hand.middleTip || !hand.thumbTip) return null;
    const tip = hand.indexTip.position;
    const middlePinchCm = hand.middleTip.position.distance(hand.thumbTip.position);
    if (!Number.isFinite(tip.x + tip.y + tip.z) || !Number.isFinite(middlePinchCm)) return null;
    return { tip, middlePinchCm, indexPinching: hand.isPinching() };
  }
  private restoreInstrument(): void {
    this.audio?.clear();
    this.harmony.clear();
    this.shiftHeld = false;
    if (this.spatial) {
      this.spatial.cancelInput();
      this.handRouter.resonancePoolInput = null;
      this.handRouter.synthEngine.setTomBank(null);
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
  private strike(hit: DrumHit, strong: boolean): void {
    const time = getTime();
    const note = tomNote(hit);
    if (this.spatial) this.handRouter.synthEngine.triggerTom(note.index, strong);
    else this.audio?.strike(note.index, strong);
    this.view.strike(hit.drum, hit.local, time);
    this.harmony.strike(hit, time, (name, a, b, c) => {
      this.view.strike(a.drum, a.local, time, true);
      this.view.strike(b.drum, b.local, time, true);
      this.view.strike(c.drum, c.local, time, true);
      print(`[Resonance Pools] chord ${name}`);
    });
    print("[Resonance Pools] hit " + JSON.stringify({
      drumId: hit.drum.id, note: note.name, frequencyHz: note.hz, strong, localHitCm: hit.local
    }));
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
    const drum = this.drums.add(circle, plane);
    if (typeof drum === "string") {
      print(`[Resonance Pools] rejected ${drum}`);
      return;
    }
    this.view.showDrum(drum.slot, drum);
    const normal = plane?.normal;
    print("[Resonance Pools] placed " + JSON.stringify({
      id: drum.id, center: drum.center, radius: drum.radius,
      normal: normal ? [normal.x, normal.y, normal.z] : undefined
    }));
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
      this.handRouter.synthEngine.clearTomVoices();
    }
    this.harmony.clear();
    this.drums.clear();
    this.view.clear();
    print("[Resonance Pools] reset");
  }
}
