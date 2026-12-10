/**
 * SpatialHandRouter.ts
 * Connects InteractionKit 4.0 stereo hand tracking to:
 *  1. 3-second diegetic affordance UI (BridgeVisualizer)
 *  2. Two-object pinch-drag latching, mid-span plucking, and surface poking (TensionBridgeController)
 *  3. Palm-up diegetic micro-menu (Orb_Loop, Orb_Mood, Orb_Clear)
 */
import { AnchorNode, HarmonyScale, TensionBridgeController } from "./TensionBridgeController";
import type { BridgeLink } from "./TensionBridgeController";
import { BridgeVisualizer } from "./BridgeVisualizer";
import { LOOP_STEPS, ModalSynthEngine } from "./ModalSynthEngine";
import type { LoopState, ScaleMood } from "./ModalSynthEngine";
import { AcousticEnsembleBootstrap } from "./AcousticEnsembleBootstrap";
import { SurfaceAnchorPlacement } from "./SurfaceAnchorPlacement";
import { HandInputData } from "InteractionKit.lspkg/Providers/HandInputData/HandInputData";
import type TrackedHand from "InteractionKit.lspkg/Providers/HandInputData/TrackedHand";

export type MenuAction = "loop" | "mood" | "clear" | "anchors";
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
const LOOP_HOLD_SEC = 0.55;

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
  public surfacePlacement!: SurfaceAnchorPlacement;
  public resonancePoolInput: {
    update(dt: number, blocked: boolean, stringHand?: "left" | "right"): void;
    usesHand(side: "left" | "right"): boolean;
    isDrawingWith(side: "left" | "right"): boolean;
  } | null = null;
  private worldTracking: DeviceTracking | null = null;
  private placementNeedsOpenHand = true;
  private placementPinch = false;
  private lastPlacementPinchPoint: vec3 | null = null;
  private workspaceMenu = false;
  private lastWorkspaceMenu = false;
  private loopContactAt = -1;
  private handProvider: HandInputData | null = null;
  private dominantHand: TrackedHand | null = null;
  private nonDominantHand: TrackedHand | null = null;
  // Drag & Interaction State
  private wasPinching: boolean = true;
  private fretNeedsOpenHand = true;
  private fretViewNormal = vec3.forward();
  private activeSourceAnchorId: string | null = null;
  private unhookTarget: BridgeLink | null = null;
  private unhookStart: vec3 | null = null;
  private unhookStartedAt = 0;
  private scissorsTime = 0;
  private scissorsCut = false;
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
  private lastPlacementLabel = "";
  private lastPlacementMaterial = "";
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
    this.worldTracking = this.cameraObject?.getComponent("Component.DeviceTracking") ?? null;
    this.surfacePlacement = new SurfaceAnchorPlacement(this.bootstrap);
    this.initializeMenu();
    this.createEvent("UpdateEvent").bind((eventData) => {
      this.onUpdate(eventData.getDeltaTime());
    });
    this.createEvent("OnDisableEvent").bind(() => this.setPlacementMode(false));
    this.createEvent("OnDestroyEvent").bind(() => this.surfacePlacement.destroy());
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
    if (this.desktopInputActive) {
      this.resonancePoolInput?.update(dt, this.surfacePlacement.active);
    } else {
      const menuConsumedInput = this.processNonDominantPalmMenu();
      const placing = this.surfacePlacement.active;
      const hand = this.dominantHand;
      const scissors = !placing && !menuConsumedInput && !!hand?.isTracked() &&
        !hand.isPinching() && !this.wasPinching && this.isScissorsPose(hand);
      const ownsString = this.activeSourceAnchorId !== null || this.unhookTarget !== null || scissors;
      this.resonancePoolInput?.update(dt, placing || menuConsumedInput, ownsString ? hand?.handType : undefined);
      if (placing) this.processPlacementHand();
      else {
        this.processFretHand();
        if (!menuConsumedInput) this.processDominantHand(dt, scissors);
      }
    }
    if (this.palmMicroMenu?.enabled) this.updateMenuAppearance();
  }
  // =========================================================================
  // 1. Dominant Hand: Proximity Halo -> Pinch Drag -> Latch -> Pluck / Poke
  // =========================================================================
  private processDominantHand(dt: number, scissors: boolean): void {
    const hand = this.dominantHand;
    const ownsPinch = this.activeSourceAnchorId !== null || this.unhookTarget !== null;
    if (!hand || !hand.isTracked() || !hand.indexTip || !hand.thumbTip ||
        (!ownsPinch && this.resonancePoolInput?.usesHand(hand.handType))) {
      this.cancelDominantInput();
      return;
    }
    const indexPos = hand.indexTip.position;
    const pinchMidpoint = indexPos.add(hand.thumbTip.position).uniformScale(0.5);
    const pinching = hand.isPinching();
    if (scissors) {
      if (this.scissorsTime === 0) this.bridgeController.clearUnhookTap();
      this.scissorsTime += dt;
      this.bridgeVisualizer.setPinchProximityPosition(null);
      if (this.scissorsTime >= 0.08 && !this.scissorsCut) {
        this.scissorsCut = this.bridgeController.evaluateFingerSlice(indexPos, dt);
      } else {
        this.bridgeController.evaluateFingerPluck(indexPos, 0);
      }
      return;
    }
    if (this.scissorsTime > 0) this.bridgeController.evaluateFingerPluck(indexPos, 0);
    this.scissorsTime = 0;
    this.scissorsCut = false;
    this.routeDominantInput(indexPos, pinchMidpoint, pinching, dt, true);
  }
  private isScissorsPose(hand: TrackedHand): boolean {
    const spread = hand.indexTip.position.distance(hand.middleTip.position);
    const knuckleSpacing = hand.indexKnuckle.position.distance(hand.middleKnuckle.position);
    return spread >= Math.max(1.8, 1.65 * knuckleSpacing)
      && this.fingerStraightness(hand.indexTip.position, hand.indexMidJoint.position, hand.indexKnuckle.position) > 0.82
      && this.fingerStraightness(hand.middleTip.position, hand.middleMidJoint.position, hand.middleKnuckle.position) > 0.82
      && this.fingerStraightness(hand.ringTip.position, hand.ringMidJoint.position, hand.ringKnuckle.position) < 0.45
      && this.fingerStraightness(hand.pinkyTip.position, hand.pinkyMidJoint.position, hand.pinkyKnuckle.position) < 0.45;
  }
  private fingerStraightness(tip: vec3, mid: vec3, knuckle: vec3): number {
    return tip.sub(mid).normalize().dot(mid.sub(knuckle).normalize());
  }
  private processFretHand(): void {
    const hand = this.nonDominantHand;
    if (!hand || !hand.isTracked() || !hand.indexTip || !hand.thumbTip ||
        this.resonancePoolInput?.usesHand(hand.handType)) {
      this.fretNeedsOpenHand = true;
      this.routeFrettingInput(null, false);
      return;
    }
    const pinching = hand.isPinching();
    if (!pinching) this.fretNeedsOpenHand = false;
    const midpoint = hand.indexTip.position.add(hand.thumbTip.position).uniformScale(0.5);
    this.routeFrettingInput(midpoint, pinching && !this.fretNeedsOpenHand);
  }
  public routeFrettingInput(point: vec3 | null, pinching: boolean): void {
    if (point && this.cameraObject) this.fretViewNormal = this.cameraObject.getTransform().back;
    this.bridgeController.updateFretInput(point, pinching, this.fretViewNormal);
  }
  public setDesktopInputActive(active: boolean): void {
    this.desktopInputActive = active;
    this.cancelDominantInput();
    this.routeFrettingInput(null, false);
    if (active && this.menuCamera && this.menuOrbs.length > 0) {
      const depthCm = 37;
      const camera = this.menuCamera;
      this.palmMicroMenu.setParent(this.cameraObject);
      this.setMenuPose(camera.screenSpaceToWorldSpace(new vec2(0.5, 0.86), depthCm));
      this.layoutMenuOrbs();
    }
  }
  public setPlacementMode(active: boolean): void {
    if (this.surfacePlacement.active === active) return;
    const native = !this.desktopInputActive && !global.deviceInfoSystem.isEditor() && global.deviceInfoSystem.isSpectacles();
    this.surfacePlacement.setActive(active, native);
    this.workspaceMenu = false;
    this.cancelPlacementPinch();
    this.cancelDominantInput();
    this.routeFrettingInput(null, false);
    this.layoutMenuOrbs();
  }
  public isPlacementEditing(): boolean {
    return this.surfacePlacement.active && !this.workspaceMenu;
  }
  public resetWorkspace(withDemo: boolean): void {
    this.setPlacementMode(false);
    this.surfacePlacement.reset();
    this.cancelDominantInput();
    this.routeFrettingInput(null, false);
    this.clearPokeCooldowns();
    this.setPreviewMenuHover(null);
    this.bootstrap.resetWorkspace(withDemo);
    this.resetMood();
  }
  private cancelPlacementPinch(): void {
    this.placementNeedsOpenHand = true;
    this.placementPinch = false;
    this.lastPlacementPinchPoint = null;
    this.surfacePlacement.clearAim();
  }
  private processPlacementHand(): void {
    const hand = this.dominantHand;
    const tracking = this.worldTracking?.getNativeARTrackingState();
    if (this.workspaceMenu || this.palmMicroMenu.enabled || !hand?.isTracked() || !hand.indexTip || !hand.thumbTip ||
        this.worldTracking?.getActualDeviceTrackingMode() !== DeviceTrackingMode.World ||
        (tracking !== NativeARTrackingState.Normal && tracking !== NativeARTrackingState.Unsupported)) {
      this.cancelPlacementPinch();
      return;
    }
    const targeting = hand.targetingData;
    const tip = hand.indexTip.position;
    const direction = targeting?.intendsToTarget
      ? targeting.targetingDirectionInWorld
      : tip.sub(this.cameraObject.getTransform().getWorldPosition());
    if (direction.lengthSquared < 0.001) {
      this.cancelPlacementPinch();
      return;
    }
    const normalized = direction.normalize();
    const rayStart = targeting?.intendsToTarget ? targeting.targetingLocusInWorld : tip;
    const pinching = hand.isPinching();
    const midpoint = tip.add(hand.thumbTip.position).uniformScale(0.5);
    const point = !pinching && this.placementPinch && this.surfacePlacement.mode === "Free"
      ? this.lastPlacementPinchPoint ?? midpoint : midpoint;
    this.surfacePlacement.updateWorldAim(
      rayStart.add(normalized.uniformScale(targeting?.intendsToTarget ? 8 : 2)), normalized, point
    );
    if (!pinching) {
      if (this.placementPinch) this.surfacePlacement.confirm();
      this.placementNeedsOpenHand = false;
    }
    this.placementPinch = pinching && !this.placementNeedsOpenHand;
    this.lastPlacementPinchPoint = this.placementPinch ? midpoint : null;
  }
  public cancelDominantInput(): void {
    // Reacquiring a closed hand must not begin a new drag.
    this.wasPinching = true;
    this.scissorsTime = 0;
    this.scissorsCut = false;
    this.bridgeController.clearUnhookTap();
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
        this.unhookTarget = this.findUnhookCandidate(pinchMidpoint);
        this.unhookStart = this.unhookTarget ? pinchMidpoint : null;
        this.unhookStartedAt = getTime();
        this.activeSourceAnchorId = this.unhookTarget ? null : this.findNearestAnchor(pinchMidpoint, 4.5)?.id ?? null;
        if (!this.unhookTarget) this.bridgeController.clearUnhookTap();
      }
      if (this.unhookStart && this.unhookStart.distance(pinchMidpoint) > 1.2) {
        this.unhookStart = null;
        this.unhookTarget = null;
        this.bridgeController.clearUnhookTap();
      }
      if (this.activeSourceAnchorId !== null) {
        this.bridgeVisualizer.setDragPreview(true, this.activeSourceAnchorId, pinchMidpoint);
      }
      return;
    }
    if (wasPinching) {
      if (this.unhookTarget && this.unhookStart && getTime() - this.unhookStartedAt <= 0.30 &&
          this.unhookStart.distance(pinchMidpoint) <= 1.2 &&
          this.findUnhookCandidate(pinchMidpoint) === this.unhookTarget) {
        this.bridgeController.tapBridgeToUnhook(this.unhookTarget, pinchMidpoint);
      }
      if (this.activeSourceAnchorId !== null) {
        this.bridgeController.tryLatchBridge(this.activeSourceAnchorId, pinchMidpoint);
      }
      this.endDrag();
      // Seed a fresh open-hand sample after a pinch or tracking loss.
      this.bridgeController.evaluateFingerPluck(indexPos, 0);
      return;
    }
    this.bridgeController.evaluateFingerPluck(indexPos, dt);
    if (pokeOnApproach) this.evaluateDirectAnchorPoke(indexPos);
  }
  private endDrag(): void {
    this.unhookStart = null;
    this.unhookTarget = null;
    if (this.activeSourceAnchorId === null) return;
    this.activeSourceAnchorId = null;
    this.bridgeVisualizer.setDragPreview(false);
  }
  public findUnhookCandidate(point: vec3): BridgeLink | null {
    return this.findNearestAnchor(point, 2.5) ? null : this.bridgeController.findBridgeAt(point);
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
    const placementOrb = this.bridgeVisualizer.anchorNodePrefab.instantiate(this.palmMicroMenu);
    placementOrb.name = "Orb_Anchors";
    const sources: [MenuAction, SceneObject][] = [
      ["loop", this.orbLoop], ["mood", this.orbMood], ["clear", this.orbClear], ["anchors", placementOrb]
    ];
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
    this.layoutMenuOrbs();
  }
  private layoutMenuOrbs(): void {
    const camera = this.menuCamera;
    if (!camera) return;
    const count = this.workspaceMenu ? 3 : this.menuOrbs.length;
    for (let i = 0; i < this.menuOrbs.length; i++) {
      const orb = this.menuOrbs[i];
      orb.object.enabled = i < count;
      if (i >= count) continue;
      const centered = i - (count - 1) / 2;
      if (this.desktopInputActive) {
        const center = camera.screenSpaceToWorldSpace(new vec2(0.5 + centered * (count === 3 ? 0.23 : 0.205), 0.86), 37);
        orb.object.getTransform().setWorldPosition(center);
      } else {
        orb.object.getTransform().setLocalPosition(new vec3(centered * 4.5, 0, 0));
      }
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
    const angle = palm && !palm.isPinching() ? palm.getFacingCameraAngle() : null;
    const center = palm && angle != null && angle < PALM_FACING_ANGLE ? palm.getPalmCenter() : null;
    if (!center) {
      this.palmMicroMenu.enabled = false;
      this.nativeMenuContact = false;
      this.loopContactAt = -1;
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
      && this.unhookTarget === null && !this.resonancePoolInput?.isDrawingWith(dominant.handType)
      ? dominant.indexTip?.position : null;
    return this.routePalmMenuContact(fingertip ?? null);
  }
  private routePalmMenuContact(fingertip: vec3 | null): boolean {
    const orb = fingertip ? this.menuOrbs.find(item =>
      item.object.enabled && fingertip.distance(item.object.getTransform().getWorldPosition()) <= ORB_HIT_RADIUS_CM
    ) : undefined;
    this.hoveredOrb = orb?.action ?? null;
    const isLoopButton = orb?.action === "loop" && !this.surfacePlacement.active;
    const now = getTime();
    let activatedLoop = false;
    if (!isLoopButton && this.loopContactAt >= 0) {
      if (fingertip && !orb) {
        this.activateMenuAction("loop");
        this.menuActionCooldown = 0.4;
        activatedLoop = true;
      }
      this.loopContactAt = -1;
    }
    if (orb && !this.nativeMenuContact && this.menuActionCooldown <= 0) {
      if (isLoopButton) this.loopContactAt = now;
      else this.activateMenuAction(orb.action);
      this.menuActionCooldown = 0.4;
    }
    if (isLoopButton && this.loopContactAt >= 0 && now - this.loopContactAt >= LOOP_HOLD_SEC) {
      this.loopContactAt = -1;
      this.synthEngine.toggleLoopPlayback();
      this.menuActionCooldown = 0.4;
    }
    this.nativeMenuContact = orb !== undefined;
    if (orb || activatedLoop) this.cancelDominantInput();
    return this.nativeMenuContact || activatedLoop;
  }
  public getPreviewMenuHit(screen: vec2): MenuAction | null {
    const camera = this.menuCamera;
    if (!camera || !this.desktopInputActive || !this.palmMicroMenu.enabled) return null;
    const camTransform = this.cameraObject.getTransform();
    for (const orb of this.menuOrbs) {
      if (!orb.object.enabled) continue;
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
    if (this.workspaceMenu) {
      if (action === "loop" || action === "mood") this.resetWorkspace(action === "mood");
      if (action === "clear") {
        this.workspaceMenu = false;
        this.layoutMenuOrbs();
      }
      return;
    }
    if (this.surfacePlacement.active) {
      if (action === "loop") this.surfacePlacement.cycleTool();
      if (action === "mood") this.surfacePlacement.cycleMaterial();
      if (action === "clear") this.setPlacementMode(false);
      if (action === "anchors") {
        this.workspaceMenu = true;
        this.cancelPlacementPinch();
        this.layoutMenuOrbs();
      }
      return;
    }
    switch (action) {
      case "loop": this.synthEngine.toggleLoopRecording(); break;
      case "mood": this.setMood(this.synthEngine.getNextScaleMood()); break;
      case "clear": this.synthEngine.clearAllLoops(); break;
      case "anchors": this.setPlacementMode(true); break;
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
    const placementLabel = this.surfacePlacement.active ? this.surfacePlacement.toolLabel : "";
    const placementMaterial = this.surfacePlacement.active ? this.surfacePlacement.material : "";
    if (state === this.lastMenuLoopState && step === this.lastMenuLoopStep &&
        mood === this.lastMenuMood && this.hoveredOrb === this.lastMenuHighlight &&
        placementLabel === this.lastPlacementLabel && placementMaterial === this.lastPlacementMaterial &&
        this.workspaceMenu === this.lastWorkspaceMenu) return;
    const loopColor = state === "recording" || state === "overdubbing" ? this.COLOR_LOOP_REC
      : state === "playing" ? this.COLOR_LOOP_PLAY : state === "paused" ? this.COLOR_LOOP_PAUSE : this.COLOR_LOOP_IDLE;
    const moodColor = mood === "PENTATONIC" ? this.COLOR_MOOD_PENTA
      : mood === "LYDIAN" ? this.COLOR_MOOD_LYDIAN : this.COLOR_MOOD_DORIAN;
    for (const orb of this.menuOrbs) {
      const color = orb.action === "loop" ? loopColor : orb.action === "mood" ? moodColor
        : orb.action === "anchors" ? this.COLOR_LOOP_IDLE : this.COLOR_CLEAR;
      const status = step >= 0 && state !== "idle" ? `${LOOP_NAMES[state]} ${step + 1}/${LOOP_STEPS}` : LOOP_NAMES[state];
      if (this.workspaceMenu) {
        orb.label.text = orb.action === "loop" ? "Reset\nEmpty"
          : orb.action === "mood" ? "Reset\nDemo" : "Back";
      } else if (this.surfacePlacement.active) {
        orb.label.text = orb.action === "loop" ? placementLabel
          : orb.action === "mood" ? `Material\n${placementMaterial}`
          : orb.action === "anchors" ? "Workspace" : "Done";
      } else {
        orb.label.text = orb.action === "loop" ? `Loop\n${status}`
          : orb.action === "mood" ? `Mood\n${MOOD_NAMES[mood]}` : orb.action === "clear" ? "Clear" : "Anchors";
      }
      orb.visual.mainPassOverrides.baseColor = this.hoveredOrb === orb.action ? this.COLOR_HOVER : color;
    }
    this.lastMenuLoopState = state;
    this.lastMenuLoopStep = step;
    this.lastMenuMood = mood;
    this.lastMenuHighlight = this.hoveredOrb;
    this.lastPlacementLabel = placementLabel;
    this.lastPlacementMaterial = placementMaterial;
    this.lastWorkspaceMenu = this.workspaceMenu;
  }
}
