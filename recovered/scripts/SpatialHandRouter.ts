/**
 * SpatialHandRouter.ts
 * Connects Spectacles Interaction Kit (SIK 4.0+) stereo hand tracking to:
 *  1. 3-second diegetic affordance UI (BridgeVisualizer)
 *  2. Two-object pinch-drag latching, mid-span plucking, and surface poking (TensionBridgeController)
 *  3. Palm-up diegetic micro-menu (Orb_Loop, Orb_Mood, Orb_Clear)
 */
import { AnchorNode, HarmonyScale, TensionBridgeController } from "./TensionBridgeController";
import { BridgeVisualizer } from "./BridgeVisualizer";
import { ModalSynthEngine, ScaleMood } from "./ModalSynthEngine";
import { AcousticEnsembleBootstrap } from "./AcousticEnsembleBootstrap";
// Standard SIK 4.0+ HandInputData import path in Lens Studio v5.25.1
import { HandInputData } from "SpectaclesInteractionKit/Providers/HandInputData/HandInputData";
import TrackedHand from "SpectaclesInteractionKit/Providers/HandInputData/TrackedHand";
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
  private isDraggingBridge: boolean = false;
  private activeSourceAnchorId: string = "";
  private pokeCooldowns: Map<string, number> = new Map();
  private menuActionCooldown: number = 0;
  // Diegetic Palm Menu Colors
  private readonly COLOR_LOOP_IDLE = new vec4(0.0, 0.94, 1.0, 0.9); // #00F0FF
  private readonly COLOR_LOOP_REC = new vec4(1.0, 0.3, 0.43, 0.98); // #FF4D6D
  private readonly COLOR_MOOD_PENTA = new vec4(0.18, 0.9, 0.62, 0.92); // #2EE59D
  private readonly COLOR_MOOD_LYDIAN = new vec4(0.7, 0.53, 1.0, 0.92); // #B388FF
  private readonly COLOR_MOOD_DORIAN = new vec4(1.0, 0.7, 0.28, 0.92); // #FFB347
  private readonly COLOR_CLEAR = new vec4(1.0, 0.62, 0.11, 0.92); // #FF9F1C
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
      print(`[SpatialHandRouter] SIK HandInputData unavailable in current environment: ${e}`);
    }
    if (this.palmMicroMenu) {
      this.palmMicroMenu.enabled = false;
    }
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
    this.processDominantHand(dt);
    this.processNonDominantPalmMenu();
  }
  // =========================================================================
  // 1. Dominant Hand: Proximity Halo -> Pinch Drag -> Latch -> Pluck / Poke
  // =========================================================================
  private processDominantHand(dt: number): void {
    if (!this.dominantHand || !this.dominantHand.isTracked()) {
      this.bridgeVisualizer.setPinchProximityPosition(null);
      if (this.isDraggingBridge) {
        this.isDraggingBridge = false;
        this.bridgeVisualizer.setDragPreview(false);
      }
      return;
    }
    const indexTip = this.dominantHand.indexTip;
    const thumbTip = this.dominantHand.thumbTip;
    if (!indexTip || !thumbTip) return;
    const indexPos = indexTip.position;
    const thumbPos = thumbTip.position;
    const pinchMidpoint = indexPos.add(thumbPos).uniformScale(0.5);
    const isPinching = this.dominantHand.isPinching();
    // Update magnetic proximity halo (< 8 cm)
    this.bridgeVisualizer.setPinchProximityPosition(pinchMidpoint);
    if (isPinching) {
      if (!this.isDraggingBridge) {
        // Check if pinch started within 4.5 cm of an existing anchor node
        const nearest = this.findNearestAnchor(pinchMidpoint, 0.045);
        if (nearest) {
          this.isDraggingBridge = true;
          this.activeSourceAnchorId = nearest.id;
          this.bridgeVisualizer.setDragPreview(true, nearest.id, pinchMidpoint);
        }
      } else {
        // Continue dragging Bezier preview arc toward Object B
        this.bridgeVisualizer.setDragPreview(true, this.activeSourceAnchorId, pinchMidpoint);
      }
    } else {
      // Pinch released
      if (this.isDraggingBridge) {
        this.bridgeController.tryLatchBridge(this.activeSourceAnchorId, pinchMidpoint);
        this.isDraggingBridge = false;
        this.activeSourceAnchorId = "";
        this.bridgeVisualizer.setDragPreview(false);
      }
      // Evaluate mid-span finger pluck across active tension bridges
      this.bridgeController.evaluateFingerPluck(indexPos, dt);
      // Evaluate direct surface/object poke (< 2.5 cm from anchor center)
      this.evaluateDirectAnchorPoke(indexPos);
    }
  }
  private evaluateDirectAnchorPoke(fingerPos: vec3): void {
    const pokedAnchor = this.findNearestAnchor(fingerPos, 0.025);
    if (!pokedAnchor) return;
    if (this.pokeCooldowns.has(pokedAnchor.id)) return;
    this.pokeCooldowns.set(pokedAnchor.id, 0.28); // 280ms debounce per anchor
    const material = this.bootstrap.getMaterialForAnchor(pokedAnchor.id);
    const isPercussive = material === "WOOD" || material === "FABRIC";
    // Play immediate local surface voice (with phantom sub-bass if wood/percussive)
    this.synthEngine.triggerNote(pokedAnchor.baseFreq, 0.8, material, isPercussive, true);
    // Propagate sympathetic energy wave across any attached bridges
    this.bridgeController.notifyObjectPoked(pokedAnchor.id, 0.85);
  }
  private findNearestAnchor(worldPos: vec3, maxRadius: number): AnchorNode | null {
    const anchors = this.bridgeController.getAnchors();
    let closest: AnchorNode | null = null;
    let bestDist = maxRadius;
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
  private processNonDominantPalmMenu(): void {
    if (!this.palmMicroMenu || !this.nonDominantHand || !this.cameraObject) {
      return;
    }
    if (!this.nonDominantHand.isTracked()) {
      this.palmMicroMenu.enabled = false;
      return;
    }
    const palmCenter = this.nonDominantHand.getPalmCenter();
    const palmNormal = this.nonDominantHand.getPalmNormal();
    if (!palmCenter || !palmNormal) {
      this.palmMicroMenu.enabled = false;
      return;
    }
    const camPos = this.cameraObject.getTransform().getWorldPosition();
    const toCameraDir = camPos.sub(palmCenter).normalize();
    const facingDot = palmNormal.dot(toCameraDir);
    if (facingDot <= 0.75) {
      this.palmMicroMenu.enabled = false;
      return;
    }
    // Position menu 3.5 cm above palm center facing user
    this.palmMicroMenu.enabled = true;
    const menuCenter = palmCenter.add(palmNormal.uniformScale(0.035));
    const camRight = this.cameraObject.getTransform().right;
    this.palmMicroMenu.getTransform().setWorldPosition(menuCenter);
    if (this.orbLoop) {
      this.orbLoop.getTransform().setWorldPosition(menuCenter.add(camRight.uniformScale(-0.045)));
    }
    if (this.orbMood) {
      this.orbMood.getTransform().setWorldPosition(menuCenter);
    }
    if (this.orbClear) {
      this.orbClear.getTransform().setWorldPosition(menuCenter.add(camRight.uniformScale(0.045)));
    }
    // Check dominant index fingertip pokes on the 3 orbs
    if (
      this.dominantHand &&
      this.dominantHand.isTracked() &&
      this.dominantHand.indexTip &&
      this.menuActionCooldown <= 0
    ) {
      const pokePos = this.dominantHand.indexTip.position;
      this.checkOrbPoke(pokePos);
    }
  }
  private checkOrbPoke(fingerPos: vec3): void {
    const hitRadius = 0.02;
    if (
      this.orbLoop &&
      fingerPos.distance(this.orbLoop.getTransform().getWorldPosition()) <= hitRadius
    ) {
      const isRec = this.synthEngine.toggleLoopRecording();
      this.setOrbColor(this.orbLoop, isRec ? this.COLOR_LOOP_REC : this.COLOR_LOOP_IDLE);
      this.menuActionCooldown = 0.4;
      return;
    }
    if (
      this.orbMood &&
      fingerPos.distance(this.orbMood.getTransform().getWorldPosition()) <= hitRadius
    ) {
      const mood: ScaleMood = this.synthEngine.cycleScaleMood();
      const scaleEnum =
        HarmonyScale[
          mood === "PENTATONIC" ? "Pentatonic" : mood === "LYDIAN" ? "Lydian" : "Dorian"
        ];
      this.bridgeController.setHarmonyScale(scaleEnum);
      const moodColor =
        mood === "PENTATONIC"
          ? this.COLOR_MOOD_PENTA
          : mood === "LYDIAN"
            ? this.COLOR_MOOD_LYDIAN
            : this.COLOR_MOOD_DORIAN;
      this.setOrbColor(this.orbMood, moodColor);
      this.menuActionCooldown = 0.4;
      return;
    }
    if (
      this.orbClear &&
      fingerPos.distance(this.orbClear.getTransform().getWorldPosition()) <= hitRadius
    ) {
      this.bridgeController.clearAllBridges();
      this.synthEngine.clearAllLoops();
      this.setOrbColor(this.orbClear, this.COLOR_CLEAR);
      this.setOrbColor(this.orbLoop, this.COLOR_LOOP_IDLE);
      this.menuActionCooldown = 0.4;
    }
  }
  private setOrbColor(orb: SceneObject, color: vec4): void {
    const visual = orb.getComponent("Component.RenderMeshVisual") as RenderMeshVisual;
    if (visual && visual.mainPass) {
      visual.mainPass.baseColor = color;
    }
  }
}
