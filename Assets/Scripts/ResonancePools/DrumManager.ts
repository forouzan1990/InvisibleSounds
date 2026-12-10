import type { DrawnCircle, SurfacePoint } from "./CircleRecognition";

export const MAX_DRUMS = 3;
export const DRUM_NOTES = ["A", "B", "C#", "E", "F#"] as const;
export type Drum = DrawnCircle & { id: string };
export type DrumHit = { drum: Drum; note: typeof DRUM_NOTES[number]; local: SurfacePoint };

export class DrumManager {
  private readonly drums: Drum[] = [];
  private serial = 0;

  public get count(): number {
    return this.drums.length;
  }
  public add(circle: DrawnCircle): Drum | "capacity" | "overlap" {
    if (this.drums.length >= MAX_DRUMS) return "capacity";
    for (const drum of this.drums) {
      const distance = Math.hypot(circle.center.x - drum.center.x, circle.center.z - drum.center.z);
      if (distance < circle.radius + drum.radius) return "overlap";
    }
    const drum = { ...circle, id: `drum-${++this.serial}` };
    this.drums.push(drum);
    return drum;
  }
  public hit(point: SurfacePoint): DrumHit | null {
    for (const drum of this.drums) {
      const x = point.x - drum.center.x;
      const z = point.z - drum.center.z;
      const relativeRadius = Math.hypot(x, z) / drum.radius;
      if (relativeRadius > 1) continue;
      const zone = Math.min(DRUM_NOTES.length - 1, Math.floor(relativeRadius * DRUM_NOTES.length));
      return { drum, note: DRUM_NOTES[zone], local: { x, y: 0, z } };
    }
    return null;
  }
  public clear(): void {
    this.drums.length = 0;
  }
}
