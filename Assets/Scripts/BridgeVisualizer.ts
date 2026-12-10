// BridgeVisualizer.ts
// Lens Studio v5.25.1 | Diegetic 3-Second Affordance & Tension Strand Visualizer
import {
  AnchorNode, bridgeSagCm, bridgeTransverse, FRET_MARKS, MAX_BRIDGES, restingBridgePoint, TensionBridgeController
} from "./TensionBridgeController";
import type { BridgeLink, SympatheticPulse } from "./TensionBridgeController";

const MIN_PULSE_TRAVEL_SECONDS = 0.35;
const PULSE_TRAIL_SPACING_SECONDS = 0.042;
const PULSE_GLOW_SECONDS = 0.14;
const RECOIL_SECONDS = 0.28;

interface DragPreviewState {
  active: boolean;
  sourceAnchorId: string;
  handWorldPos: vec3;
}
interface RecoilVisual {
  launchedAt: number;
  center: vec3;
  ends: [vec3, vec3];
  pieces: [SceneObject, SceneObject];
  spark: SceneObject;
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
  dockRingMesh!: RenderMesh;
  @input
  cameraObject!: SceneObject;
  @input
  @hint("Subdivisions per bridge strand for catenary sag + standing wave ripple")
  strandSegments: number = 14;
  private anchorVisuals: Map<string, SceneObject> = new Map();
  private readonly loopSparks = new Map<string, SceneObject>();
  private anchorDotMesh: RenderMesh | null = null;
  // The torus lies in XZ. Rotate it into the camera's XY plane.
  private readonly dockRingRotation = quat.angleAxis(Math.PI * 0.5, vec3.right());
  private strandPool: SceneObject[][] = [];
  private readonly fretMarkerPool: SceneObject[][] = [];
  private readonly fretMarkerSize = new vec3(0.5, 0.5, 0.5);
  private readonly activeFretMarkerSize = new vec3(0.68, 0.68, 0.68);
  private activeStrandCount: number = 0;
  private previewSegments: SceneObject[] = [];
  private beadPool: SceneObject[] = [];
  private activeBeadCount: number = 0;
  private readonly visiblePulses = new Map<BridgeLink, Set<SympatheticPulse>>();
  private readonly recoils: RecoilVisual[] = [];
  private nextRecoil = 0;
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
  private readonly pulseColor = new vec4(1.0, 0.78, 0.20, 1.0);
  private readonly pulseTrail = [
    { sizeCm: 1.05, color: new vec4(1.0, 0.78, 0.20, 0.66) },
    { sizeCm: 0.78, color: new vec4(1.0, 0.78, 0.20, 0.39) },
    { sizeCm: 0.52, color: new vec4(1.0, 0.78, 0.20, 0.19) }
  ];
  onAwake(): void {
    this.initializePools();
    this.createEvent("LateUpdateEvent").bind((eventData) => {
      this.onUpdate(eventData.getDeltaTime());
    });
  }
  /**
   * Updated by Hand Interaction script when user's pinch center moves near objects.
   */
  public setPinchProximityPosition(worldPos: vec3 | null): void {
    this.currentPinchPos = worldPos;
  }
  public registerAnchorVisual(id: string): void {
    if (this.anchorVisuals.has(id)) return;
    this.anchorVisuals.set(id, this.anchorNodePrefab.instantiate(this.getSceneObject()));
    const spark = this.pulseBeadPrefab.instantiate(this.getSceneObject());
    spark.enabled = false;
    spark.getTransform().setWorldScale(new vec3(0.5, 0.5, 0.5));
    this.applyColorUniform(spark, this.COLOR_SWEET);
    this.loopSparks.set(id, spark);
  }
  public unregisterAnchorVisual(id: string): void {
    this.anchorVisuals.get(id)?.destroy();
    this.loopSparks.get(id)?.destroy();
    this.anchorVisuals.delete(id);
    this.loopSparks.delete(id);
  }
  public clearLoopPulseVisuals(): void {
    for (const pulses of this.visiblePulses.values()) {
      for (const pulse of pulses) {
        if (pulse.fromLoop) pulses.delete(pulse);
      }
    }
  }
  public playDisconnectionFeedback(bridge: BridgeLink, at: vec3): void {
    const recoil = this.recoils[this.nextRecoil];
    this.nextRecoil = (this.nextRecoil + 1) % this.recoils.length;
    recoil.center = at;
    recoil.ends[0] = bridge.anchorA.sceneObject.getTransform().getWorldPosition();
    recoil.ends[1] = bridge.anchorB.sceneObject.getTransform().getWorldPosition();
    recoil.launchedAt = getTime();
  }
  public clearDisconnectionFeedback(): void {
    for (const recoil of this.recoils) this.hideRecoil(recoil);
  }
  private hideRecoil(recoil: RecoilVisual): void {
    recoil.launchedAt = -1;
    recoil.spark.enabled = false;
    for (const piece of recoil.pieces) piece.enabled = false;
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
    for (let b = 0; b < MAX_BRIDGES; b++) {
      const row: SceneObject[] = [];
      for (let s = 0; s < this.strandSegments; s++) {
        const seg = this.strandSegmentPrefab.instantiate(this.getSceneObject());
        seg.enabled = false;
        row.push(seg);
      }
      this.strandPool.push(row);
      const markers = FRET_MARKS.map(() => {
        const marker = this.pulseBeadPrefab.instantiate(this.getSceneObject());
        marker.enabled = false;
        this.applyColorUniform(marker, this.COLOR_SWEET);
        return marker;
      });
      this.fretMarkerPool.push(markers);
      const owner = this.getSceneObject();
      const recoil: RecoilVisual = {
        launchedAt: -1,
        center: vec3.zero(),
        ends: [vec3.zero(), vec3.zero()],
        pieces: [this.strandSegmentPrefab.instantiate(owner), this.strandSegmentPrefab.instantiate(owner)],
        spark: this.pulseBeadPrefab.instantiate(owner)
      };
      this.hideRecoil(recoil);
      this.recoils.push(recoil);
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
    const dockCandidate = this.dragState.active
      ? this.bridgeController.findDockCandidate(
          this.dragState.sourceAnchorId,
          this.dragState.handWorldPos,
          this.bridgeController.latchRadius
        )
      : null;
    this.updateAnchorAffordances(dockCandidate);
    this.updateDragGuideArc(dockCandidate);
    this.updateLatchedBridges();
    this.hideUnusedPoolItems();
    this.updateRecoils();
  }
  private updateRecoils(): void {
    const now = getTime();
    for (const recoil of this.recoils) {
      if (recoil.launchedAt < 0) continue;
      const phase = Math.max(0, (now - recoil.launchedAt) / RECOIL_SECONDS);
      if (phase >= 1) {
        this.hideRecoil(recoil);
        continue;
      }
      const travel = 1 - (1 - phase) ** 2;
      const tint = new vec4(1, 0.56, 0.22, 1 - phase);
      for (let i = 0; i < recoil.pieces.length; i++) {
        const inner = vec3.lerp(recoil.center, recoil.ends[i], travel);
        const outer = vec3.lerp(inner, recoil.ends[i], 0.52);
        const direction = outer.sub(inner);
        const length = direction.length;
        const piece = recoil.pieces[i];
        piece.enabled = length > 0.08;
        if (!piece.enabled) continue;
        const transform = piece.getTransform();
        transform.setWorldPosition(inner.add(direction.uniformScale(0.5)));
        const axis = direction.normalize();
        transform.setWorldRotation(quat.lookAt(axis, Math.abs(axis.y) > 0.98 ? vec3.right() : vec3.up()));
        const width = 0.35 * (1 - phase);
        transform.setWorldScale(new vec3(width, width, length));
        this.applyColorUniform(piece, tint);
      }
      recoil.spark.enabled = phase < 0.42;
      if (recoil.spark.enabled) {
        const sparkPhase = phase / 0.42;
        const diameter = 1.65 + 0.6 * sparkPhase;
        const transform = recoil.spark.getTransform();
        transform.setWorldPosition(recoil.center);
        transform.setWorldScale(new vec3(diameter, diameter, diameter));
        this.applyColorUniform(recoil.spark, new vec4(1, 0.72, 0.32, 1 - sparkPhase));
      }
    }
  }
  /**
   * 1. Renders breathing micro-dots + magnetic target rings when fingers approach (< 8 cm).
   */
  private updateAnchorAffordances(dockCandidate: AnchorNode | null): void {
    const anchors = this.bridgeController.getAnchors();
    const proximityRadiusCm = 8;
    for (const anchor of anchors) {
      const visual = this.anchorVisuals.get(anchor.id);
      if (!visual) continue;
      const meshVisual = visual.getComponent("Component.RenderMeshVisual");
      if (!meshVisual) continue;
      this.anchorDotMesh = this.anchorDotMesh ?? meshVisual.mesh;
      const transform = visual.getTransform();
      const anchorPos = anchor.sceneObject.getTransform().getWorldPosition();
      transform.setWorldPosition(anchorPos);
      // Prefab meshes are unit-sized so their scale gives the target dimensions in centimeters.
      const breathe = 1.0 + 0.15 * Math.sin(this.elapsedTime * 3.0 + anchor.baseFreq * 0.05);
      let diameterCm = 0.8 * breathe;
      let color = this.COLOR_RELAXED;
      if (anchor.isLooping) {
        diameterCm = 1.05 + 0.18 * Math.cos(anchor.loopPhase * Math.PI * 8);
        color = this.COLOR_SWEET;
      }
      // Magnetic pinch proximity halo (< 8 cm)
      if (this.currentPinchPos) {
        const dist = this.currentPinchPos.distance(anchorPos);
        if (dist < proximityRadiusCm) {
          const proximityFactor = 1.0 - dist / proximityRadiusCm;
          diameterCm = 0.8 + 1.4 * proximityFactor; // Expands up to 2.2 cm
          color = this.COLOR_SWEET;
        }
      }
      // Warm amber docking ring when dragging a bridge near Object B
      const isDockTarget = dockCandidate?.id === anchor.id;
      if (isDockTarget) {
        const pulse = 1.0 + 0.25 * Math.sin(this.elapsedTime * 12.0);
        diameterCm = 2.6 * pulse;
        color = this.COLOR_DOCK;
        transform.setWorldRotation(this.cameraObject.getTransform().getWorldRotation().multiply(this.dockRingRotation));
      }
      const mesh = isDockTarget ? this.dockRingMesh : this.anchorDotMesh;
      if (meshVisual.mesh !== mesh) meshVisual.mesh = mesh;
      transform.setWorldScale(new vec3(diameterCm, diameterCm, diameterCm));
      meshVisual.mainPassOverrides.baseColor = color;
      // Render orbiting loop rhythm spark if anchor has an active loop
      const spark = this.loopSparks.get(anchor.id);
      if (!spark) continue;
      spark.enabled = anchor.isLooping;
      if (anchor.isLooping) {
        const angle = anchor.loopPhase * Math.PI * 2.0;
        const orbitRadiusCm = 2.2;
        const orbitPos = anchorPos.add(
          new vec3(Math.cos(angle) * orbitRadiusCm, 0.6, Math.sin(angle) * orbitRadiusCm)
        );
        spark.getTransform().setWorldPosition(orbitPos);
      }
    }
  }
  /**
   * 2. Renders dotted Bezier preview arc from Object A -> Hand -> Candidate Object B.
   */
  private updateDragGuideArc(dockCandidate: AnchorNode | null): void {
    const source = this.dragState.active
      ? this.bridgeController.getAnchors().find(anchor => anchor.id === this.dragState.sourceAnchorId)
      : null;
    if (!source) {
      for (const seg of this.previewSegments) seg.enabled = false;
      return;
    }
    const p0 = source.sceneObject.getTransform().getWorldPosition();
    const p2 = dockCandidate?.sceneObject.getTransform().getWorldPosition() ?? this.dragState.handWorldPos;
    const p1 = p0
      .add(p2)
      .uniformScale(0.5)
      .add(new vec3(0, 2.5, 0)); // Gentle upward arc
    for (let i = 0; i < this.previewSegments.length; i++) {
      const t = (i + 1) / (this.previewSegments.length + 1);
      const pt = this.evalQuadraticBezier(p0, p1, p2, t);
      const seg = this.previewSegments[i];
      seg.enabled = true;
      seg.getTransform().setWorldPosition(pt);
      seg.getTransform().setWorldScale(new vec3(0.4, 0.4, 0.4));
      this.applyColorUniform(seg, dockCandidate ? this.COLOR_DOCK : this.COLOR_RELAXED);
    }
  }
  /**
   * 3. Renders latched bridges with catenary sag, standing-wave pluck vibration, and traveling pulses.
   */
  private updateLatchedBridges(): void {
    const bridges = this.bridgeController.getBridges();
    for (const bridge of this.visiblePulses.keys()) {
      if (!bridges.includes(bridge)) this.visiblePulses.delete(bridge);
    }
    const now = getTime();
    const cameraTransform = this.cameraObject.getTransform();
    const viewNormal = cameraTransform.back;
    const viewUp = cameraTransform.up;
    for (const bridge of bridges) {
      if (this.activeStrandCount >= this.strandPool.length) break;
      const row = this.strandPool[this.activeStrandCount];
      const markers = this.fretMarkerPool[this.activeStrandCount++];
      const posA = bridge.anchorA.sceneObject.getTransform().getWorldPosition();
      const posB = bridge.anchorB.sceneObject.getTransform().getWorldPosition();
      const normStrain = Math.min(1.0, bridge.strain / this.bridgeController.maxStrain);
      const strandColor = this.evaluateTensionColor(normStrain);
      // Catenary sag decreases as tension rises
      const sagDepthCm = bridgeSagCm(bridge.strain, this.bridgeController.maxStrain);
      for (let i = 0; i < FRET_MARKS.length; i++) {
        const marker = markers[i];
        marker.enabled = bridge.fretNearby;
        if (!bridge.fretNearby) continue;
        const u = FRET_MARKS[i];
        const across = bridgeTransverse(posA, posB, sagDepthCm, u, viewNormal);
        const offset = across.uniformScale(across.dot(viewUp) < 0 ? -0.5 : 0.5);
        const transform = marker.getTransform();
        transform.setWorldPosition(restingBridgePoint(posA, posB, sagDepthCm, u).add(offset));
        transform.setWorldScale(bridge.fretU === u ? this.activeFretMarkerSize : this.fretMarkerSize);
      }
      for (let s = 0; s < this.strandSegments; s++) {
        const t0 = s / this.strandSegments;
        const t1 = (s + 1) / this.strandSegments;
        const tMid = 0.5 * (t0 + t1);
        const pStart = this.evalStrandPoint(
          posA,
          posB,
          t0,
          sagDepthCm,
          bridge.pluckEnvelope,
          bridge.quantizedFreq
        );
        const pEnd = this.evalStrandPoint(
          posA,
          posB,
          t1,
          sagDepthCm,
          bridge.pluckEnvelope,
          bridge.quantizedFreq
        );
        const seg = row[s];
        seg.enabled = true;
        const mid = pStart.add(pEnd).uniformScale(0.5);
        const segVec = pEnd.sub(pStart);
        const segmentLengthCm = Math.max(0.1, segVec.length);
        seg.getTransform().setWorldPosition(mid);
        seg.getTransform().setWorldRotation(quat.lookAt(segVec.normalize(), vec3.up()));
        // Thickness thins slightly as string stretches taut
        const thicknessCm = 0.32 * (1.0 - 0.35 * normStrain);
        seg.getTransform().setWorldScale(new vec3(thicknessCm, thicknessCm, segmentLengthCm));
        this.applyColorUniform(seg, strandColor);
        // Unused parameter suppression
        void tMid;
      }
      this.updatePulseVisuals(bridge, posA, posB, sagDepthCm, now);
    }
  }
  private updatePulseVisuals(bridge: BridgeLink, posA: vec3, posB: vec3, sagDepthCm: number, now: number): void {
    let pulses = this.visiblePulses.get(bridge);
    if (!pulses) {
      if (bridge.activePulses.length === 0) return;
      pulses = new Set<SympatheticPulse>();
      this.visiblePulses.set(bridge, pulses);
    }
    for (const pulse of bridge.activePulses) pulses.add(pulse);

    for (const pulse of pulses) {
      const age = Math.max(0, now - pulse.launchedAt);
      const travel = Math.max(MIN_PULSE_TRAVEL_SECONDS, pulse.duration);
      const glowAge = age - travel;
      if (glowAge >= PULSE_GLOW_SECONDS) {
        pulses.delete(pulse);
        continue;
      }

      const forward = pulse.fromAnchorId === bridge.anchorA.id;
      const positionAt = (progress: number) => this.evalStrandPoint(
        posA, posB, forward ? progress : 1 - progress,
        sagDepthCm, bridge.pluckEnvelope, bridge.quantizedFreq
      );
      if (glowAge < 0) {
        this.spawnBead(positionAt(age / travel), 1.6, this.pulseColor);
      } else {
        const fade = glowAge / PULSE_GLOW_SECONDS;
        const glowColor = new vec4(this.pulseColor.x, this.pulseColor.y, this.pulseColor.z, 1 - fade);
        this.spawnBead(forward ? posB : posA, 2.2 + 0.45 * fade, glowColor);
      }

      for (let i = 0; i < this.pulseTrail.length; i++) {
        const progress = (age - (i + 1) * PULSE_TRAIL_SPACING_SECONDS) / travel;
        if (progress <= 0 || progress >= 1) continue;
        const trail = this.pulseTrail[i];
        this.spawnBead(positionAt(progress), trail.sizeCm, trail.color);
      }
    }
    if (pulses.size === 0) this.visiblePulses.delete(bridge);
  }
  private evalStrandPoint(
    a: vec3,
    b: vec3,
    t: number,
    sagDepthCm: number,
    pluckEnv: number,
    freqHz: number
  ): vec3 {
    const parabola = 4.0 * t * (1.0 - t);
    // Standing wave oscillation (1st + 2nd harmonic spatial modes)
    const waveAmpCm = 1.2 * pluckEnv * parabola;
    const standingWave =
      Math.sin(Math.PI * t) * Math.sin(this.elapsedTime * freqHz * 0.15) +
      0.35 * Math.sin(2.0 * Math.PI * t) * Math.cos(this.elapsedTime * freqHz * 0.3);
    return restingBridgePoint(a, b, sagDepthCm, t).add(new vec3(0, waveAmpCm * standingWave, 0));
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
  private spawnBead(worldPos: vec3, sizeCm: number, color: vec4): void {
    if (this.activeBeadCount >= this.beadPool.length) return;
    const bead = this.beadPool[this.activeBeadCount++];
    bead.enabled = true;
    bead.getTransform().setWorldPosition(worldPos);
    bead.getTransform().setWorldScale(new vec3(sizeCm, sizeCm, sizeCm));
    this.applyColorUniform(bead, color);
  }
  private hideUnusedPoolItems(): void {
    for (let b = this.activeStrandCount; b < this.strandPool.length; b++) {
      for (const seg of this.strandPool[b]) {
        seg.enabled = false;
      }
      for (const marker of this.fretMarkerPool[b]) marker.enabled = false;
    }
    for (let p = this.activeBeadCount; p < this.beadPool.length; p++) {
      this.beadPool[p].enabled = false;
    }
  }
  private applyColorUniform(obj: SceneObject, color: vec4): void {
    const meshVisual = obj.getComponent("Component.RenderMeshVisual");
    if (meshVisual) meshVisual.mainPassOverrides.baseColor = color;
  }
}
