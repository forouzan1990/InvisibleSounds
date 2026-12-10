import { MASTER_TARGET_POWER, MAX_AUDIO_VOICES } from "../AudioLimits";
import { TOM_NOTE_COUNT } from "./DrumHarmony";

const SAMPLE_RATE = 24000;
const POWER_WEIGHT = 1 - Math.exp(-1 / (0.1 * SAMPLE_RATE));
const GAIN_ATTACK = 1 - Math.exp(-1 / (0.006 * SAMPLE_RATE));
const GAIN_RELEASE = 1 - Math.exp(-1 / (0.25 * SAMPLE_RATE));
const STEAL_DECAY = Math.exp(-1 / (0.0015 * SAMPLE_RATE));

type Voice = {
  position: number;
  end: number;
  gain: number;
  attack: number;
  last: number;
  residual: number;
  age: number;
  sequence: number;
};

/** Six recorded-sample voices feed one mono output. The original instrument is inactive in this mode. */
export class DrumAudio {
  private readonly voices: Voice[] = Array.from({ length: MAX_AUDIO_VOICES }, () => ({
    position: 0, end: 0, gain: 0, attack: 0, last: 0, residual: 0, age: 0, sequence: 0
  }));
  private readonly shape = new vec3(0, 1, 1);
  private readonly provider: AudioOutputProvider;
  private readonly frame: Float32Array;
  private readonly bank: Float32Array;
  private readonly noteEnds = new Int32Array(TOM_NOTE_COUNT);
  private sequence = 0;
  private power = 0;
  private masterGain = 1;
  private running = false;

  constructor(sample: AudioTrackAsset, output: AudioTrackAsset, private readonly player: AudioComponent) {
    const source = sample.control as FileAudioTrackProvider;
    if (Math.abs(source.duration - TOM_NOTE_COUNT) > 0.02) {
      throw new Error(`Expected a ${TOM_NOTE_COUNT}-second tom sample bank.`);
    }
    this.bank = this.decode(source);
    for (let i = 0; i < TOM_NOTE_COUNT; i++) {
      const start = i * SAMPLE_RATE;
      let end = start + SAMPLE_RATE - 1;
      while (end > start && Math.abs(this.bank[end]) < 0.00015) end--;
      if (end === start) throw new Error(`The recorded tom is silent at sample index ${i}.`);
      this.noteEnds[i] = Math.min(end + 1 + Math.round(0.008 * SAMPLE_RATE), start + SAMPLE_RATE - 1);
    }
    this.provider = output.control as AudioOutputProvider;
    this.provider.sampleRate = SAMPLE_RATE;
    this.frame = new Float32Array(this.provider.maxFrameSize);
    this.player.playbackMode = Audio.PlaybackMode.LowLatency;
    this.player.audioTrack = output;
    print(`[Resonance Pools] audio ready: ${TOM_NOTE_COUNT} recorded notes, ${SAMPLE_RATE} Hz PCM`);
  }

  private decode(source: FileAudioTrackProvider): Float32Array {
    // getAudioBuffer returns the file PCM. Bank segments each contain one second at 24 kHz.
    const bank = new Float32Array(TOM_NOTE_COUNT * SAMPLE_RATE);
    const chunk = new Float32Array(Math.min(source.maxFrameSize || 2048, 2048));
    source.position = 0;
    for (let offset = 0; offset < bank.length;) {
      const requested = Math.min(chunk.length, bank.length - offset);
      const shape = source.getAudioBuffer(chunk, requested);
      const read = Math.min(requested, shape.x);
      if (read < 1) throw new Error(`Tom sample decode stopped at ${offset} of ${bank.length} samples.`);
      bank.set(chunk.subarray(0, read), offset);
      offset += read;
    }
    return bank;
  }

  public strike(index: number, strong: boolean): void {
    if (!this.running) {
      this.player.play(-1);
      this.running = true;
    }
    let voice = this.voices[0];
    for (const candidate of this.voices) {
      if (candidate.position >= candidate.end) {
        voice = candidate;
        break;
      }
      if (candidate.sequence < voice.sequence) voice = candidate;
    }
    voice.residual = voice.last;
    voice.position = index * SAMPLE_RATE;
    voice.end = this.noteEnds[index];
    voice.gain = strong ? 0.69 : 0.48;
    voice.attack = (strong ? 0.0006 : 0.008) * SAMPLE_RATE;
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
    for (let i = 0; i < count && voice.position < voice.end; i++) {
      const sample = this.bank[voice.position];
      const attack = Math.min(1, voice.age / voice.attack);
      voice.last = attack * sample * voice.gain + voice.residual;
      this.frame[i] += voice.last;
      voice.residual *= STEAL_DECAY;
      voice.position++;
      voice.age++;
      if (voice.position >= voice.end) voice.last = 0;
    }
  }

  public clear(): void {
    if (this.running) this.player.stop(false);
    this.running = false;
    for (const voice of this.voices) {
      voice.position = voice.end;
      voice.last = 0;
    }
    this.power = 0;
    this.masterGain = 1;
  }
}
