// BridgeVisualizer.ts
// Lens Studio v5.25.1 | Diegetic 3-Second Affordance & Tension Strand Visualizer
import { AnchorNode, BridgeLink, TensionBridgeController } from "./TensionBridgeController";
interface DragPreviewState {
  active: boolean;
  sourceAnchorId: string;
  handWorldPos: vec3;
}
@component
export class BridgeVisualizer extends BaseScriptComponent {
  @input
  bridgeController!: TensionBridgeController;
  @input
  @hint("Prefab for subtle breathing anchor dot + magnetic halo")
  anchorNodePrefab!: ObjectPrefab;
  @input
  @hint("Prefab for strand segment or procedural ribbon mesh with uTension & uColor uniforms")
  strandSegmentPrefab!: ObjectPrefab;
  @input
  @hint("Prefab for traveling sympathetic impulse bead & loop rhythm spark")
  pulseBeadPrefab!: ObjectPrefab;
  @input
  @hint("Subdivisions per bridge strand for catenary sag + standing wave ripple")
  strandSegments: number = 14;
  private anchorVisuals: Map<string, SceneObject> = new Map();
  private strandPool: SceneObject[][] = [];
  private activeStrandCount: number = 0;
  private previewSegments: SceneObject[] = [];
  private beadPool: SceneObject[] = [];
  private activeBeadCount: number = 0;
  private dragState: DragPreviewState = {
    active: false,
    sourceAnchorId: "",
    handWorldPos: vec3.zero()
  };
  private currentPinchPos: vec3 | null = null;
  private elapsedTime: number = 0;
  // Diegetic color palette (Cyan -> Bioluminescent Teal -> Warm Amber)
  private readonly COLOR_RELAXED = new vec4(0.0, 0.94, 1.0, 0.85); // #00F0FF
  private readonly COLOR_SWEET = new vec4(0.18, 0.90, 0.62, 0.92); // #2EE59D
  private readonly COLOR_TENSE = new vec4(1.0, 0.62, 0.11, 0.96); // #FF9F1C
  private readonly COLOR_DOCK = new vec4(1.0, 0.70, 0.28, 1.0); // #FFB347
  onAwake(): void {
    this.initializePools();
    this.createEvent("UpdateEvent").bind((eventData) => {
      this.onUpdate(eventData.getDeltaTime());
    });
  }
  /**
   * Updated by Hand Interaction script when user's pinch center moves near objects.
   */
  public setPinchProximityPosition(worldPos: vec3 | null): void {
    this.currentPinchPos = worldPos;
  }
  /**
   * Updated while user is actively pinching & dragging a strand from Object A.
   */
  public setDragPreview(
    active: boolean,
    sourceAnchorId: string = "",
    handWorldPos: vec3 = vec3.zero()
  ): void {
    this.dragState.active = active;
    this.dragState.sourceAnchorId = sourceAnchorId;
    this.dragState.handWorldPos = handWorldPos;
  }
  private initializePools(): void {
    // Pre-allocate preview dotted arc segments (10 dots)
    for (let i = 0; i < 10; i++) {
      const seg = this.previewSegments[i] = this.pulseBeadPrefab.instantiate(
        this.getSceneObject()
      );
      seg.enabled = false;
    }
    // Pre-allocate up to 8 simultaneous bridges
    for (let b = 0; b < 8; b++) {
      const row: SceneObject[] = [];
      for (let s = 0; s < this.strandSegments; s++) {
        const seg = this.strandSegmentPrefab.instantiate(this.getSceneObject());
        seg.enabled = false;
        row.push(seg);
      }
      this.strandPool.push(row);
    }
    // Pre-allocate 24 pulse/rhythm beads
    for (let p = 0; p < 24; p++) {
      const bead = this.pulseBeadPrefab.instantiate(this.getSceneObject());
      bead.enabled = false;
      this.beadPool.push(bead);
    }
  }
  private onUpdate(dt: number): void {
    this.elapsedTime += dt;
    this.activeStrandCount = 0;
    this.activeBeadCount = 0;
    this.updateAnchorAffordances();
    this.updateDragGuideArc();
    this.updateLatchedBridges();
    this.hideUnusedPoolItems();
  }
  /**
   * 1. Renders breathing micro-dots + magnetic target rings when fingers approach (< 8 cm).
   */
  private updateAnchorAffordances(): void {
    const anchors = this.bridgeController.getAnchors();
    const dockCandidate = this.dragState.active
      ? this.bridgeController.findDockCandidate(
          this.dragState.sourceAnchorId,
          this.dragState.handWorldPos,
          0.35
        )
      : null;
    for (const anchor of anchors) {
      let visual = this.anchorVisuals.get(anchor.id);
      if (!visual) {
        visual = this.anchorNodePrefab.instantiate(this.getSceneObject());
        this.anchorVisuals.set(anchor.id, visual);
      }
      const anchorPos = anchor.sceneObject.getTransform().getWorldPosition();
      visual.getTransform().setWorldPosition(anchorPos);
      // Base subtle breathing scale (0.008m)
      const breathe = 1.0 + 0.15 * Math.sin(this.elapsedTime * 3.0 + anchor.baseFreq * 0.05);
      let targetScale = 0.008 * breathe;
      let color = this.COLOR_RELAXED;
      // Magnetic pinch proximity halo (< 8 cm)
      if (this.currentPinchPos) {
        const dist = this.currentPinchPos.distance(anchorPos);
        if (dist < 0.08) {
          const proximityFactor = 1.0 - dist / 0.08;
          targetScale = 0.008 + 0.014 * proximityFactor; // Expands up to 2.2 cm
          color = this.COLOR_SWEET;
        }
      }
      // Warm amber docking ring when dragging a bridge near Object B
      if (dockCandidate && dockCandidate.id === anchor.id) {
        const snapDist = this.dragState.handWorldPos.distance(anchorPos);
        const pulse = 1.0 + 0.25 * Math.sin(this.elapsedTime * 12.0);
        targetScale = (snapDist <= this.bridgeController.latchRadius ? 0.026 : 0.018) * pulse;
        color = this.COLOR_DOCK;
      }
      visual.getTransform().setWorldScale(new vec3(targetScale, targetScale, targetScale));
      this.applyColorUniform(visual, color);
      // Render orbiting loop rhythm spark if anchor has an active loop
      if (anchor.isLooping) {
        const angle = anchor.loopPhase * Math.PI * 2.0;
        const orbitRadius = 0.022;
        const orbitPos = anchorPos.add(
          new vec3(Math.cos(angle) * orbitRadius, 0.006, Math.sin(angle) * orbitRadius)
        );
        this.spawnBead(orbitPos, 0.005, this.COLOR_SWEET);
      }
    }
  }
  /**
   * 2. Renders dotted Bezier preview arc from Object A -> Hand -> Candidate Object B.
   */
  private updateDragGuideArc(): void {
    if (!this.dragState.active) {
      for (const seg of this.previewSegments) seg.enabled = false;
      return;
    }
    const anchors = this.bridgeController.getAnchors();
    const source = anchors.find((a) => a.id === this.dragState.sourceAnchorId);
    if (!source) return;
    const p0 = source.sceneObject.getTransform().getWorldPosition();
    const candidateB = this.bridgeController.findDockCandidate(
      source.id,
      this.dragState.handWorldPos,
      0.35
    );
    // Snap guide endpoint to Object B when within 3 cm latch radius
    const p2 =
      candidateB &&
      this.dragState.handWorldPos.distance(
        candidateB.sceneObject.getTransform().getWorldPosition()
      ) <= this.bridgeController.latchRadius
        ? candidateB.sceneObject.getTransform().getWorldPosition()
        : this.dragState.handWorldPos;
    const p1 = p0
      .add(p2)
      .uniformScale(0.5)
      .add(new vec3(0, 0.025, 0)); // Gentle upward arc
    for (let i = 0; i < this.previewSegments.length; i++) {
      const t = (i + 1) / (this.previewSegments.length + 1);
      const pt = this.evalQuadraticBezier(p0, p1, p2, t);
      const seg = this.previewSegments[i];
      seg.enabled = true;
      seg.getTransform().setWorldPosition(pt);
      seg.getTransform().setWorldScale(new vec3(0.004, 0.004, 0.004));
      this.applyColorUniform(seg, candidateB ? this.COLOR_DOCK : this.COLOR_RELAXED);
    }
  }
  /**
   * 3. Renders latched bridges with catenary sag, standing-wave pluck vibration, and traveling pulses.
   */
  private updateLatchedBridges(): void {
    const bridges = this.bridgeController.getBridges();
    for (const bridge of bridges) {
      if (this.activeStrandCount >= this.strandPool.length) break;
      const row = this.strandPool[this.activeStrandCount++];
      const posA = bridge.anchorA.sceneObject.getTransform().getWorldPosition();
      const posB = bridge.anchorB.sceneObject.getTransform().getWorldPosition();
      const normStrain = Math.min(1.0, bridge.strain / this.bridgeController.maxStrain);
      const strandColor = this.evaluateTensionColor(normStrain);
      // Catenary sag decreases as tension rises
      const sagDepth = 0.035 * (1.0 - normStrain);
      for (let s = 0; s < this.strandSegments; s++) {
        const t0 = s / this.strandSegments;
        const t1 = (s + 1) / this.strandSegments;
        const tMid = 0.5 * (t0 + t1);
        const pStart = this.evalStrandPoint(
          posA,
          posB,
          t0,
          sagDepth,
          bridge.pluckEnvelope,
          bridge.quantizedFreq
        );
        const pEnd = this.evalStrandPoint(
          posA,
          posB,
          t1,
          sagDepth,
          bridge.pluckEnvelope,
          bridge.quantizedFreq
        );
        const seg = row[s];
        seg.enabled = true;
        const mid = pStart.add(pEnd).uniformScale(0.5);
        const segVec = pEnd.sub(pStart);
        const segLen = Math.max(0.001, segVec.length);
        seg.getTransform().setWorldPosition(mid);
        seg.getTransform().setWorldRotation(quat.lookAt(segVec.normalize(), vec3.up()));
        // Thickness thins slightly as string stretches taut
        const thickness = 0.0032 * (1.0 - 0.35 * normStrain);
        seg.getTransform().setWorldScale(new vec3(thickness, thickness, segLen));
        this.applyColorUniform(seg, strandColor);
        // Unused parameter suppression
        void tMid;
      }
      // Render traveling sympathetic impulse beads along the bridge
      for (const pulse of bridge.activePulses) {
        const forward = pulse.fromAnchorId === bridge.anchorA.id;
        const u = forward ? pulse.progress : 1.0 - pulse.progress;
        const beadPos = this.evalStrandPoint(
          posA,
          posB,
          u,
          sagDepth,
          bridge.pluckEnvelope,
          bridge.quantizedFreq
        );
        this.spawnBead(beadPos, 0.009, this.COLOR_DOCK);
      }
    }
  }
  private evalStrandPoint(
    a: vec3,
    b: vec3,
    t: number,
    sagDepth: number,
    pluckEnv: number,
    freqHz: number
  ): vec3 {
    const linear = a.add(b.sub(a).uniformScale(t));
    const parabola = 4.0 * t * (1.0 - t);
    // Gravity sag
    const sagOffset = new vec3(0, -sagDepth * parabola, 0);
    // Standing wave oscillation (1st + 2nd harmonic spatial modes)
    const waveAmp = 0.012 * pluckEnv * parabola;
    const standingWave =
      Math.sin(Math.PI * t) * Math.sin(this.elapsedTime * freqHz * 0.15) +
      0.35 * Math.sin(2.0 * Math.PI * t) * Math.cos(this.elapsedTime * freqHz * 0.3);
    return linear.add(sagOffset).add(new vec3(0, waveAmp * standingWave, 0));
  }
  private evalQuadraticBezier(p0: vec3, p1: vec3, p2: vec3, t: number): vec3 {
    const u = 1.0 - t;
    return p0
      .uniformScale(u * u)
      .add(p1.uniformScale(2.0 * u * t))
      .add(p2.uniformScale(t * t));
  }
  private evaluateTensionColor(normStrain: number): vec4 {
    if (normStrain < 0.5) {
      return vec4.lerp(this.COLOR_RELAXED, this.COLOR_SWEET, normStrain * 2.0);
    }
    return vec4.lerp(this.COLOR_SWEET, this.COLOR_TENSE, (normStrain - 0.5) * 2.0);
  }
  private spawnBead(worldPos: vec3, radius: number, color: vec4): void {
    if (this.activeBeadCount >= this.beadPool.length) return;
    const bead = this.beadPool[this.activeBeadCount++];
    bead.enabled = true;
    bead.getTransform().setWorldPosition(worldPos);
    bead.getTransform().setWorldScale(new vec3(radius, radius, radius));
    this.applyColorUniform(bead, color);
  }
  private hideUnusedPoolItems(): void {
    for (let b = this.activeStrandCount; b < this.strandPool.length; b++) {
      for (const seg of this.strandPool[b]) {
        seg.enabled = false;
      }
    }
    for (let p = this.activeBeadCount; p < this.beadPool.length; p++) {
      this.beadPool[p].enabled = false;
    }
  }
  private applyColorUniform(obj: SceneObject, color: vec4): void {
    const meshVisual = obj.getComponent("Component.RenderMeshVisual") as RenderMeshVisual;
    if (meshVisual && meshVisual.mainPass) {
      meshVisual.mainPass.baseColor = color;
    }
  }
}
