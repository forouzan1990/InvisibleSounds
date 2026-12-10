// TensionBridgeController.ts
// Lens Studio v5.25.1 | SPECS Two-Object Tension Bridge Physics & Acoustic Coupling
export const CENTIMETERS_PER_METER = 100;
export const MAX_BRIDGES = 8;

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
}
export interface ModalAudioDelegate {
  onBridgePlucked(bridgeId: string, freqHz: number, velocity: number, worldPos: vec3): void;
  onSympatheticStrike(anchor: AnchorNode, gain: number, worldPos: vec3, fromLoop: boolean): void;
  onBridgeLatched(bridge: BridgeLink, worldPos: vec3): void;
  onBridgeSnapped(bridgeId: string, worldPos: vec3): void;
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
    this.bridges.forEach((bridge) => { bridge.activePulses.length = 0; });
    this.bridges.clear();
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
      activePulses: []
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
  /**
   * Call from Hand Tracking controller with free index fingertip world position to detect mid-span plucks.
   */
  public evaluateFingerPluck(fingerWorldPos: vec3, dt: number): void {
    if (!this.lastFingerPos || dt <= 0) {
      this.lastFingerPos = fingerWorldPos;
      return;
    }
    const fingerSpeedMps = fingerWorldPos.distance(this.lastFingerPos) / (CENTIMETERS_PER_METER * dt);
    const pluckRadiusCm = 2.2;
    if (fingerSpeedMps > 0.16) {
      this.bridges.forEach((bridge) => {
        if (bridge.pluckEnvelope > 0.75) return; // Debounce rapid re-triggers
        const posA = bridge.anchorA.sceneObject.getTransform().getWorldPosition();
        const posB = bridge.anchorB.sceneObject.getTransform().getWorldPosition();
        const distToSegment = this.distancePointToSegment(fingerWorldPos, posA, posB);
        const prevDist = this.distancePointToSegment(this.lastFingerPos!, posA, posB);
        // Trigger when finger enters pluck cylinder
        if (distToSegment <= pluckRadiusCm && prevDist > pluckRadiusCm) {
          const normalizedVel = Math.min(1.0, (fingerSpeedMps - 0.15) / 1.35);
          bridge.pluckEnvelope = Math.max(0.35, normalizedVel);
          if (this.audioDelegate) {
            this.audioDelegate.onBridgePlucked(
              bridge.id,
              bridge.quantizedFreq,
              bridge.pluckEnvelope,
              fingerWorldPos
            );
          }
        }
      });
    }
    this.lastFingerPos = fingerWorldPos;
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
        bridge.activePulses.length = 0;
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
  private distancePointToSegment(p: vec3, a: vec3, b: vec3): number {
    const ab = b.sub(a);
    const lenSq = ab.lengthSquared;
    if (lenSq < 0.01) return p.distance(a);
    const t = Math.max(0, Math.min(1, p.sub(a).dot(ab) / lenSq));
    const closest = a.add(ab.uniformScale(t));
    return p.distance(closest);
  }
}
