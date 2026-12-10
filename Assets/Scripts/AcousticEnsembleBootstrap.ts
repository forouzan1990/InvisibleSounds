/**
 * AcousticEnsembleBootstrap.ts
 * Root entry point for Invisible Sound (SPECS / Lens Studio v5.25.1).
 * Connects TensionBridgeController events to ModalSynthEngine via ModalAudioDelegate,
 * spawns default physical-anchor stand-ins when needed, and keeps loop phase synced.
 */
import {
  AnchorNode,
  BridgeLink,
  ModalAudioDelegate,
  TensionBridgeController
} from "./TensionBridgeController";
import { BridgeVisualizer } from "./BridgeVisualizer";
import { MaterialPreset, ModalSynthEngine } from "./ModalSynthEngine";
import type { LoopStepEvent } from "./ModalSynthEngine";
@component
export class AcousticEnsembleBootstrap extends BaseScriptComponent implements ModalAudioDelegate {
  @input
  synthEngine!: ModalSynthEngine;
  @input
  bridgeController!: TensionBridgeController;
  @input
  bridgeVisualizer!: BridgeVisualizer;
  @input
  @hint(
    "Spawn five playable material anchors 45 cm in front of the camera on startup"
  )
  spawnDefaultDemoAnchors: boolean = true;
  @input
  @hint("Optional Camera SceneObject used to position initial demo anchors in front of user")
  cameraObject!: SceneObject;
  private anchorMaterialMap: Map<string, MaterialPreset> = new Map();
  onAwake(): void {
    this.createEvent("OnStartEvent").bind(() => this.onStart());
  }
  private onStart(): void {
    if (!this.synthEngine || !this.bridgeController || !this.bridgeVisualizer) {
      print("[AcousticEnsembleBootstrap] Missing core system @input references.");
      return;
    }
    // Wire physics/coupling callbacks directly into the procedural PCM audio engine
    this.bridgeController.setAudioDelegate(this);
    this.synthEngine.setLoopCallbacks(
      note => this.onLoopNote(note),
      () => {
        this.bridgeController.clearLoopPulses();
        this.bridgeVisualizer.clearLoopPulseVisuals();
      }
    );
    if (this.spawnDefaultDemoAnchors) {
      this.createDefaultDemoScene();
    }
    this.createEvent("UpdateEvent").bind(() => this.updateLoopVisuals());
  }
  /**
   * Registers a physical surface or object anchor across both the physics engine
   * and material lookup table.
   */
  public registerPhysicalAnchor(
    id: string,
    objectId: string,
    worldPos: vec3,
    material: MaterialPreset,
    baseFreq: number
  ): AnchorNode {
    const anchorObj = global.scene.createSceneObject(`Anchor_${id}`);
    anchorObj.setParent(this.getSceneObject());
    anchorObj.getTransform().setWorldPosition(worldPos);
    const presets: Record<MaterialPreset, { stiffness: number; density: number; damping: number }> =
      {
        WOOD: { stiffness: 180.0, density: 0.028, damping: 11.0 },
        GLASS: { stiffness: 420.0, density: 0.012, damping: 2.6 },
        METAL: { stiffness: 510.0, density: 0.015, damping: 2.1 },
        FABRIC: { stiffness: 65.0, density: 0.035, damping: 18.0 },
        PLASTIC: { stiffness: 290.0, density: 0.016, damping: 6.2 }
      };
    const p = presets[material];
    const node: AnchorNode = {
      id,
      objectId,
      sceneObject: anchorObj,
      stiffness: p.stiffness,
      linearDensity: p.density,
      damping: p.damping,
      baseFreq,
      isLooping: false,
      loopPhase: 0
    };
    this.anchorMaterialMap.set(id, material);
    this.bridgeController.registerAnchor(node);
    this.bridgeVisualizer.registerAnchorVisual(id);
    return node;
  }
  public getMaterialForAnchor(anchorId: string): MaterialPreset {
    return this.anchorMaterialMap.get(anchorId) || "GLASS";
  }
  public strikeAnchor(anchor: AnchorNode): void {
    const material = this.getMaterialForAnchor(anchor.id);
    const percussive = material === "WOOD" || material === "FABRIC";
    this.synthEngine.triggerNote(this.getAnchorPitch(anchor.id, anchor.baseFreq), 0.8, material, percussive);
    this.synthEngine.recordLoopStrike(anchor.id, undefined, anchor.baseFreq, 0.8, material, percussive);
    this.bridgeController.notifyObjectPoked(anchor.id, 0.85);
  }
  private getAnchorPitch(anchorId: string, baseFreq: number): number {
    if (anchorId !== "anchor_glass") return baseFreq;
    // Voice the demo chime on the characteristic degree of each mood.
    const mood = this.synthEngine.getScaleMood();
    if (mood === "LYDIAN") return baseFreq * (45 / 32) / (5 / 4);
    if (mood === "DORIAN") return baseFreq * (6 / 5) / (5 / 4);
    return baseFreq;
  }
  private onLoopNote(note: LoopStepEvent): number | undefined {
    if (note.otherAnchorId === undefined) {
      this.bridgeController.notifyObjectPoked(note.anchorId, 0.85, true);
      return this.getAnchorPitch(note.anchorId, note.rawFreq);
    }
    const bridge = this.bridgeController.getBridgeBetween(note.anchorId, note.otherAnchorId);
    if (!bridge) return;
    bridge.pluckEnvelope = Math.max(bridge.pluckEnvelope, note.velocity);
    return bridge.quantizedFreq;
  }
  // =========================================================================
  // ModalAudioDelegate Implementation (Physics -> DSP Audio Routing)
  // =========================================================================
  public onBridgePlucked(bridgeId: string, freqHz: number, velocity: number, worldPos: vec3): void {
    this.synthEngine.triggerNote(freqHz, velocity);
    const bridge = this.bridgeController.getBridge(bridgeId);
    if (bridge) {
      const a = bridge.anchorA.id;
      const b = bridge.anchorB.id;
      this.synthEngine.recordLoopStrike(a < b ? a : b, a < b ? b : a, freqHz, velocity, "GLASS", false);
    }
    void worldPos;
  }
  public onSympatheticStrike(anchor: AnchorNode, gain: number, worldPos: vec3, fromLoop: boolean): void {
    const material = this.getMaterialForAnchor(anchor.id);
    const isPercussive = material === "WOOD" || material === "FABRIC";
    // Lift the short wood reply above the ringing source without altering direct pokes.
    const responseGain = material === "WOOD" ? Math.min(1, gain * 1.65) : gain;
    this.synthEngine.triggerNote(this.getAnchorPitch(anchor.id, anchor.baseFreq), responseGain, material, isPercussive, fromLoop);
    void worldPos;
  }
  public onBridgeLatched(bridge: BridgeLink, worldPos: vec3): void {
    // Crisp metallic harmonic confirmation click on dock
    this.synthEngine.triggerNote(bridge.quantizedFreq, 0.45, "METAL");
    void worldPos;
  }
  public onBridgeSnapped(bridgeId: string, worldPos: vec3): void {
    // Low damped wooden thud when tension exceeds maxStrain
    this.synthEngine.triggerNote(this.synthEngine.rootFrequency, 0.6, "WOOD", true);
    void bridgeId;
    void worldPos;
  }
  // =========================================================================
  // Default Playable Setup (Preview, LEAF Tests, & Instant SPECS Startup)
  // =========================================================================
  private createDefaultDemoScene(): void {
    let origin = new vec3(0, 0, 0);
    let forward = new vec3(0, 0, -1);
    let right = new vec3(1, 0, 0);
    let up = vec3.up();
    if (this.cameraObject) {
      const camTr = this.cameraObject.getTransform();
      origin = camTr.getWorldPosition();
      forward = camTr.back; // Lens Studio camera looks down -Z (back vector = forward view)
      right = camTr.right;
      up = camTr.up;
    }
    const center = origin.add(forward.uniformScale(45));
    const at = (xCm: number, yCm: number) => center.add(right.uniformScale(xCm)).add(up.uniformScale(yCm));
    this.registerPhysicalAnchor("anchor_wood", "Table_Wood", at(-10.5, 4), "WOOD", 220.0);
    this.registerPhysicalAnchor("anchor_glass", "Glass_Cup", at(0, 9.5), "GLASS", 550.0);
    this.registerPhysicalAnchor("anchor_metal", "Metal_Spoon", at(10.5, 4), "METAL", 330.0);
    this.registerPhysicalAnchor("anchor_fabric", "Fabric_Pad", at(-5.25, -7.5), "FABRIC", 165.0);
    this.registerPhysicalAnchor("anchor_plastic", "Plastic_Ball", at(5.25, -7.5), "PLASTIC", 440.0);
  }
  private updateLoopVisuals(): void {
    const phase = this.synthEngine.getLoopPhase();
    const anchors = this.bridgeController.getAnchors();
    for (const anchor of anchors) {
      anchor.isLooping = this.synthEngine.isAnchorLooping(anchor.id);
      anchor.loopPhase = phase;
    }
  }
}
