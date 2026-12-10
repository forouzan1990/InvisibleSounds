// TensionBridgeController.ts
// Lens Studio v5.25.1 | SPECS Two-Object Tension Bridge Physics & Acoustic Coupling
export const CENTIMETERS_PER_METER = 100;
export const MAX_BRIDGES = 8;
export const FRET_MARKS = [0.25, 1 / 3, 0.5] as const;
const FRET_RADIUS_CM = 2.5;
const FRET_MARKER_RANGE_CM = 8;
const FRET_PROJECTION_SEGMENTS = 12;
const STRUM_DEBOUNCE_SEC = 0.12;
const UNHOOK_WINDOW_SEC = 0.30;
const PLUCK_RADIUS_CM = 2.2;
const SLICE_RADIUS_CM = 1.5;
const SLICE_SPEED_MPS = 0.85;
export type DisconnectionKind = "slice" | "unhook";

export function bridgeSagCm(strain: number, maxStrain: number): number {
  return 3.5 * (1 - Math.min(1, strain / maxStrain));
}
export function bridgeNoteHz(openHz: number, fretU: number): number {
  // Shorten the playing length relative to the existing audible open-string tuning.
  return openHz / (1 - fretU);
}
export function restingBridgePoint(a: vec3, b: vec3, sag: number, u: number): vec3 {
  return new vec3(a.x + (b.x - a.x) * u, a.y + (b.y - a.y) * u - 4 * sag * u * (1 - u), a.z + (b.z - a.z) * u);
}
export function bridgeTransverse(a: vec3, b: vec3, sag: number, u: number, viewNormal: vec3): vec3 {
  const tangent = new vec3(b.x - a.x, b.y - a.y - 4 * sag * (1 - 2 * u), b.z - a.z);
  let across = viewNormal.cross(tangent);
  if (across.lengthSquared < 0.001) across = vec3.up().cross(tangent);
  return across.lengthSquared > 0.001 ? across.normalize() : vec3.zero();
}

export interface AnchorNode {
  id: string;
  objectId: string;
  sceneObject: SceneObject;
  stiffness: number; // K (N/m) — e.g., Glass: 420, Wood: 180, Fabric: 65
  linearDensity: number; // mu (kg/m) — e.g., Glass: 0.012, Wood: 0.028
  damping: number; // zeta — damping coefficient
  baseFreq: number; // f1 root frequency (Hz)
  isLooping: boolean;
  loopPhase: number; // [0, 1] normalized bar phase
}
export interface SympatheticPulse {
  id: string;
  bridgeId: string;
  fromAnchorId: string;
  toAnchorId: string;
  launchedAt: number; // lens time in seconds
  progress: number; // [0, 1] travel along strand
  duration: number; // tau_d in seconds
  transmittedGain: number;
  fromLoop: boolean;
}
export interface BridgeLink {
  id: string;
  anchorA: AnchorNode;
  anchorB: AnchorNode;
  restLength: number; // L0 (meters)
  stiffnessAB: number; // Series stiffness K_AB
  linearDensityAB: number; // Average linear density mu_AB
  dampingAB: number;
  currentLength: number; // meters
  strain: number; // epsilon_AB
  tension: number; // T_AB
  quantizedFreq: number; // f_play (Hz)
  pluckEnvelope: number; // [0, 1] decays after pluck for visual standing wave
  activePulses: SympatheticPulse[];
  fretU: number;
  fretNearby: boolean;
  vibratoRatio: number;
  detached: boolean;
  lastPluckedAt: number;
}
export interface ModalAudioDelegate {
  onBridgePlucked(bridgeId: string, freqHz: number, velocity: number, worldPos: vec3): void;
  onSympatheticStrike(anchor: AnchorNode, gain: number, worldPos: vec3, fromLoop: boolean): void;
  onBridgeLatched(bridge: BridgeLink, worldPos: vec3): void;
  onBridgeSnapped(bridgeId: string, worldPos: vec3): void;
  onBridgeDisconnected(bridge: BridgeLink, at: vec3, kind: DisconnectionKind): void;
}
export enum HarmonyScale {
  Pentatonic = "Pentatonic",
  Lydian = "Lydian",
  Dorian = "Dorian"
}
const SCALE_RATIOS: Record<HarmonyScale, number[]> = {
  [HarmonyScale.Pentatonic]: [1.0, 9 / 8, 5 / 4, 3 / 2, 5 / 3, 2.0, 9 / 4, 5 / 2, 3.0],
  [HarmonyScale.Lydian]: [1.0, 9 / 8, 5 / 4, 45 / 32, 3 / 2, 5 / 3, 15 / 8, 2.0, 9 / 4],
  [HarmonyScale.Dorian]: [1.0, 9 / 8, 6 / 5, 4 / 3, 3 / 2, 5 / 3, 9 / 5, 2.0, 9 / 4]
};
@component
export class TensionBridgeController extends BaseScriptComponent {
  @input
  @hint("Base resting tension T0 (Newtons)")
  baseTension: number = 12.0;
  @input
  @hint("Exponential stiffening factor beta")
  betaStiffening: number = 2.4;
  @input
  @hint("Max strain before bridge snaps cleanly")
  maxStrain: number = 1.75;
  @input
  @hint("Magnetic capture radius (meters) for docking onto Object B")
  latchRadius: number = 0.03;
  @input
  @hint("Harmonic quantization pull [0 = continuous bend, 1 = strict scale lock]")
  harmonicSnapAlpha: number = 0.85;
  @input
  @hint("Coupling efficiency for sympathetic strikes [0..1]")
  couplingEfficiency: number = 0.72;
  private anchors: Map<string, AnchorNode> = new Map();
  private bridges: Map<string, BridgeLink> = new Map();
  private activeScale: HarmonyScale = HarmonyScale.Pentatonic;
  private audioDelegate: ModalAudioDelegate | null = null;
  private lastFingerPos: vec3 | null = null;
  private lastUnhookTap: { bridge: BridgeLink; at: number } | null = null;
  private sweepU = 0;
  private frettedBridge: BridgeLink | null = null;
  private fretNeutralOffsetCm = 0;
  private pulseCounter: number = 0;
  onAwake(): void {
    this.createEvent("UpdateEvent").bind((eventData) => {
      this.onUpdate(eventData.getDeltaTime());
    });
  }
  public setAudioDelegate(delegate: ModalAudioDelegate): void {
    this.audioDelegate = delegate;
  }
  public setHarmonyScale(scale: HarmonyScale): void {
    this.activeScale = scale;
    for (const bridge of this.bridges.values()) {
      bridge.quantizedFreq = this.computeQuantizedFrequency(
        bridge.anchorA.baseFreq, bridge.currentLength, bridge.tension, bridge.linearDensityAB
      );
    }
  }
  public registerAnchor(node: AnchorNode): void {
    this.anchors.set(node.id, node);
  }
  public unregisterAnchor(id: string): void {
    if (!this.anchors.delete(id)) return;
    for (const bridge of this.bridges.values()) {
      if (bridge.anchorA.id !== id && bridge.anchorB.id !== id) continue;
      this.detachBridge(bridge);
      this.bridges.delete(bridge.id);
    }
  }
  public getAnchors(): AnchorNode[] {
    return Array.from(this.anchors.values());
  }
  public getBridges(): BridgeLink[] {
    return Array.from(this.bridges.values());
  }
  public getBridge(id: string): BridgeLink | undefined {
    return this.bridges.get(id);
  }
  public clearAllBridges(): void {
    for (const bridge of this.bridges.values()) this.detachBridge(bridge);
    this.bridges.clear();
    this.lastFingerPos = null;
    this.clearUnhookTap();
  }
  private detachBridge(bridge: BridgeLink): void {
    if (this.frettedBridge === bridge) this.releaseFret();
    if (this.lastUnhookTap?.bridge === bridge) this.clearUnhookTap();
    bridge.fretNearby = false;
    bridge.detached = true;
    bridge.activePulses.length = 0;
  }
  /**
   * Finds the nearest valid anchor on a different object within searchRadiusM.
   */
  public findDockCandidate(
    sourceAnchorId: string,
    dragWorldPos: vec3,
    searchRadiusM: number = 0.35
  ): AnchorNode | null {
    const source = this.anchors.get(sourceAnchorId);
    if (!source) return null;
    const atCapacity = this.bridges.size >= MAX_BRIDGES;
    let bestCandidate: AnchorNode | null = null;
    let bestDist = searchRadiusM * CENTIMETERS_PER_METER;
    this.anchors.forEach((candidate) => {
      if (candidate.id === source.id || candidate.objectId === source.objectId) {
        return;
      }
      if (atCapacity && !this.getBridgeBetween(source.id, candidate.id)) return;
      const pos = candidate.sceneObject.getTransform().getWorldPosition();
      const d = dragWorldPos.distance(pos);
      if (d < bestDist || (d === bestDist && bestCandidate === null)) {
        bestDist = d;
        bestCandidate = candidate;
      }
    });
    return bestCandidate;
  }
  public getBridgeBetween(anchorAId: string, anchorBId: string): BridgeLink | undefined {
    return this.bridges.get(`${anchorAId}__${anchorBId}`) ??
      this.bridges.get(`${anchorBId}__${anchorAId}`);
  }
  /**
   * Attempts to latch a bridge when user releases pinched strand near Object B.
   */
  public tryLatchBridge(anchorAId: string, releaseWorldPos: vec3): BridgeLink | null {
    const candidateB = this.findDockCandidate(anchorAId, releaseWorldPos, this.latchRadius);
    if (!candidateB) return null;
    const anchorA = this.anchors.get(anchorAId)!;
    // Prevent duplicate bridge between same two vertices
    const existing = this.getBridgeBetween(anchorA.id, candidateB.id);
    if (existing) return existing;
    const bridgeId = `${anchorA.id}__${candidateB.id}`;
    const posA = anchorA.sceneObject.getTransform().getWorldPosition();
    const posB = candidateB.sceneObject.getTransform().getWorldPosition();
    const restLength = Math.max(0.03, posA.distance(posB) / CENTIMETERS_PER_METER);
    const stiffnessAB =
      (anchorA.stiffness * candidateB.stiffness) / (anchorA.stiffness + candidateB.stiffness);
    const linearDensityAB = 0.5 * (anchorA.linearDensity + candidateB.linearDensity);
    const dampingAB = 0.5 * (anchorA.damping + candidateB.damping);
    const bridge: BridgeLink = {
      id: bridgeId,
      anchorA,
      anchorB: candidateB,
      restLength,
      stiffnessAB,
      linearDensityAB,
      dampingAB,
      currentLength: restLength,
      strain: 0,
      tension: this.baseTension,
      quantizedFreq: this.computeQuantizedFrequency(
        anchorA.baseFreq,
        restLength,
        this.baseTension,
        linearDensityAB
      ),
      pluckEnvelope: 0.6,
      activePulses: [],
      fretU: 0,
      fretNearby: false,
      vibratoRatio: 1,
      detached: false,
      lastPluckedAt: -Infinity
    };
    this.bridges.set(bridgeId, bridge);
    if (this.audioDelegate) {
      this.audioDelegate.onBridgeLatched(bridge, posB);
    }
    return bridge;
  }
  /**
   * Triggered when user pokes an object; propagates sympathetic wave across all attached bridges.
   */
  public notifyObjectPoked(pokedAnchorId: string, velocity: number, fromLoop: boolean = false): void {
    const clampedVel = Math.max(0.05, Math.min(1.0, velocity));
    const launchedAt = getTime();
    this.bridges.forEach((bridge) => {
      let targetAnchor: AnchorNode | null = null;
      if (bridge.anchorA.id === pokedAnchorId) {
        targetAnchor = bridge.anchorB;
      } else if (bridge.anchorB.id === pokedAnchorId) {
        targetAnchor = bridge.anchorA;
      }
      if (!targetAnchor) return;
      const waveSpeed = Math.sqrt(bridge.tension / bridge.linearDensityAB);
      const tauDelay = Math.max(
        0.03,
        Math.min(1.2, bridge.currentLength / Math.max(0.2, waveSpeed))
      );
      const tensionFactor = Math.min(1.0, bridge.tension / (this.baseTension * 3.0));
      const transmittedGain =
        clampedVel *
        this.couplingEfficiency *
        Math.exp(-bridge.dampingAB * tauDelay) *
        (0.35 + 0.65 * tensionFactor);
      bridge.activePulses.push({
        id: `pulse_${++this.pulseCounter}`,
        bridgeId: bridge.id,
        fromAnchorId: pokedAnchorId,
        toAnchorId: targetAnchor.id,
        launchedAt,
        progress: 0,
        duration: tauDelay,
        transmittedGain,
        fromLoop
      });
    });
  }
  public clearLoopPulses(): void {
    for (const bridge of this.bridges.values()) {
      for (let i = bridge.activePulses.length - 1; i >= 0; i--) {
        if (bridge.activePulses[i].fromLoop) bridge.activePulses.splice(i, 1);
      }
    }
  }
  public updateFretInput(point: vec3 | null, pinching: boolean, viewNormal: vec3): void {
    const heldBridge = this.frettedBridge;
    let target: BridgeLink | null = null;
    let targetU = 0;
    let nearest = FRET_RADIUS_CM;
    for (const bridge of this.bridges.values()) {
      if (!point) {
        bridge.fretNearby = false;
        continue;
      }
      const a = bridge.anchorA.sceneObject.getTransform().getWorldPosition();
      const b = bridge.anchorB.sceneObject.getTransform().getWorldPosition();
      const sag = bridgeSagCm(bridge.strain, this.maxStrain);
      const u = this.projectFretPoint(point, a, b, sag);
      const closest = restingBridgePoint(a, b, sag, u);
      const distance = point.distance(closest);
      bridge.fretNearby = distance <= FRET_MARKER_RANGE_CM;
      if (pinching && (!heldBridge || heldBridge === bridge) && u >= 0.05 && u <= 0.85 && distance <= nearest) {
        target = bridge;
        targetU = u;
        nearest = distance;
      }
    }
    if (!target || !point) {
      this.releaseFret();
      return;
    }
    const a = target.anchorA.sceneObject.getTransform().getWorldPosition();
    const b = target.anchorB.sceneObject.getTransform().getWorldPosition();
    const sag = bridgeSagCm(target.strain, this.maxStrain);
    const transverse = bridgeTransverse(a, b, sag, targetU, viewNormal);
    const neutral = restingBridgePoint(a, b, sag, targetU);
    const offsetCm = point.sub(neutral).dot(transverse);
    if (target !== heldBridge) this.fretNeutralOffsetCm = offsetCm;
    this.frettedBridge = target;
    target.fretU = FRET_MARKS.find(mark => Math.abs(targetU - mark) <= 0.015) ?? targetU;
    // Perpendicular motion modulates effective local tension by up to 7%.
    const bend = Math.max(-1, Math.min(1, (offsetCm - this.fretNeutralOffsetCm) / 1.5));
    target.vibratoRatio = Math.sqrt(1 + 0.07 * bend);
  }
  public pluckHeldFret(worldPos: vec3): void {
    const bridge = this.frettedBridge;
    if (bridge) this.pluckBridge(bridge, 0.8, worldPos);
  }
  public findBridgeAt(point: vec3): BridgeLink | null {
    let hit: BridgeLink | null = null;
    let closest = SLICE_RADIUS_CM;
    for (const bridge of this.bridges.values()) {
      const a = bridge.anchorA.sceneObject.getTransform().getWorldPosition();
      const b = bridge.anchorB.sceneObject.getTransform().getWorldPosition();
      const sag = bridgeSagCm(bridge.strain, this.maxStrain);
      const u = this.projectFretPoint(point, a, b, sag);
      if (u < 0.12 || u > 0.88) continue;
      const distance = point.distance(restingBridgePoint(a, b, sag, u));
      if (distance <= closest) {
        hit = bridge;
        closest = distance;
      }
    }
    return hit;
  }
  public clearUnhookTap(): void {
    this.lastUnhookTap = null;
  }
  public tapBridgeToUnhook(bridge: BridgeLink, point: vec3): boolean {
    if (this.bridges.get(bridge.id) !== bridge) return false;
    const now = getTime();
    if (this.lastUnhookTap?.bridge === bridge && now - this.lastUnhookTap.at <= UNHOOK_WINDOW_SEC) {
      const a = bridge.anchorA.sceneObject.getTransform().getWorldPosition();
      const b = bridge.anchorB.sceneObject.getTransform().getWorldPosition();
      const sag = bridgeSagCm(bridge.strain, this.maxStrain);
      const u = this.projectFretPoint(point, a, b, sag);
      this.disconnectBridge(bridge, restingBridgePoint(a, b, sag, u), "unhook");
      return true;
    }
    this.lastUnhookTap = { bridge, at: now };
    return false;
  }
  private disconnectBridge(bridge: BridgeLink, at: vec3, kind: DisconnectionKind): void {
    this.detachBridge(bridge);
    this.bridges.delete(bridge.id);
    this.audioDelegate?.onBridgeDisconnected(bridge, at, kind);
  }
  private releaseFret(): void {
    if (!this.frettedBridge) return;
    this.frettedBridge.fretU = 0;
    this.frettedBridge.vibratoRatio = 1;
    this.frettedBridge = null;
  }
  private projectFretPoint(point: vec3, a: vec3, b: vec3, sag: number): number {
    // Project against the resting strand, including sag, without sampling its animated ripple.
    let bestU = 0;
    let bestDistanceSq = Infinity;
    const dx = (b.x - a.x) / FRET_PROJECTION_SEGMENTS;
    const dz = (b.z - a.z) / FRET_PROJECTION_SEGMENTS;
    let startY = a.y;
    for (let i = 0; i < FRET_PROJECTION_SEGMENTS; i++) {
      const next = (i + 1) / FRET_PROJECTION_SEGMENTS;
      const endY = a.y + (b.y - a.y) * next - 4 * sag * next * (1 - next);
      const dy = endY - startY;
      const x = point.x - (a.x + dx * i);
      const y = point.y - startY;
      const z = point.z - (a.z + dz * i);
      const lengthSq = dx * dx + dy * dy + dz * dz;
      const t = Math.max(0, Math.min(1, (x * dx + y * dy + z * dz) / Math.max(0.0001, lengthSq)));
      const distanceSq = (x - dx * t) ** 2 + (y - dy * t) ** 2 + (z - dz * t) ** 2;
      if (distanceSq < bestDistanceSq) {
        bestDistanceSq = distanceSq;
        bestU = (i + t) / FRET_PROJECTION_SEGMENTS;
      }
      startY = endY;
    }
    return bestU;
  }
  private pluckBridge(bridge: BridgeLink, velocity: number, worldPos: vec3, now: number = getTime()): void {
    if (now - bridge.lastPluckedAt < STRUM_DEBOUNCE_SEC) return;
    bridge.lastPluckedAt = now;
    bridge.pluckEnvelope = Math.max(0.35, velocity);
    const frequency = bridgeNoteHz(bridge.quantizedFreq, bridge.fretU);
    this.audioDelegate?.onBridgePlucked(bridge.id, frequency, bridge.pluckEnvelope, worldPos);
  }
  public evaluateFingerPluck(fingerWorldPos: vec3, dt: number): void {
    this.evaluateSweep(fingerWorldPos, dt, false);
  }
  public evaluateFingerSlice(fingerWorldPos: vec3, dt: number): boolean {
    return this.evaluateSweep(fingerWorldPos, dt, true);
  }
  private evaluateSweep(fingerWorldPos: vec3, dt: number, slice: boolean): boolean {
    const start = this.lastFingerPos;
    this.lastFingerPos = fingerWorldPos;
    if (!start || dt <= 0 || this.bridges.size === 0) return false;
    const motion = fingerWorldPos.sub(start);
    const speed = motion.length / (CENTIMETERS_PER_METER * dt);
    if (speed <= (slice ? SLICE_SPEED_MPS : 0.16)) return false;
    const radius = slice ? SLICE_RADIUS_CM : PLUCK_RADIUS_CM;
    const velocity = Math.min(1, (speed - 0.15) / 1.35);
    const now = getTime();
    let cutBridge: BridgeLink | null = null;
    let cutAt: vec3 | null = null;
    let first = Infinity;
    for (const bridge of this.bridges.values()) {
      if (!slice && now - bridge.lastPluckedAt < STRUM_DEBOUNCE_SEC) continue;
      const a = bridge.anchorA.sceneObject.getTransform().getWorldPosition();
      const b = bridge.anchorB.sceneObject.getTransform().getWorldPosition();
      const sag = bridgeSagCm(bridge.strain, this.maxStrain);
      const separationSq = slice ? (SLICE_SPEED_MPS * CENTIMETERS_PER_METER * dt) ** 2 : 0;
      const t = this.sweepContact(start, motion, a, b, sag, radius, separationSq);
      if (!slice && t !== Infinity) {
        this.clearUnhookTap();
        this.pluckBridge(bridge, velocity, start.add(motion.uniformScale(t)), now);
      } else if (slice && t < first) {
        first = t;
        cutBridge = bridge;
        cutAt = restingBridgePoint(a, b, sag, this.sweepU);
      }
    }
    if (!cutBridge || !cutAt) return false;
    this.disconnectBridge(cutBridge, cutAt, "slice");
    return true;
  }
  private sweepContact(
    start: vec3, motion: vec3, a: vec3, b: vec3, sag: number, radius: number, minAcrossSq: number
  ): number {
    // Compare the sampled finger segment with each resting strand segment.
    const radiusSq = radius * radius;
    const movementSq = motion.lengthSquared;
    const ex = (b.x - a.x) / FRET_PROJECTION_SEGMENTS;
    const ez = (b.z - a.z) / FRET_PROJECTION_SEGMENTS;
    let best = Infinity;
    let startY = a.y;
    for (let i = 0; i < FRET_PROJECTION_SEGMENTS; i++) {
      const u = (i + 1) / FRET_PROJECTION_SEGMENTS;
      const endY = a.y + (b.y - a.y) * u - 4 * sag * u * (1 - u);
      const ey = endY - startY;
      const rx = start.x - a.x - ex * i;
      const ry = start.y - startY;
      const rz = start.z - a.z - ez * i;
      startY = endY;
      const edgeSq = Math.max(0.0001, ex * ex + ey * ey + ez * ez);
      const edgeOffset = ex * rx + ey * ry + ez * rz;
      const initial = Math.max(0, Math.min(1, edgeOffset / edgeSq));
      if ((rx - ex * initial) ** 2 + (ry - ey * initial) ** 2 + (rz - ez * initial) ** 2 <= radiusSq) {
        return Infinity;
      }
      const alignment = motion.x * ex + motion.y * ey + motion.z * ez;
      const denominator = movementSq * edgeSq - alignment * alignment;
      if (denominator <= minAcrossSq * edgeSq) continue;
      const offset = motion.x * rx + motion.y * ry + motion.z * rz;
      let t = Math.max(0, Math.min(1, (alignment * edgeOffset - offset * edgeSq) / denominator));
      const edgeT = (alignment * t + edgeOffset) / edgeSq;
      const clampedEdgeT = Math.max(0, Math.min(1, edgeT));
      if (edgeT !== clampedEdgeT) t = Math.max(0, Math.min(1, (alignment * clampedEdgeT - offset) / movementSq));
      if (t <= 0 || t >= best) continue;
      const contactU = (i + clampedEdgeT) / FRET_PROJECTION_SEGMENTS;
      if (minAcrossSq > 0 && (contactU < 0.08 || contactU > 0.92)) continue;
      const dx = rx + motion.x * t - ex * clampedEdgeT;
      const dy = ry + motion.y * t - ey * clampedEdgeT;
      const dz = rz + motion.z * t - ez * clampedEdgeT;
      if (dx * dx + dy * dy + dz * dz <= radiusSq) {
        best = t;
        this.sweepU = contactU;
      }
    }
    return best;
  }
  private onUpdate(dt: number): void {
    const snappedIds: string[] = [];
    const now = getTime();
    this.bridges.forEach((bridge) => {
      const posA = bridge.anchorA.sceneObject.getTransform().getWorldPosition();
      const posB = bridge.anchorB.sceneObject.getTransform().getWorldPosition();
      const lengthM = Math.max(0.01, posA.distance(posB) / CENTIMETERS_PER_METER);
      const strain = (lengthM - bridge.restLength) / bridge.restLength;
      if (strain > this.maxStrain) {
        this.detachBridge(bridge);
        snappedIds.push(bridge.id);
        if (this.audioDelegate) {
          this.audioDelegate.onBridgeSnapped(bridge.id, posA.add(posB).uniformScale(0.5));
        }
        return;
      }
      const positiveStrain = Math.max(0, strain);
      const tension =
        this.baseTension +
        bridge.stiffnessAB * (Math.exp(this.betaStiffening * positiveStrain) - 1.0);
      bridge.currentLength = lengthM;
      bridge.strain = positiveStrain;
      bridge.tension = tension;
      bridge.quantizedFreq = this.computeQuantizedFrequency(
        bridge.anchorA.baseFreq,
        lengthM,
        tension,
        bridge.linearDensityAB
      );
      // Decay visual standing-wave envelope
      bridge.pluckEnvelope = Math.max(0, bridge.pluckEnvelope - dt * 1.8);
      // Advance traveling sympathetic pulses
      for (let i = bridge.activePulses.length - 1; i >= 0; i--) {
        const pulse = bridge.activePulses[i];
        if (pulse.progress >= 1.0) {
          // Keep the arrival bead visible through LateUpdate on the frame it sounded.
          bridge.activePulses.splice(i, 1);
          continue;
        }
        pulse.progress = Math.min(1.0, (now - pulse.launchedAt) / pulse.duration);
        if (pulse.progress >= 1.0) {
          const target = this.anchors.get(pulse.toAnchorId);
          if (target && this.audioDelegate) {
            const hitPos = target.sceneObject.getTransform().getWorldPosition();
            this.audioDelegate.onSympatheticStrike(target, pulse.transmittedGain, hitPos, pulse.fromLoop);
          }
        }
      }
    });
    for (const id of snappedIds) {
      this.bridges.delete(id);
    }
  }
  private computeQuantizedFrequency(
    rootHz: number,
    lengthM: number,
    tensionN: number,
    density: number
  ): number {
    const rawFreq = (0.5 / lengthM) * Math.sqrt(tensionN / density);
    const ratios = SCALE_RATIOS[this.activeScale];
    let nearestTarget = rootHz;
    let minDiff = Number.MAX_VALUE;
    for (const r of ratios) {
      const candidate = rootHz * r;
      const diff = Math.abs(rawFreq - candidate);
      if (diff < minDiff) {
        minDiff = diff;
        nearestTarget = candidate;
      }
    }
    // Clamp within comfortable open-ear melodic range (110 Hz - 880 Hz)
    const blended =
      (1.0 - this.harmonicSnapAlpha) * rawFreq + this.harmonicSnapAlpha * nearestTarget;
    return Math.max(110.0, Math.min(880.0, blended));
  }
}
