/**
 * ModalSynthEngine.ts
 * Real-time PCM Modal Synthesizer, Phantom Bass Generator, Anti-Fatigue Filter,
 * and Organic Loop Sequencer for Lens Studio v5.25.1 (SPECS).
 */
export type MaterialPreset = "WOOD" | "GLASS" | "METAL" | "FABRIC";
export type ScaleMood = "PENTATONIC" | "LYDIAN" | "DORIAN";
interface ModalPartial {
  ratio: number;
  amplitude: number;
  decayRate: number;
}
interface ModalVoice {
  active: boolean;
  ageSamples: number;
  stealFadeSamples: number;
  stealFadeTotal: number;
  // 3 modal partials + 1 phantom bass exciter
  phases: [number, number, number];
  freqs: [number, number, number];
  amps: [number, number, number];
  decays: [number, number, number];
  // Phantom bass state (for percussive/wood pokes)
  isPercussive: boolean;
  bassPhase: number;
  bassEnv: number;
  // Per-voice anti-fatigue low-pass filter state
  lpState: number;
  lpAlpha: number;
}
interface LoopStepEvent {
  id: string;
  stepIndex: number; // 0..15
  freq: number;
  velocity: number;
  material: MaterialPreset;
  isPercussive: boolean;
  probability: number; // 0..1
}
const MATERIAL_MODES: Record<MaterialPreset, ModalPartial[]> = {
  WOOD: [
    { ratio: 1.0, amplitude: 0.65, decayRate: 11.0 },
    { ratio: 2.76, amplitude: 0.25, decayRate: 22.0 },
    { ratio: 5.4, amplitude: 0.1, decayRate: 38.0 }
  ],
  GLASS: [
    { ratio: 1.0, amplitude: 0.55, decayRate: 2.6 },
    { ratio: 2.32, amplitude: 0.32, decayRate: 4.1 },
    { ratio: 4.18, amplitude: 0.18, decayRate: 6.8 }
  ],
  METAL: [
    { ratio: 1.0, amplitude: 0.5, decayRate: 2.1 },
    { ratio: 2.0, amplitude: 0.35, decayRate: 3.0 },
    { ratio: 3.41, amplitude: 0.22, decayRate: 4.8 }
  ],
  FABRIC: [
    { ratio: 1.0, amplitude: 0.8, decayRate: 18.0 },
    { ratio: 1.5, amplitude: 0.15, decayRate: 32.0 },
    { ratio: 2.1, amplitude: 0.05, decayRate: 45.0 }
  ]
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
  private readonly MAX_VOICES = 6;
  // Sequencer & Humanization State
  private isLoopRecording: boolean = false;
  private isLoopPlaying: boolean = true;
  private currentMood: ScaleMood = "PENTATONIC";
  private loopEvents: LoopStepEvent[] = [];
  private sampleCounter: number = 0;
  private lastTriggeredStep: number = -1;
  private pendingJitterSamples: number = 0;
  // Ambient Binaural Bed State
  private bedPhaseL: number = 0;
  private bedPhaseR: number = 0;
  private bedEnergyEnvelope: number = 0;
  onAwake(): void {
    this.initVoicePool();
    this.initAudioOutput();
    this.createEvent("UpdateEvent").bind(() => this.onUpdate());
  }
  private initVoicePool(): void {
    const stealSamples = Math.floor(this.sampleRate * 0.04); // 40ms anti-click fade
    for (let i = 0; i < this.MAX_VOICES; i++) {
      this.voices.push({
        active: false,
        ageSamples: 0,
        stealFadeSamples: 0,
        stealFadeTotal: stealSamples,
        phases: [0, 0, 0],
        freqs: [220, 440, 660],
        amps: [0, 0, 0],
        decays: [5, 10, 15],
        isPercussive: false,
        bassPhase: 0,
        bassEnv: 0,
        lpState: 0,
        lpAlpha: 0.4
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
    recordToLoop: boolean = true
  ): number {
    const v = Math.max(0.05, Math.min(1.0, velocity));
    const quantizedFreq = this.quantizeToScale(rawFreq);
    this.allocateAndStartVoice(quantizedFreq, v, material, isPercussive);
    // Swell ambient bed slightly when user interacts
    this.bedEnergyEnvelope = Math.min(1.0, this.bedEnergyEnvelope + v * 0.35);
    if (recordToLoop && this.isLoopRecording) {
      const currentStep = this.getCurrentStepIndex();
      this.loopEvents.push({
        id: `${currentStep}_${Math.floor(Math.random() * 10000)}`,
        stepIndex: currentStep,
        freq: quantizedFreq,
        velocity: v,
        material: material,
        isPercussive: isPercussive,
        probability: 0.85 // 15% organic drop/variation on repeats
      });
    }
    return quantizedFreq;
  }
  public toggleLoopRecording(): boolean {
    this.isLoopRecording = !this.isLoopRecording;
    return this.isLoopRecording;
  }
  public cycleScaleMood(): ScaleMood {
    const order: ScaleMood[] = ["PENTATONIC", "LYDIAN", "DORIAN"];
    const nextIdx = (order.indexOf(this.currentMood) + 1) % order.length;
    this.currentMood = order[nextIdx];
    return this.currentMood;
  }
  public clearAllLoops(): void {
    this.loopEvents = [];
    this.isLoopRecording = false;
  }
  public getActiveVoiceCount(): number {
    let count = 0;
    for (let i = 0; i < this.MAX_VOICES; i++) {
      if (this.voices[i].active) count++;
    }
    return count;
  }
  // =========================================================================
  // HARMONIC GRAVITY QUANTIZER
  // =========================================================================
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
  private allocateAndStartVoice(
    freq: number,
    velocity: number,
    material: MaterialPreset,
    isPercussive: boolean
  ): void {
    // 1. Find an inactive voice or steal the oldest active voice
    let chosenIdx = -1;
    let oldestAge = -1;
    for (let i = 0; i < this.MAX_VOICES; i++) {
      if (!this.voices[i].active) {
        chosenIdx = i;
        break;
      }
      if (this.voices[i].ageSamples > oldestAge) {
        oldestAge = this.voices[i].ageSamples;
        chosenIdx = i;
      }
    }
    const voice = this.voices[chosenIdx];
    const partials = MATERIAL_MODES[material];
    // Anti-fatigue velocity-mapped low-pass cutoff: 900 Hz (soft) -> 6500 Hz (hard)
    const cutoffHz = 900.0 + 5600.0 * (velocity * velocity);
    const dt = 1.0 / this.sampleRate;
    const rc = 1.0 / (2.0 * Math.PI * cutoffHz);
    const lpAlpha = dt / (rc + dt);
    // If stealing an active voice, trigger short anti-click crossfade
    voice.stealFadeSamples = voice.active ? voice.stealFadeTotal : 0;
    voice.active = true;
    voice.ageSamples = 0;
    voice.lpAlpha = lpAlpha;
    voice.lpState = 0;
    for (let m = 0; m < 3; m++) {
      const p = partials[m];
      // Prevent aliasing/harshness above 6.5 kHz on SPECS drivers
      const modeFreq = Math.min(6500.0, freq * p.ratio);
      voice.phases[m] = 0;
      voice.freqs[m] = modeFreq;
      voice.amps[m] = p.amplitude * velocity * (m === 0 ? 1.0 : 0.4 + 0.6 * velocity);
      voice.decays[m] = p.decayRate;
    }
    // Phantom Bass Exciter for table/wood pokes (perceived 55 Hz fundamental)
    voice.isPercussive = isPercussive;
    voice.bassPhase = 0;
    voice.bassEnv = isPercussive ? velocity * 0.85 : 0.0;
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
    const samplesPerSixteenth = Math.floor((60.0 / this.bpm / 4.0) * this.sampleRate);
    for (let s = 0; s < numSamples; s++) {
      // 1. Advance Organic Loop Sequencer Clock
      if (this.isLoopPlaying && this.loopEvents.length > 0) {
        this.processSequencerSample(samplesPerSixteenth);
      }
      // 2. Sum Active Modal + Phantom Bass Voices
      let mix = 0.0;
      for (let v = 0; v < this.MAX_VOICES; v++) {
        const voice = this.voices[v];
        if (!voice.active) continue;
        const tSec = voice.ageSamples / this.sampleRate;
        let rawSample = 0.0;
        // 3 Modal Partials
        for (let m = 0; m < 3; m++) {
          const env = Math.exp(-voice.decays[m] * tSec);
          rawSample += Math.sin(voice.phases[m]) * voice.amps[m] * env;
          voice.phases[m] += voice.freqs[m] * twoPiOverSr;
        }
        // Phantom Sub-Bass (110 Hz punch + 165 Hz 3rd + 220 Hz 4th harmonics -> 55 Hz illusion)
        if (voice.isPercussive && voice.bassEnv > 0.001) {
          const pitchSweep = 110.0 + 45.0 * Math.exp(-35.0 * tSec);
          const p1 = Math.sin(voice.bassPhase); // 110 Hz (2nd harmonic of 55 Hz)
          const p2 = 0.55 * Math.sin(voice.bassPhase * 1.5); // 165 Hz (3rd harmonic)
          const p3 = 0.3 * Math.sin(voice.bassPhase * 2.0); // 220 Hz (4th harmonic)
          rawSample += (p1 + p2 + p3) * voice.bassEnv;
          voice.bassPhase += pitchSweep * twoPiOverSr;
          voice.bassEnv *= 0.9982;
        }
        // Anti-Fatigue One-Pole Warm Low-Pass Filter
        voice.lpState += voice.lpAlpha * (rawSample - voice.lpState);
        let filtered = voice.lpState;
        // Voice-Stealing Anti-Click Envelope
        if (voice.stealFadeSamples > 0) {
          const fadeGain = 1.0 - voice.stealFadeSamples / voice.stealFadeTotal;
          filtered *= fadeGain;
          voice.stealFadeSamples--;
        }
        mix += filtered;
        voice.ageSamples++;
        // Deactivate voice once primary fundamental decays below -66 dB
        if (voice.decays[0] * tSec > 7.6 && voice.bassEnv < 0.002) {
          voice.active = false;
        }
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
      // 4. Master Soft Limiter (tanh prevents digital clipping & ear fatigue)
      this.frameBuffer[s] = Math.tanh(mix * 0.65);
      this.sampleCounter++;
    }
    this.audioControl.enqueueAudioFrame(this.frameBuffer, new vec3(numSamples, 1, 1));
  }
  // =========================================================================
  // ORGANIC LOOP HUMANIZER (±6ms Swing, ±8% Velocity, 15% Ghost Variation)
  // =========================================================================
  private getCurrentStepIndex(): number {
    const samplesPerSixteenth = Math.floor((60.0 / this.bpm / 4.0) * this.sampleRate);
    return Math.floor(this.sampleCounter / samplesPerSixteenth) % 16;
  }
  private processSequencerSample(samplesPerSixteenth: number): void {
    const effectiveSample = Math.max(0, this.sampleCounter - this.pendingJitterSamples);
    const step = Math.floor(effectiveSample / samplesPerSixteenth) % 16;
    if (step !== this.lastTriggeredStep) {
      this.lastTriggeredStep = step;
      // Compute fresh human timing jitter for the next step (±6 ms)
      const maxJitter = Math.floor(this.sampleRate * 0.006);
      this.pendingJitterSamples = Math.floor((Math.random() * 2 - 1) * maxJitter);
      for (let i = 0; i < this.loopEvents.length; i++) {
        const ev = this.loopEvents[i];
        if (ev.stepIndex !== step) continue;
        // 15% organic drop/ghost variation so loops never feel robotic
        if (Math.random() > ev.probability) continue;
        // ±8% human velocity variance
        const velJitter = 1.0 + (Math.random() * 0.16 - 0.08);
        // Occasional consonant fifth/octave ornament on ghost hits (12% chance)
        const ornamentMult = Math.random() < 0.12 ? 1.5 : 1.0;
        this.triggerNote(
          ev.freq * ornamentMult,
          ev.velocity * velJitter,
          ev.material,
          ev.isPercussive,
          false // do not re-record playback into loop
        );
      }
    }
  }
}
