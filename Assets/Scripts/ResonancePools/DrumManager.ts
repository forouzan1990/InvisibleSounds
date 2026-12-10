import type { DrawnCircle, SurfacePoint } from "./CircleRecognition";
import type { SurfacePlane } from "./SurfacePlane";

export const MAX_DRUMS = 3;
export const DRUM_NOTES = ["A", "B", "C#", "E", "F#"] as const;
export type Drum = DrawnCircle & { id: string; slot: number; plane: SurfacePlane | null };
export type DrumHit = { drum: Drum; note: typeof DRUM_NOTES[number]; zone: number; local: SurfacePoint };

export class DrumManager {
  private readonly drums: Drum[] = [];
  private serial = 0;

  public get all(): readonly Drum[] {
    return this.drums;
  }
  public add(circle: DrawnCircle, plane: SurfacePlane | null = null): Drum | "capacity" | "overlap" {
    if (this.drums.length >= MAX_DRUMS) return "capacity";
    const worldCenter = plane?.world(circle.center);
    for (const drum of this.drums) {
      let center = circle.center;
      if (drum.plane && plane && worldCenter) {
        if (Math.abs(drum.plane.normal.dot(plane.normal)) < 0.985) continue;
        center = drum.plane.local(worldCenter);
        if (Math.abs(center.y) > 1.4) continue;
      }
      const distance = Math.hypot(center.x - drum.center.x, center.z - drum.center.z);
      if (distance < circle.radius + drum.radius) return "overlap";
    }
    const drum = { ...circle, id: `drum-${++this.serial}`, slot: this.drums.length, plane };
    this.drums.push(drum);
    return drum;
  }
  public hit(point: SurfacePoint): DrumHit | null {
    for (const drum of this.drums) {
      const hit = this.hitDrum(drum, point);
      if (hit) return hit;
    }
    return null;
  }
  public hitDrum(drum: Drum, point: SurfacePoint): DrumHit | null {
    const x = point.x - drum.center.x;
    const z = point.z - drum.center.z;
    const relativeRadius = Math.hypot(x, z) / drum.radius;
    if (relativeRadius > 1) return null;
    const zone = Math.min(DRUM_NOTES.length - 1, Math.floor(relativeRadius * DRUM_NOTES.length));
    return { drum, note: DRUM_NOTES[zone], zone, local: { x, y: 0, z } };
  }
  public clear(): void {
    this.drums.length = 0;
  }
}
