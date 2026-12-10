import { MASTER_TARGET_POWER, MAX_AUDIO_VOICES } from "../AudioLimits";
import { TOM_SAMPLE_RATE as SAMPLE_RATE, TomSampleBank } from "./TomSampleBank";

const POWER_WEIGHT = 1 - Math.exp(-1 / (0.1 * SAMPLE_RATE));
const GAIN_ATTACK = 1 - Math.exp(-1 / (0.006 * SAMPLE_RATE));
const GAIN_RELEASE = 1 - Math.exp(-1 / (0.25 * SAMPLE_RATE));
const STEAL_DECAY = Math.exp(-1 / (0.0015 * SAMPLE_RATE));

type Voice = {
  note: number;
  end: number;
  strong: boolean;
  last: number;
  residual: number;
  age: number;
  sequence: number;
};

/** Six recorded-sample voices feed one mono output. The original instrument is inactive in this mode. */
export class DrumAudio {
  private readonly voices: Voice[] = Array.from({ length: MAX_AUDIO_VOICES }, () => ({
    note: 0, end: 0, strong: false, last: 0, residual: 0, age: 0, sequence: 0
  }));
  private readonly shape = new vec3(0, 1, 1);
  private readonly provider: AudioOutputProvider;
  private readonly frame: Float32Array;
  private readonly bank: TomSampleBank;
  private sequence = 0;
  private power = 0;
  private masterGain = 1;
  private running = false;

  constructor(sample: AudioTrackAsset, output: AudioTrackAsset, private readonly player: AudioComponent) {
    this.bank = new TomSampleBank(sample);
    this.provider = output.control as AudioOutputProvider;
    this.provider.sampleRate = SAMPLE_RATE;
    this.frame = new Float32Array(this.provider.maxFrameSize);
    this.player.playbackMode = Audio.PlaybackMode.LowLatency;
    this.player.audioTrack = output;
  }

  public strike(index: number, strong: boolean): void {
    if (!this.running) {
      this.player.play(-1);
      this.running = true;
    }
    let voice = this.voices[0];
    for (const candidate of this.voices) {
      if (candidate.age >= candidate.end) {
        voice = candidate;
        break;
      }
      if (candidate.sequence < voice.sequence) voice = candidate;
    }
    voice.residual = voice.last;
    voice.note = index;
    voice.end = this.bank.end(index);
    voice.strong = strong;
    voice.age = 0;
    voice.sequence = ++this.sequence;
  }

  public update(): void {
    if (!this.running) return;
    const count = Math.min(this.provider.getPreferredFrameSize(), this.frame.length);
    if (count <= 0) return;
    this.frame.fill(0, 0, count);
    for (const voice of this.voices) this.mixVoice(voice, count);
    for (let i = 0; i < count; i++) {
      const peakLimited = Math.tanh(this.frame[i] * 0.65);
      this.power += (peakLimited * peakLimited - this.power) * POWER_WEIGHT;
      const target = this.power > MASTER_TARGET_POWER ? Math.sqrt(MASTER_TARGET_POWER / this.power) : 1;
      this.masterGain += (target - this.masterGain) * (target < this.masterGain ? GAIN_ATTACK : GAIN_RELEASE);
      this.frame[i] = peakLimited * this.masterGain;
    }
    this.shape.x = count;
    this.provider.enqueueAudioFrame(this.frame, this.shape);
  }

  private mixVoice(voice: Voice, count: number): void {
    for (let i = 0; i < count && voice.age < voice.end; i++) {
      voice.last = this.bank.sample(voice.note, voice.age, voice.strong) + voice.residual;
      this.frame[i] += voice.last;
      voice.residual *= STEAL_DECAY;
      voice.age++;
      if (voice.age >= voice.end) voice.last = 0;
    }
  }

  public clear(): void {
    if (this.running) this.player.stop(false);
    this.running = false;
    for (const voice of this.voices) {
      voice.age = voice.end;
      voice.last = 0;
    }
    this.power = 0;
    this.masterGain = 1;
  }
}
