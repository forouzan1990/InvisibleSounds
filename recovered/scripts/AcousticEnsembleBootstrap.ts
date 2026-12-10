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
    "Spawn two default playable anchors (Table_Wood + Glass_Cup) 45cm in front of camera on startup"
  )
  spawnDefaultDemoAnchors: boolean = true;
  @input
  @hint("Optional Camera SceneObject used to position initial demo anchors in front of user")
  cameraObject!: SceneObject;
  private anchorMaterialMap: Map<string, MaterialPreset> = new Map();
  private globalBarPhase: number = 0;
  onAwake(): void {
    if (!this.synthEngine || !this.bridgeController || !this.bridgeVisualizer) {
      print("[AcousticEnsembleBootstrap] Missing core system @input references.");
      return;
    }
    // Wire physics/coupling callbacks directly into the procedural PCM audio engine
    this.bridgeController.setAudioDelegate(this);
    if (this.spawnDefaultDemoAnchors) {
      this.createDefaultDemoScene();
    }
    this.createEvent("UpdateEvent").bind((eventData) => {
      this.onUpdate(eventData.getDeltaTime());
    });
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
        FABRIC: { stiffness: 65.0, density: 0.035, damping: 18.0 }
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
    return node;
  }
  public getMaterialForAnchor(anchorId: string): MaterialPreset {
    return this.anchorMaterialMap.get(anchorId) || "GLASS";
  }
  // =========================================================================
  // ModalAudioDelegate Implementation (Physics -> DSP Audio Routing)
  // =========================================================================
  public onBridgePlucked(bridgeId: string, freqHz: number, velocity: number, worldPos: vec3): void {
    this.synthEngine.triggerNote(freqHz, velocity, "GLASS", false, true);
    // Mark connected anchors as visually looping if loop recording is active
    const bridges = this.bridgeController.getBridges();
    const bridge = bridges.find((b) => b.id === bridgeId);
    if (bridge) {
      bridge.anchorA.isLooping = true;
      bridge.anchorB.isLooping = true;
    }
    void worldPos;
  }
  public onSympatheticStrike(anchor: AnchorNode, gain: number, worldPos: vec3): void {
    const material = this.getMaterialForAnchor(anchor.id);
    const isPercussive = material === "WOOD" || material === "FABRIC";
    this.synthEngine.triggerNote(anchor.baseFreq, gain, material, isPercussive, false);
    void worldPos;
  }
  public onBridgeLatched(bridge: BridgeLink, worldPos: vec3): void {
    // Crisp metallic harmonic confirmation click on dock
    this.synthEngine.triggerNote(bridge.quantizedFreq, 0.45, "METAL", false, false);
    void worldPos;
  }
  public onBridgeSnapped(bridgeId: string, worldPos: vec3): void {
    // Low damped wooden thud when tension exceeds maxStrain
    this.synthEngine.triggerNote(this.synthEngine.rootFrequency, 0.6, "WOOD", true, false);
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
    if (this.cameraObject) {
      const camTr = this.cameraObject.getTransform();
      origin = camTr.getWorldPosition();
      forward = camTr.back; // Lens Studio camera looks down -Z (back vector = forward view)
      right = camTr.right;
    }
    const tablePos = origin
      .add(forward.uniformScale(0.45))
      .add(right.uniformScale(-0.12))
      .add(new vec3(0, -0.14, 0));
    const glassPos = origin
      .add(forward.uniformScale(0.45))
      .add(right.uniformScale(0.12))
      .add(new vec3(0, -0.14, 0));
    this.registerPhysicalAnchor("anchor_wood", "Table_Wood", tablePos, "WOOD", 110.0);
    this.registerPhysicalAnchor("anchor_glass", "Glass_Cup", glassPos, "GLASS", 330.0);
  }
  private onUpdate(dt: number): void {
    // Advance normalized 16-step bar phase for orbiting loop rhythm sparks
    const barDurationSec = (60.0 / this.synthEngine.bpm) * 4.0;
    this.globalBarPhase = (this.globalBarPhase + dt / barDurationSec) % 1.0;
    const anchors = this.bridgeController.getAnchors();
    for (let i = 0; i < anchors.length; i++) {
      anchors[i].loopPhase = this.globalBarPhase;
    }
  }
}
