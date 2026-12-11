import { TOM_NOTE_COUNT } from "./DrumHarmony";

export const TOM_SAMPLE_RATE = 24000;

export class TomSampleBank {
  private readonly bank: Float32Array;
  private readonly ends = new Int32Array(TOM_NOTE_COUNT);

  constructor(sample: AudioTrackAsset) {
    const source = sample.control as FileAudioTrackProvider;
    if (Math.abs(source.duration - TOM_NOTE_COUNT) > 0.02) {
      throw new Error(`Expected a ${TOM_NOTE_COUNT}-second tom sample bank.`);
    }
    this.bank = this.decode(source);
    for (let i = 0; i < TOM_NOTE_COUNT; i++) {
      const start = i * TOM_SAMPLE_RATE;
      let end = TOM_SAMPLE_RATE - 1;
      while (end > 0 && Math.abs(this.bank[start + end]) < 0.00015) end--;
      if (end === 0) throw new Error(`The recorded tom is silent at sample index ${i}.`);
      this.ends[i] = Math.min(end + 1 + Math.round(0.008 * TOM_SAMPLE_RATE), TOM_SAMPLE_RATE - 1);
    }
    print(`[Resonance Pools] audio ready: ${TOM_NOTE_COUNT} recorded notes, ${TOM_SAMPLE_RATE} Hz PCM`);
  }

  private decode(source: FileAudioTrackProvider): Float32Array {
    // getAudioBuffer returns the file PCM. Bank segments each contain one second at 24 kHz.
    const bank = new Float32Array(TOM_NOTE_COUNT * TOM_SAMPLE_RATE);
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

  public end(note: number): number {
    return this.ends[note];
  }

  public sample(note: number, frame: number, strong: boolean): number {
    const index = Math.floor(frame);
    const fraction = frame - index;
    const offset = note * TOM_SAMPLE_RATE + index;
    const first = this.bank[offset];
    const sample = fraction ? first + (this.bank[offset + 1] - first) * fraction : first;
    const attack = Math.min(1, frame / ((strong ? 0.0006 : 0.008) * TOM_SAMPLE_RATE));
    return attack * sample * (strong ? 0.69 : 0.48);
  }
}
