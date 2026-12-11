/**
 * ModalSynthEngine.ts
 * Real-time PCM instrument voices, anti-fatigue filtering, and loop sequencing for SPECS.
 */
import { bridgeNoteHz } from "./TensionBridgeController";
import type { BridgeLink } from "./TensionBridgeController";
import { MASTER_TARGET_POWER, MAX_AUDIO_VOICES } from "./AudioLimits";
import { TOM_SAMPLE_RATE, TomSampleBank } from "./ResonancePools/TomSampleBank";

export type MaterialPreset = "WOOD" | "GLASS" | "METAL" | "FABRIC" | "PLASTIC";
export type ScaleMood = "PENTATONIC" | "LYDIAN" | "DORIAN";
interface InstrumentProfile {
  ratios?: [number, number, number];
  cutoffBaseHz: number;
  cutoffRangeHz: number;
  durationSec: number;
}
interface ModalVoice {
  active: boolean;
  fromLoop: boolean;
  releaseSamples: number;
  ageSamples: number;
  endSamples: number;
  stealFadeSamples: number;
  stealFadeTotal: number;
  material: MaterialPreset;
  frequency: number;
  velocity: number;
  strikeLevel: number;
  phases: [number, number, number];
  phaseSteps: [number, number, number];
  noiseSeed: number;
  noiseLow: number;
  // Per-voice anti-fatigue low-pass filter state
  lpState: number;
  lpAlpha: number;
  bridge: BridgeLink | null;
  pitchScale: number;
  targetPitchScale: number;
  tomNote: number;
  tomStrong: boolean;
}
export type LoopState = "idle" | "recording" | "playing" | "overdubbing" | "paused";
export interface LoopStepEvent {
  anchorId: string;
  otherAnchorId?: string;
  rawFreq: number;
  velocity: number;
  material: MaterialPreset;
  isPercussive: boolean;
  firstBar: number;
  fretU: number;
}
export const LOOP_STEPS = 16;
const MOODS: readonly ScaleMood[] = ["PENTATONIC", "LYDIAN", "DORIAN"];
const INSTRUMENT_PROFILES: Record<MaterialPreset, InstrumentProfile> = {
  WOOD: { ratios: [1, 2.98, 5.85], cutoffBaseHz: 900, cutoffRangeHz: 3000, durationSec: 1.35 },
  GLASS: { ratios: [1, 2.01, 3.83], cutoffBaseHz: 2200, cutoffRangeHz: 4300, durationSec: 2.4 },
  METAL: { ratios: [1, 2, 3], cutoffBaseHz: 1350, cutoffRangeHz: 5150, durationSec: 4.1 },
  FABRIC: { cutoffBaseHz: 280, cutoffRangeHz: 1200, durationSec: 0.75 },
  PLASTIC: { cutoffBaseHz: 1750, cutoffRangeHz: 4250, durationSec: 0.46 }
};
const SCALE_RATIOS: Record<ScaleMood, number[]> = {
  PENTATONIC: [1.0, 9 / 8, 5 / 4, 3 / 2, 5 / 3, 2.0, 9 / 4, 5 / 2, 3.0],
  LYDIAN: [1.0, 9 / 8, 5 / 4, 45 / 32, 3 / 2, 5 / 3, 15 / 8, 2.0, 9 / 4],
  DORIAN: [1.0, 9 / 8, 6 / 5, 4 / 3, 3 / 2, 5 / 3, 9 / 5, 2.0, 9 / 4]
};
@component
export class ModalSynthEngine extends BaseScriptComponent {
  @input
  @hint("Assign an AudioTrackAsset configured as Audio Output")
  audioOutputAsset: AudioTrackAsset;
  @input
  @hint("AudioComponent playing the AudioOutputAsset")
  audioComponent: AudioComponent;
  @input
  @hint("24000 Hz recommended for SPECS thermal/CPU balance")
  sampleRate: number = 24000;
  @input
  @hint("Global root pitch in Hz (e.g. 110 Hz = A2)")
  rootFrequency: number = 110.0;
  @input
  @hint("Magnetic pull toward consonant scale intervals (0.0 - 1.0)")
  harmonicSnapAlpha: number = 0.85;
  @input
  @hint("Tempo in BPM for the organic loop sequencer")
  bpm: number = 96.0;
  @input
  @hint("Enable subtle ambient binaural bed (-24 dBFS)")
  enableAmbientBed: boolean = true;
  private audioControl: AudioOutputProvider;
  private frameBuffer: Float32Array;
  private voices: ModalVoice[] = [];
  private loopState: LoopState = "idle";
  private resumeState: LoopState = "idle";
  private readonly loopSteps: LoopStepEvent[][] = Array.from({ length: LOOP_STEPS }, () => []);
  private readonly loopingAnchors = new Set<string>();
  private loopStep = 0;
  private loopStepSample = 0;
  private loopBar = 0;
  private onLoopNote?: (event: LoopStepEvent) => number | undefined;
  private onLoopStop?: () => void;
  private currentMood: ScaleMood = "PENTATONIC";
  private sampleCounter = 0;
  // Ambient Binaural Bed State
  private bedPhaseL: number = 0;
  private bedPhaseR: number = 0;
  private bedEnergyEnvelope: number = 0;
  private masterPower: number = 0;
  private masterGain: number = 1;
  private tomBank: TomSampleBank | null = null;
  onAwake(): void {
    this.initVoicePool();
    this.initAudioOutput();
    this.createEvent("UpdateEvent").bind(() => this.onUpdate());
  }
  private initVoicePool(): void {
    const stealSamples = Math.floor(this.sampleRate * 0.04); // 40ms anti-click fade
    for (let i = 0; i < MAX_AUDIO_VOICES; i++) {
      this.voices.push({
        active: false,
        fromLoop: false,
        releaseSamples: 0,
        ageSamples: 0,
        endSamples: 0,
        stealFadeSamples: 0,
        stealFadeTotal: stealSamples,
        material: "WOOD",
        frequency: 0,
        velocity: 0,
        strikeLevel: 0,
        phases: [0, 0, 0],
        phaseSteps: [0, 0, 0],
        noiseSeed: 0,
        noiseLow: 0,
        lpState: 0,
        lpAlpha: 0.4,
        bridge: null,
        pitchScale: 1,
        targetPitchScale: 1,
        tomNote: -1,
        tomStrong: false
      });
    }
  }
  private initAudioOutput(): void {
    if (!this.audioOutputAsset || !this.audioComponent) {
      print("[ModalSynthEngine] Missing audioOutputAsset or audioComponent.");
      return;
    }
    this.audioControl = this.audioOutputAsset.control as AudioOutputProvider;
    this.audioControl.sampleRate = this.sampleRate;
    this.frameBuffer = new Float32Array(this.audioControl.maxFrameSize);
    this.audioComponent.audioTrack = this.audioOutputAsset;
    this.audioComponent.play(-1);
  }
  // =========================================================================
  // PUBLIC API (Called by TensionBridgeController & Palm Micro-Menu)
  // =========================================================================
  /**
   * Triggers a modal pluck or percussive surface poke with anti-fatigue filtering
   * and harmonic interval snapping.
   */
  public triggerNote(
    rawFreq: number,
    velocity: number,
    material: MaterialPreset = "GLASS",
    isPercussive: boolean = false,
    fromLoop: boolean = false
  ): number {
    const quantizedFreq = this.tuneNote(rawFreq, material);
    this.playNote(quantizedFreq, velocity, material, isPercussive, fromLoop);
    return quantizedFreq;
  }
  public triggerFrettedNote(bridge: BridgeLink, rawFreq: number, velocity: number): void {
    this.playNote(this.quantizeToScale(rawFreq), velocity, "GLASS", false, false, bridge);
  }
  public setTomBank(bank: TomSampleBank | null): void {
    this.clearTomVoices();
    this.tomBank = bank;
  }
  public clearTomVoices(): void {
    for (const voice of this.voices) {
      if (voice.active && voice.tomNote >= 0) voice.active = false;
    }
  }
  public triggerTom(note: number, strong: boolean): void {
    const bank = this.tomBank;
    if (!bank) return;
    const voice = this.voices[this.nextVoiceIndex()];
    voice.stealFadeSamples = voice.active ? Math.ceil(this.sampleRate * 0.003) : 0;
    voice.active = true;
    voice.fromLoop = false;
    voice.bridge = null;
    voice.ageSamples = 0;
    voice.releaseSamples = 0;
    voice.endSamples = Math.ceil(bank.end(note) * this.sampleRate / TOM_SAMPLE_RATE);
    voice.tomNote = note;
    voice.tomStrong = strong;
  }
  private playNote(
    freq: number, velocity: number, material: MaterialPreset, isPercussive: boolean, fromLoop: boolean,
    bridge: BridgeLink | null = null
  ): void {
    const v = Math.max(0.05, Math.min(1.0, velocity));
    this.allocateAndStartVoice(freq, v, material, isPercussive, fromLoop, bridge);
    this.bedEnergyEnvelope = Math.min(1.0, this.bedEnergyEnvelope + v * 0.35);
  }
  public setLoopCallbacks(onNote: (event: LoopStepEvent) => number | undefined, onStop: () => void): void {
    this.onLoopNote = onNote;
    this.onLoopStop = onStop;
  }
  public recordLoopStrike(
    anchorId: string, otherAnchorId: string | undefined, rawFreq: number, velocity: number,
    material: MaterialPreset, isPercussive: boolean, fretU: number = 0
  ): void {
    if (this.loopState !== "recording" && this.loopState !== "overdubbing") return;
    const step = this.loopSteps[this.loopStep];
    const firstBar = this.loopState === "overdubbing" ? this.loopBar + 1 : 0;
    const event: LoopStepEvent = { anchorId, otherAnchorId, rawFreq, velocity, material, isPercussive, firstBar, fretU };
    const existing = step.findIndex(note => note.anchorId === anchorId && note.otherAnchorId === otherAnchorId);
    if (existing < 0) step.push(event);
    else step[existing] = event;
    this.loopingAnchors.add(anchorId);
    if (otherAnchorId !== undefined) this.loopingAnchors.add(otherAnchorId);
  }
  public getLoopState(): LoopState {
    return this.loopState;
  }
  public getLoopStep(): number {
    return this.loopStep;
  }
  public getLoopPhase(): number {
    return (this.loopStep + this.loopStepSample / this.samplesPerStep()) / LOOP_STEPS;
  }
  public isAnchorLooping(anchorId: string): boolean {
    return this.loopState !== "paused" && this.loopingAnchors.has(anchorId);
  }
  public toggleLoopRecording(): void {
    const state = this.loopState === "paused" ? this.resumeState : this.loopState;
    switch (state) {
      case "idle":
        this.loopState = "recording";
        break;
      case "recording":
        this.loopState = this.loopingAnchors.size > 0 ? "playing" : "idle";
        this.loopStep = 0;
        this.loopStepSample = 0;
        this.loopBar = 0;
        break;
      case "playing":
        this.loopState = "overdubbing";
        break;
      case "overdubbing":
        this.loopState = "playing";
        break;
    }
  }
  public toggleLoopPlayback(): void {
    if (this.loopState === "idle") return;
    if (this.loopState === "paused") {
      this.loopState = this.resumeState;
      return;
    }
    this.resumeState = this.loopState;
    this.loopState = "paused";
    this.stopLoopPlayback();
  }
  public getScaleMood(): ScaleMood {
    return this.currentMood;
  }
  public setScaleMood(mood: ScaleMood): void {
    this.currentMood = mood;
  }
  public getNextScaleMood(): ScaleMood {
    return MOODS[(MOODS.indexOf(this.currentMood) + 1) % MOODS.length];
  }
  public clearAllLoops(): void {
    for (const step of this.loopSteps) step.length = 0;
    this.loopingAnchors.clear();
    this.loopState = "idle";
    this.resumeState = "idle";
    this.loopStep = 0;
    this.loopStepSample = 0;
    this.loopBar = 0;
    this.stopLoopPlayback();
  }
  public removeAnchorFromLoops(anchorId: string): void {
    if (!this.loopingAnchors.has(anchorId)) return;
    this.loopingAnchors.clear();
    for (const step of this.loopSteps) {
      for (let i = step.length - 1; i >= 0; i--) {
        const note = step[i];
        if (note.anchorId === anchorId || note.otherAnchorId === anchorId) {
          step.splice(i, 1);
        } else {
          this.loopingAnchors.add(note.anchorId);
          if (note.otherAnchorId !== undefined) this.loopingAnchors.add(note.otherAnchorId);
        }
      }
    }
    if (this.loopingAnchors.size === 0) this.clearAllLoops();
  }
  public resetWorkspaceAudio(): void {
    this.clearAllLoops();
    for (const voice of this.voices) {
      if (voice.active && voice.releaseSamples === 0) voice.releaseSamples = voice.stealFadeTotal;
    }
    this.bedEnergyEnvelope = 0;
  }
  private stopLoopPlayback(): void {
    for (const voice of this.voices) {
      if (voice.active && voice.fromLoop && voice.releaseSamples === 0) {
        voice.releaseSamples = voice.stealFadeTotal;
      }
    }
    this.onLoopStop?.();
  }
  public getActiveVoiceCount(): number {
    let count = 0;
    for (let i = 0; i < MAX_AUDIO_VOICES; i++) {
      if (this.voices[i].active) count++;
    }
    return count;
  }
  // =========================================================================
  // HARMONIC GRAVITY QUANTIZER
  // =========================================================================
  private tuneNote(rawFreq: number, material: MaterialPreset): number {
    if (material === "FABRIC" || material === "PLASTIC") {
      return Math.max(55.0, Math.min(1760.0, rawFreq));
    }
    return this.quantizeToScale(rawFreq);
  }
  public quantizeToScale(rawFreq: number): number {
    const clamped = Math.max(55.0, Math.min(1760.0, rawFreq));
    const ratios = SCALE_RATIOS[this.currentMood];
    let bestTarget = this.rootFrequency;
    let minDiff = Number.MAX_VALUE;
    // Search across 4 octaves relative to rootFrequency
    for (let oct = 0; oct < 4; oct++) {
      const octMult = Math.pow(2, oct);
      for (let i = 0; i < ratios.length; i++) {
        const candidate = this.rootFrequency * octMult * ratios[i];
        const diff = Math.abs(clamped - candidate);
        if (diff < minDiff) {
          minDiff = diff;
          bestTarget = candidate;
        }
      }
    }
    // Soft magnetic pull preserves expressive slide bends while preventing sour notes
    return (1.0 - this.harmonicSnapAlpha) * clamped + this.harmonicSnapAlpha * bestTarget;
  }
  // =========================================================================
  // VOICE ALLOCATION & ANTI-FATIGUE FILTER SETUP
  // =========================================================================
  private nextVoiceIndex(): number {
    let oldestIndex = 0;
    let oldestAge = -1;
    for (let i = 0; i < MAX_AUDIO_VOICES; i++) {
      if (!this.voices[i].active) return i;
      if (this.voices[i].ageSamples > oldestAge) {
        oldestAge = this.voices[i].ageSamples;
        oldestIndex = i;
      }
    }
    return oldestIndex;
  }
  private allocateAndStartVoice(
    freq: number,
    velocity: number,
    material: MaterialPreset,
    isPercussive: boolean,
    fromLoop: boolean,
    bridge: BridgeLink | null
  ): void {
    const chosenIdx = this.nextVoiceIndex();
    const voice = this.voices[chosenIdx];
    const profile = INSTRUMENT_PROFILES[material];
    const velocitySquared = velocity * velocity;
    const cutoffHz = profile.cutoffBaseHz + profile.cutoffRangeHz * velocitySquared;
    const dt = 1.0 / this.sampleRate;
    const rc = 1.0 / (2.0 * Math.PI * cutoffHz);
    const lpAlpha = dt / (rc + dt);
    // Fade in a replacement voice without increasing polyphony.
    voice.stealFadeSamples = voice.active ? voice.stealFadeTotal : 0;
    voice.active = true;
    voice.tomNote = -1;
    voice.fromLoop = fromLoop;
    voice.releaseSamples = 0;
    voice.ageSamples = 0;
    voice.endSamples = Math.ceil(profile.durationSec * this.sampleRate);
    voice.material = material;
    voice.frequency = freq;
    voice.bridge = bridge;
    voice.pitchScale = bridge?.vibratoRatio ?? 1;
    voice.targetPitchScale = voice.pitchScale;
    voice.velocity = velocity;
    voice.strikeLevel = velocity * (isPercussive ? 1 : 0.72);
    voice.noiseSeed = (this.sampleCounter + (chosenIdx + 1) * 1013904223) | 0;
    voice.noiseLow = 0;
    voice.lpAlpha = lpAlpha;
    voice.lpState = 0;
    const modeCeilingHz = material === "GLASS" ? 5600 : 6500;
    for (let m = 0; m < 3; m++) {
      voice.phases[m] = 0;
      voice.phaseSteps[m] = profile.ratios
        ? (bridge ? freq * profile.ratios[m] : Math.min(modeCeilingHz, freq * profile.ratios[m])) * 2 * Math.PI * dt
        : 0;
    }
  }

  private nextNoise(voice: ModalVoice): number {
    voice.noiseSeed = (Math.imul(1664525, voice.noiseSeed) + 1013904223) | 0;
    return voice.noiseSeed / 2147483648;
  }

  private renderInstrument(voice: ModalVoice, t: number, bendSmoothing: number, maxBridgePhaseStep: number): number {
    if (voice.material === "FABRIC") {
      // The kick falls into the bass register. Its overtones carry the impact on small speakers.
      const pitchSweep = 78 / 46 * (1 - Math.exp(-46 * t));
      const phase = 2 * Math.PI * (voice.frequency * 0.5 * t + pitchSweep);
      const body = 0.94 * Math.sin(phase) * Math.exp(-10 * t)
        + 0.44 * Math.sin(2 * phase) * Math.exp(-18 * t)
        + 0.15 * Math.sin(3 * phase) * Math.exp(-27 * t);
      return voice.velocity * Math.min(1, t * 315) * body;
    }

    if (voice.material === "PLASTIC") {
      // A quick electronic pitch drop, odd harmonics, and a high-passed noise burst.
      const floorHz = Math.min(1000, voice.frequency * 0.8);
      const sweepHz = Math.min(1300 - floorHz, voice.frequency * 0.85);
      const phase = 2 * Math.PI * (floorHz * t + sweepHz / 67 * (1 - Math.exp(-67 * t)));
      const pulse = Math.sin(phase) + 0.28 * Math.sin(3 * phase) + 0.12 * Math.sin(5 * phase);
      const noise = this.nextNoise(voice);
      voice.noiseLow += 0.20 * (noise - voice.noiseLow);
      return Math.min(1, t * 1300) * (
        0.80 * voice.velocity * pulse * Math.exp(-19 * t)
        + 0.54 * voice.strikeLevel * (noise - voice.noiseLow) * Math.exp(-49 * t)
      );
    }

    const fundamental = voice.phases[0];
    const upper = voice.phases[1];
    const high = voice.phases[2];
    if (voice.bridge) {
      voice.pitchScale += (voice.targetPitchScale - voice.pitchScale) * bendSmoothing;
      voice.phases[0] += Math.min(maxBridgePhaseStep, voice.phaseSteps[0] * voice.pitchScale);
      voice.phases[1] += Math.min(maxBridgePhaseStep, voice.phaseSteps[1] * voice.pitchScale);
      voice.phases[2] += Math.min(maxBridgePhaseStep, voice.phaseSteps[2] * voice.pitchScale);
    } else {
      voice.phases[0] += voice.phaseSteps[0];
      voice.phases[1] += voice.phaseSteps[1];
      voice.phases[2] += voice.phaseSteps[2];
    }

    if (voice.material === "WOOD") {
      const tap = t < 0.025 ? 0.10 * voice.strikeLevel * this.nextNoise(voice) * Math.exp(-165 * t) : 0;
      const bars = 0.74 * Math.sin(fundamental) * Math.exp(-5.6 * t)
        + 0.16 * Math.sin(upper) * Math.exp(-17 * t)
        + 0.04 * Math.sin(high) * Math.exp(-37 * t);
      return Math.min(1, t * 900) * (voice.velocity * bars + tap);
    }

    if (voice.material === "GLASS") {
      // A modulator opens bright sidebands at the strike, then recedes into two ringing carriers.
      const modulation = Math.sin(high) * (0.82 * Math.exp(-7.8 * t) + 0.19 * Math.exp(-2.2 * t));
      const chime = 0.73 * Math.sin(fundamental + 0.55 * modulation) * Math.exp(-3.6 * t)
        + 0.24 * Math.sin(upper + modulation) * Math.exp(-4.4 * t)
        + 0.10 * Math.sin(high) * Math.exp(-17 * t);
      return voice.velocity * Math.min(1, t * 120) * chime;
    }

    // Tuned handpan body with octave and twelfth modes, a slow beat, and a short strike.
    const beat = 0.78 + 0.22 * Math.cos(2 * Math.PI * 3.1 * t);
    const tap = t < 0.035 ? 0.14 * voice.strikeLevel * this.nextNoise(voice) * Math.exp(-150 * t) : 0;
    const pan = 0.64 * Math.sin(fundamental) * Math.exp(-1.85 * t) * beat
      + 0.26 * Math.sin(upper) * Math.exp(-3.8 * t)
      + 0.16 * Math.sin(high) * Math.exp(-2.9 * t);
    return Math.min(1, t * 370) * (voice.velocity * pan + tap);
  }
  // =========================================================================
  // REAL-TIME PCM AUDIO FRAME GENERATION
  // =========================================================================
  private onUpdate(): void {
    if (!this.audioControl) return;
    const preferredSize = this.audioControl.getPreferredFrameSize();
    if (preferredSize <= 0) return;
    const numSamples = Math.min(preferredSize, this.frameBuffer.length);
    const twoPiOverSr = (2.0 * Math.PI) / this.sampleRate;
    const samplesPerSixteenth = this.samplesPerStep();
    const loopRunning = this.loopState !== "idle" && this.loopState !== "paused";
    const powerSmoothing = 1 - Math.exp(-1 / (0.1 * this.sampleRate));
    const gainAttack = 1 - Math.exp(-1 / (0.006 * this.sampleRate));
    const gainRelease = 1 - Math.exp(-1 / (0.25 * this.sampleRate));
    const bendSmoothing = 1 - Math.exp(-1 / (0.018 * this.sampleRate));
    const maxBridgePhaseStep = 5600 * twoPiOverSr;
    const tomBank = this.tomBank;
    const tomStep = TOM_SAMPLE_RATE / this.sampleRate;
    const tomFadeSamples = Math.ceil(0.003 * this.sampleRate);
    for (const voice of this.voices) {
      const bridge = voice.bridge;
      if (!voice.active || !bridge) continue;
      if (bridge.detached && voice.releaseSamples === 0) voice.releaseSamples = voice.stealFadeTotal;
      const base = this.quantizeToScale(bridgeNoteHz(bridge.quantizedFreq, bridge.fretU));
      voice.targetPitchScale = base * bridge.vibratoRatio / voice.frequency;
    }
    for (let s = 0; s < numSamples; s++) {
      // 1. Advance the transport on the PCM clock, including empty steps.
      if (loopRunning) {
        this.processSequencerSample(samplesPerSixteenth);
      }
      // 2. Sum the active instruments.
      let mix = 0.0;
      for (let v = 0; v < MAX_AUDIO_VOICES; v++) {
        const voice = this.voices[v];
        if (!voice.active) continue;
        if (voice.tomNote >= 0 && tomBank) {
          const sample = tomBank.sample(voice.tomNote, voice.ageSamples * tomStep, voice.tomStrong);
          const fade = voice.stealFadeSamples > 0 ? 1 - voice.stealFadeSamples-- / tomFadeSamples : 1;
          mix += sample * fade;
          if (++voice.ageSamples >= voice.endSamples) voice.active = false;
          continue;
        }
        const tSec = voice.ageSamples / this.sampleRate;
        const rawSample = this.renderInstrument(voice, tSec, bendSmoothing, maxBridgePhaseStep);
        // Anti-Fatigue One-Pole Warm Low-Pass Filter
        voice.lpState += voice.lpAlpha * (rawSample - voice.lpState);
        let filtered = voice.lpState;
        // Voice-Stealing Anti-Click Envelope
        if (voice.stealFadeSamples > 0) {
          const fadeGain = 1.0 - voice.stealFadeSamples / voice.stealFadeTotal;
          filtered *= fadeGain;
          voice.stealFadeSamples--;
        }
        if (voice.releaseSamples > 0) {
          filtered *= voice.releaseSamples / voice.stealFadeTotal;
          if (--voice.releaseSamples === 0) voice.active = false;
        }
        mix += filtered;
        voice.ageSamples++;
        if (voice.ageSamples >= voice.endSamples) {
          voice.active = false;
        }
        if (!voice.active) voice.bridge = null;
      }
      // 3. Subtle Ambient Binaural Bed (4 Hz Theta offset around rootFrequency)
      if (this.enableAmbientBed) {
        const bedGain = 0.045 + 0.035 * this.bedEnergyEnvelope; // ~ -24 dBFS
        const bedL = Math.sin(this.bedPhaseL);
        const bedR = Math.sin(this.bedPhaseR);
        mix += 0.5 * (bedL + bedR) * bedGain;
        this.bedPhaseL += this.rootFrequency * twoPiOverSr;
        this.bedPhaseR += (this.rootFrequency + 4.0) * twoPiOverSr;
        this.bedEnergyEnvelope *= 0.99992;
      }
      // 4. Keep the existing soft limiter, then reduce sustained output level as needed.
      const limited = Math.tanh(mix * 0.65);
      this.masterPower += (limited * limited - this.masterPower) * powerSmoothing;
      const targetGain = this.masterPower > MASTER_TARGET_POWER
        ? Math.sqrt(MASTER_TARGET_POWER / this.masterPower)
        : 1;
      const gainSmoothing = targetGain < this.masterGain ? gainAttack : gainRelease;
      this.masterGain += (targetGain - this.masterGain) * gainSmoothing;
      this.frameBuffer[s] = limited * this.masterGain;
      this.sampleCounter++;
    }
    this.audioControl.enqueueAudioFrame(this.frameBuffer, new vec3(numSamples, 1, 1));
  }
  // =========================================================================
  // 16-STEP PCM TRANSPORT
  // =========================================================================
  private samplesPerStep(): number {
    return Math.max(1, Math.round(15 * this.sampleRate / this.bpm));
  }
  private processSequencerSample(samplesPerSixteenth: number): void {
    if (this.loopStepSample === 0 && this.loopState !== "recording") {
      for (const note of this.loopSteps[this.loopStep]) {
        if (note.firstBar > this.loopBar) continue;
        const currentPitch = this.onLoopNote?.(note);
        const frequency = this.tuneNote(currentPitch ?? note.rawFreq, note.material);
        this.playNote(frequency, note.velocity, note.material, note.isPercussive, true);
      }
    }
    if (++this.loopStepSample >= samplesPerSixteenth) {
      this.loopStepSample = 0;
      this.loopStep = (this.loopStep + 1) % LOOP_STEPS;
      if (this.loopStep === 0) this.loopBar++;
    }
  }
}
