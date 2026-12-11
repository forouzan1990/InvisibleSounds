const MAX_RAY_CM = 250;
const HIT_LIFETIME_SEC = 0.25;
const MIN_QUERY_INTERVAL_SEC = 0.10;

type AimRay = { origin: vec3; direction: vec3 };
export type WorldSurface = { position: vec3; normal: vec3 };
type SurfaceHit = WorldSurface & { ray: AimRay; queriedAt: number };

function isFinitePoint(point: vec3): boolean {
  return Number.isFinite(point.x) && Number.isFinite(point.y) && Number.isFinite(point.z);
}

/** Fresh filtered depth hits for anchor placement and drum drawing. */
export class WorldSurfaceQuery {
  private session: HitTestSession | null = null;
  private running = false;
  private ray: AimRay | null = null;
  private hit: SurfaceHit | null = null;
  private serial = 0;
  private nextQueryAt = 0;
  private waitingUntil = 0;

  constructor(private readonly onChanged?: () => void) {}

  public setActive(active: boolean): void {
    if (active === this.running) return;
    try {
      if (active) {
        if (!this.session) {
          const module = require("LensStudio:WorldQueryModule") as WorldQueryModule;
          const options = HitTestSessionOptions.create();
          options.filter = true;
          this.session = module.createHitTestSessionWithOptions(options);
        }
        this.session.start();
        this.running = true;
      } else {
        this.running = false;
        this.clear();
        this.session?.stop();
      }
    } catch (error) {
      print(`[WorldSurfaceQuery] World Query unavailable: ${error}`);
    }
  }

  public clear(): void {
    if (this.ray || this.hit || this.waitingUntil > 0) this.serial++;
    this.ray = null;
    this.hit = null;
    this.nextQueryAt = 0;
    this.waitingUntil = 0;
  }

  public update(origin: vec3, direction: vec3, now: number): void {
    if (!isFinitePoint(origin) || !isFinitePoint(direction) || direction.lengthSquared < 0.001) {
      this.clear();
      return;
    }
    const ray = { origin, direction: direction.normalize() };
    this.ray = ray;
    const session = this.session;
    if (!this.running || !session || now < this.nextQueryAt || now < this.waitingUntil) return;
    const id = ++this.serial;
    this.nextQueryAt = now + MIN_QUERY_INTERVAL_SEC;
    this.waitingUntil = now + HIT_LIFETIME_SEC;
    try {
      session.hitTest(origin, origin.add(ray.direction.uniformScale(MAX_RAY_CM)), result => {
        if (!this.running || id !== this.serial) return;
        this.waitingUntil = 0;
        this.hit = null;
        if (result && isFinitePoint(result.position) && isFinitePoint(result.normal) && result.normal.lengthSquared > 0.001) {
          const offset = result.position.sub(origin);
          if (offset.dot(ray.direction) > 0 && offset.length <= MAX_RAY_CM + 1) {
            const normal = result.normal.normalize();
            this.hit = {
              position: result.position,
              normal: normal.dot(ray.direction) > 0 ? normal.uniformScale(-1) : normal,
              ray,
              queriedAt: now
            };
          }
        }
        this.onChanged?.();
      });
    } catch (error) {
      this.setActive(false);
      this.onChanged?.();
      print(`[WorldSurfaceQuery] Hit testing stopped: ${error}`);
    }
  }

  public fresh(now: number): WorldSurface | null {
    const hit = this.hit;
    const aim = this.ray;
    return hit && aim && now - hit.queriedAt <= HIT_LIFETIME_SEC &&
      hit.ray.origin.distance(aim.origin) < 5 && hit.ray.direction.dot(aim.direction) > 0.9976 ? hit : null;
  }
}
