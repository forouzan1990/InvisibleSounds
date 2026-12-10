/**
 * SpatialHandRouter.ts
 * Connects InteractionKit 4.0 stereo hand tracking to:
 *  1. 3-second diegetic affordance UI (BridgeVisualizer)
 *  2. Two-object pinch-drag latching, mid-span plucking, and surface poking (TensionBridgeController)
 *  3. Palm-up diegetic micro-menu (Orb_Loop, Orb_Mood, Orb_Clear)
 */
import { AnchorNode, HarmonyScale, TensionBridgeController } from "./TensionBridgeController";
import { BridgeVisualizer } from "./BridgeVisualizer";
import { LOOP_STEPS, ModalSynthEngine } from "./ModalSynthEngine";
import type { LoopState, ScaleMood } from "./ModalSynthEngine";
import { AcousticEnsembleBootstrap } from "./AcousticEnsembleBootstrap";
import { HandInputData } from "InteractionKit.lspkg/Providers/HandInputData/HandInputData";
import type TrackedHand from "InteractionKit.lspkg/Providers/HandInputData/TrackedHand";

export type MenuAction = "loop" | "mood" | "clear";
type MenuOrb = { action: MenuAction; object: SceneObject; visual: RenderMeshVisual; label: Text };
const MOOD_NAMES: Record<ScaleMood, HarmonyScale> = {
  PENTATONIC: HarmonyScale.Pentatonic,
  LYDIAN: HarmonyScale.Lydian,
  DORIAN: HarmonyScale.Dorian
};
const LOOP_NAMES: Record<LoopState, string> = {
  idle: "Ready", recording: "Recording", playing: "Playing", overdubbing: "Overdubbing", paused: "Paused"
};
const ORB_DIAMETER_CM = 1.8;
const ORB_HIT_RADIUS_CM = 2;
const PALM_FACING_ANGLE = Math.acos(0.75) * 180 / Math.PI;

@component
export class SpatialHandRouter extends BaseScriptComponent {
  @input
  bootstrap!: AcousticEnsembleBootstrap;
  @input
  bridgeController!: TensionBridgeController;
  @input
  bridgeVisualizer!: BridgeVisualizer;
  @input
  synthEngine!: ModalSynthEngine;
  @input
  @hint("Camera SceneObject for Palm-Up Micro-Menu facing check")
  cameraObject!: SceneObject;
  @input
  @hint("Parent SceneObject of the 3 palm micro-menu orbs")
  palmMicroMenu!: SceneObject;
  @input
  orbLoop!: SceneObject;
  @input
  orbMood!: SceneObject;
  @input
  orbClear!: SceneObject;
  @input
  @hint("Dominant hand ('right' or 'left') used for primary pinch-drag & plucking")
  dominantHandSide: string = "right";
  private handProvider: HandInputData | null = null;
  private dominantHand: TrackedHand | null = null;
  private nonDominantHand: TrackedHand | null = null;
  // Drag & Interaction State
  private wasPinching: boolean = true;
  private activeSourceAnchorId: string | null = null;
  private desktopInputActive: boolean = false;
  private pokeCooldowns: Map<string, number> = new Map();
  private menuActionCooldown: number = 0;
  private menuCamera: Camera | null = null;
  private readonly menuOrbs: MenuOrb[] = [];
  private hoveredOrb: MenuAction | null = null;
  private lastMenuHighlight: MenuAction | null | undefined;
  private nativeMenuContact = false;
  private lastMenuMood: ScaleMood | null = null;
  private lastMenuLoopState: LoopState | null = null;
  private lastMenuLoopStep = -1;
  // Diegetic Palm Menu Colors
  private readonly COLOR_LOOP_IDLE = new vec4(0.0, 0.94, 1.0, 0.9); // #00F0FF
  private readonly COLOR_LOOP_REC = new vec4(1.0, 0.3, 0.43, 0.98); // #FF4D6D
  private readonly COLOR_LOOP_PLAY = new vec4(0.18, 0.90, 0.62, 0.92); // #2EE59D
  private readonly COLOR_LOOP_PAUSE = new vec4(0.44, 0.66, 0.86, 0.95);
  private readonly COLOR_MOOD_PENTA = new vec4(0.18, 0.9, 0.62, 0.92); // #2EE59D
  private readonly COLOR_MOOD_LYDIAN = new vec4(0.7, 0.53, 1.0, 0.92); // #B388FF
  private readonly COLOR_MOOD_DORIAN = new vec4(1.0, 0.7, 0.28, 0.92); // #FFB347
  private readonly COLOR_CLEAR = new vec4(1.0, 0.62, 0.11, 0.92); // #FF9F1C
  private readonly COLOR_HOVER = new vec4(0.87, 0.99, 1, 1);
  onAwake(): void {
    try {
      this.handProvider = HandInputData.getInstance();
      const isRightDom = this.dominantHandSide.toLowerCase() !== "left";
      this.dominantHand = isRightDom
        ? this.handProvider.getHand("right")
        : this.handProvider.getHand("left");
      this.nonDominantHand = isRightDom
        ? this.handProvider.getHand("left")
        : this.handProvider.getHand("right");
    } catch (e) {
      print(`[SpatialHandRouter] InteractionKit HandInputData unavailable in current environment: ${e}`);
    }
    this.initializeMenu();
    this.createEvent("UpdateEvent").bind((eventData) => {
      this.onUpdate(eventData.getDeltaTime());
    });
  }
  private onUpdate(dt: number): void {
    if (this.menuActionCooldown > 0) {
      this.menuActionCooldown = Math.max(0, this.menuActionCooldown - dt);
    }
    this.pokeCooldowns.forEach((val, key) => {
      if (val - dt <= 0) {
        this.pokeCooldowns.delete(key);
      } else {
        this.pokeCooldowns.set(key, val - dt);
      }
    });
    if (!this.desktopInputActive && !this.processNonDominantPalmMenu()) this.processDominantHand(dt);
    if (this.palmMicroMenu?.enabled) this.updateMenuAppearance();
  }
  // =========================================================================
  // 1. Dominant Hand: Proximity Halo -> Pinch Drag -> Latch -> Pluck / Poke
  // =========================================================================
  private processDominantHand(dt: number): void {
    const hand = this.dominantHand;
    if (!hand || !hand.isTracked() || !hand.indexTip || !hand.thumbTip) {
      this.cancelDominantInput();
      return;
    }
    const indexPos = hand.indexTip.position;
    const pinchMidpoint = indexPos.add(hand.thumbTip.position).uniformScale(0.5);
    this.routeDominantInput(indexPos, pinchMidpoint, hand.isPinching(), dt, true);
  }
  public setDesktopInputActive(active: boolean): void {
    this.desktopInputActive = active;
    this.cancelDominantInput();
    if (active && this.menuCamera && this.menuOrbs.length > 0) {
      const depthCm = 37;
      const camera = this.menuCamera;
      this.palmMicroMenu.setParent(this.cameraObject);
      this.setMenuPose(camera.screenSpaceToWorldSpace(new vec2(0.5, 0.86), depthCm));
      for (let i = 0; i < this.menuOrbs.length; i++) {
        const center = camera.screenSpaceToWorldSpace(new vec2(0.27 + i * 0.23, 0.86), depthCm);
        this.menuOrbs[i].object.getTransform().setWorldPosition(center);
      }
    }
  }
  public cancelDominantInput(): void {
    // Reacquiring a closed hand must not begin a new drag.
    this.wasPinching = true;
    this.bridgeVisualizer.setPinchProximityPosition(null);
    this.endDrag();
  }
  public routeDominantInput(
    indexPos: vec3,
    pinchMidpoint: vec3,
    isPinching: boolean,
    dt: number,
    pokeOnApproach: boolean
  ): void {
    const wasPinching = this.wasPinching;
    this.wasPinching = isPinching;
    // Update magnetic proximity halo (< 8 cm)
    this.bridgeVisualizer.setPinchProximityPosition(pinchMidpoint);
    if (isPinching) {
      if (!wasPinching) {
        this.activeSourceAnchorId = this.findNearestAnchor(pinchMidpoint, 4.5)?.id ?? null;
      }
      if (this.activeSourceAnchorId !== null) {
        this.bridgeVisualizer.setDragPreview(true, this.activeSourceAnchorId, pinchMidpoint);
      }
      return;
    }
    if (wasPinching) {
      if (this.activeSourceAnchorId !== null) {
        this.bridgeController.tryLatchBridge(this.activeSourceAnchorId, pinchMidpoint);
        this.endDrag();
      }
      // Seed a fresh open-hand sample after a pinch or tracking loss.
      this.bridgeController.evaluateFingerPluck(indexPos, 0);
      return;
    }
    this.bridgeController.evaluateFingerPluck(indexPos, dt);
    if (pokeOnApproach) this.evaluateDirectAnchorPoke(indexPos);
  }
  private endDrag(): void {
    if (this.activeSourceAnchorId === null) return;
    this.activeSourceAnchorId = null;
    this.bridgeVisualizer.setDragPreview(false);
  }
  public evaluateDirectAnchorPoke(fingerPos: vec3): void {
    const pokedAnchor = this.findNearestAnchor(fingerPos, 2.5);
    if (!pokedAnchor) return;
    if (this.pokeCooldowns.has(pokedAnchor.id)) return;
    this.pokeCooldowns.set(pokedAnchor.id, 0.28); // 280ms debounce per anchor
    this.bootstrap.strikeAnchor(pokedAnchor);
  }
  public clearPokeCooldowns(): void {
    this.pokeCooldowns.clear();
  }
  public findNearestAnchor(worldPos: vec3, maxRadiusCm: number): AnchorNode | null {
    const anchors = this.bridgeController.getAnchors();
    let closest: AnchorNode | null = null;
    let bestDist = maxRadiusCm;
    for (let i = 0; i < anchors.length; i++) {
      const aPos = anchors[i].sceneObject.getTransform().getWorldPosition();
      const d = worldPos.distance(aPos);
      if (d < bestDist) {
        bestDist = d;
        closest = anchors[i];
      }
    }
    return closest;
  }
  // =========================================================================
  // 2. Non-Dominant Hand: Diegetic Palm-Up Micro-Menu (dot > 0.75)
  // =========================================================================
  private initializeMenu(): void {
    this.menuCamera = this.cameraObject?.getComponent("Component.Camera") ?? null;
    if (!this.palmMicroMenu || !this.menuCamera) return;
    this.palmMicroMenu.enabled = false;
    const sources: [MenuAction, SceneObject][] = [["loop", this.orbLoop], ["mood", this.orbMood], ["clear", this.orbClear]];
    for (const [action, object] of sources) {
      const visual = object?.getComponent("Component.RenderMeshVisual");
      if (!visual) continue;
      object.getTransform().setLocalScale(new vec3(ORB_DIAMETER_CM, ORB_DIAMETER_CM, ORB_DIAMETER_CM));
      const labelObject = global.scene.createSceneObject(`${object.name} Label`);
      labelObject.setParent(object);
      labelObject.layer = this.menuCamera.renderLayer;
      const offset = -1.26 / ORB_DIAMETER_CM;
      labelObject.getTransform().setLocalPosition(new vec3(0, offset, 0.1));
      const scale = 1 / ORB_DIAMETER_CM;
      labelObject.getTransform().setLocalScale(new vec3(scale, scale, scale));
      const label = labelObject.createComponent("Component.Text");
      label.layoutRect = Rect.create(-4, 4, -2, 0);
      label.horizontalAlignment = HorizontalAlignment.Center;
      label.verticalAlignment = VerticalAlignment.Top;
      label.size = 34;
      label.twoSided = true;
      label.outlineSettings.enabled = true;
      label.outlineSettings.fill.color = new vec4(0.02, 0.03, 0.04, 1);
      this.menuOrbs.push({ action, object, visual, label });
    }
  }
  private setMenuPose(center: vec3): void {
    this.palmMicroMenu.enabled = true;
    const transform = this.palmMicroMenu.getTransform();
    transform.setWorldPosition(center);
    transform.setWorldRotation(this.cameraObject.getTransform().getWorldRotation());
  }
  private processNonDominantPalmMenu(): boolean {
    if (!this.menuCamera || this.menuOrbs.length === 0) return false;
    const palm = this.nonDominantHand;
    const angle = palm?.getFacingCameraAngle();
    const center = palm && angle != null && angle < PALM_FACING_ANGLE ? palm.getPalmCenter() : null;
    if (!center) {
      this.palmMicroMenu.enabled = false;
      this.nativeMenuContact = false;
      this.hoveredOrb = null;
      return false;
    }
    const camera = this.menuCamera;
    const camTransform = this.cameraObject.getTransform();
    const towardCamera = camTransform.getWorldPosition().sub(center).normalize();
    const abovePalm = center.add(towardCamera.uniformScale(3.5));
    const screen = camera.worldSpaceToScreenSpace(abovePalm);
    const near = camera.screenSpaceToWorldSpace(new vec2(0.5, 0.5), 0);
    const depth = Math.max(12, abovePalm.sub(near).dot(camTransform.back));
    const x = Math.max(0.28, Math.min(0.72, screen.x));
    const y = Math.max(0.74, Math.min(0.86, screen.y));
    this.setMenuPose(camera.screenSpaceToWorldSpace(new vec2(x, y), depth));
    const dominant = this.dominantHand;
    const fingertip = dominant?.isTracked() && !dominant.isPinching() && this.activeSourceAnchorId === null
      ? dominant.indexTip?.position : null;
    return this.routePalmMenuContact(fingertip ?? null);
  }
  private routePalmMenuContact(fingertip: vec3 | null): boolean {
    const orb = fingertip ? this.menuOrbs.find(item =>
      fingertip.distance(item.object.getTransform().getWorldPosition()) <= ORB_HIT_RADIUS_CM
    ) : undefined;
    this.hoveredOrb = orb?.action ?? null;
    if (orb && !this.nativeMenuContact && this.menuActionCooldown <= 0) {
      this.activateMenuAction(orb.action);
      this.menuActionCooldown = 0.4;
    }
    this.nativeMenuContact = orb !== undefined;
    if (orb) this.cancelDominantInput();
    return this.nativeMenuContact;
  }
  public getPreviewMenuHit(screen: vec2): MenuAction | null {
    const camera = this.menuCamera;
    if (!camera || !this.desktopInputActive || !this.palmMicroMenu.enabled) return null;
    const camTransform = this.cameraObject.getTransform();
    for (const orb of this.menuOrbs) {
      const center = orb.object.getTransform().getWorldPosition();
      const at = camera.worldSpaceToScreenSpace(center);
      const right = camera.worldSpaceToScreenSpace(center.add(camTransform.right.uniformScale(ORB_HIT_RADIUS_CM)));
      const up = camera.worldSpaceToScreenSpace(center.add(camTransform.up.uniformScale(ORB_HIT_RADIUS_CM)));
      const x = (screen.x - at.x) / (right.x - at.x);
      const y = (screen.y - at.y) / (up.y - at.y);
      if (x * x + y * y <= 1) return orb.action;
    }
    return null;
  }
  public setPreviewMenuHover(action: MenuAction | null): void {
    this.hoveredOrb = action;
  }
  public activateMenuAction(action: MenuAction): void {
    switch (action) {
      case "loop": this.synthEngine.toggleLoopRecording(); break;
      case "mood": this.setMood(this.synthEngine.getNextScaleMood()); break;
      case "clear": this.synthEngine.clearAllLoops(); break;
    }
  }
  public resetMood(): void {
    this.setMood("PENTATONIC");
  }
  private setMood(mood: ScaleMood): void {
    this.synthEngine.setScaleMood(mood);
    this.bridgeController.setHarmonyScale(MOOD_NAMES[mood]);
  }
  private updateMenuAppearance(): void {
    const state = this.synthEngine.getLoopState();
    const mood = this.synthEngine.getScaleMood();
    const step = this.desktopInputActive ? this.synthEngine.getLoopStep() : -1;
    if (state === this.lastMenuLoopState && step === this.lastMenuLoopStep &&
        mood === this.lastMenuMood && this.hoveredOrb === this.lastMenuHighlight) return;
    const loopColor = state === "recording" || state === "overdubbing" ? this.COLOR_LOOP_REC
      : state === "playing" ? this.COLOR_LOOP_PLAY : state === "paused" ? this.COLOR_LOOP_PAUSE : this.COLOR_LOOP_IDLE;
    const moodColor = mood === "PENTATONIC" ? this.COLOR_MOOD_PENTA
      : mood === "LYDIAN" ? this.COLOR_MOOD_LYDIAN : this.COLOR_MOOD_DORIAN;
    for (const orb of this.menuOrbs) {
      const color = orb.action === "loop" ? loopColor : orb.action === "mood" ? moodColor : this.COLOR_CLEAR;
      const status = step >= 0 && state !== "idle" ? `${LOOP_NAMES[state]} ${step + 1}/${LOOP_STEPS}` : LOOP_NAMES[state];
      orb.label.text = orb.action === "loop" ? `Loop\n${status}`
        : orb.action === "mood" ? `Mood\n${MOOD_NAMES[mood]}` : "Clear";
      orb.visual.mainPassOverrides.baseColor = this.hoveredOrb === orb.action ? this.COLOR_HOVER : color;
    }
    this.lastMenuLoopState = state;
    this.lastMenuLoopStep = step;
    this.lastMenuMood = mood;
    this.lastMenuHighlight = this.hoveredOrb;
  }
}
