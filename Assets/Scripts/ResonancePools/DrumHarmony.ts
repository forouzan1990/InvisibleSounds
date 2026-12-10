import { DRUM_NOTES, MAX_DRUMS } from "./DrumManager";
import type { DrumHit } from "./DrumManager";

const SEMITONES_FROM_A = [0, 2, 4, 7, 9];
const CHORD_WINDOW_SECONDS = 0.6;
const TRIADS = [
  { name: "A major", zones: [0, 2, 3] },
  { name: "F# minor", zones: [4, 0, 2] }
];
export const TOM_NOTE_COUNT = MAX_DRUMS * DRUM_NOTES.length;

export function tomNote(hit: DrumHit): { index: number; name: string; hz: number } {
  const octave = 2 + hit.drum.slot + (hit.zone >= 2 ? 1 : 0);
  const midi = 45 + hit.drum.slot * 12 + SEMITONES_FROM_A[hit.zone];
  return {
    index: hit.drum.slot * DRUM_NOTES.length + hit.zone,
    name: `${hit.note}${octave}`,
    hz: 440 * 2 ** ((midi - 69) / 12)
  };
}

export class DrumHarmony {
  private readonly recent: (DrumHit | null)[] = new Array(DRUM_NOTES.length).fill(null);
  private readonly times = new Float64Array(DRUM_NOTES.length).fill(-Infinity);
  private readonly held = new Array<boolean>(TRIADS.length).fill(false);

  public strike(hit: DrumHit, time: number, onChord: (name: string, a: DrumHit, b: DrumHit, c: DrumHit) => void): void {
    const cutoff = time - CHORD_WINDOW_SECONDS;
    for (let i = 0; i < TRIADS.length; i++) {
      const [a, b, c] = TRIADS[i].zones;
      if (this.times[a] < cutoff || this.times[b] < cutoff || this.times[c] < cutoff) this.held[i] = false;
    }
    this.recent[hit.zone] = hit;
    this.times[hit.zone] = time;
    for (let i = 0; i < TRIADS.length; i++) {
      const { name, zones: [a, b, c] } = TRIADS[i];
      if (this.held[i] || this.times[a] < cutoff || this.times[b] < cutoff || this.times[c] < cutoff) continue;
      this.held[i] = true;
      onChord(name, this.recent[a]!, this.recent[b]!, this.recent[c]!);
    }
  }

  public clear(): void {
    this.recent.fill(null);
    this.times.fill(-Infinity);
    this.held.fill(false);
  }
}
