import { AcousticEnsembleBootstrap, MAX_PLACED_ANCHORS, PLACEMENT_MATERIALS } from "./AcousticEnsembleBootstrap";
import type { MaterialPreset } from "./ModalSynthEngine";
import type { AnchorNode } from "./TensionBridgeController";

export type PlacementTool = "Place" | "Move" | "Remove";
const TOOLS: readonly PlacementTool[] = ["Place", "Move", "Remove"];
const MAX_RAY_CM = 250;
const PICK_RADIUS_CM = 3;
const HIT_LIFETIME_SEC = 0.25;
const MIN_QUERY_INTERVAL_SEC = 0.10;
const SURFACE_LIFT_CM = 0.6;
type AimRay = { origin: vec3; direction: vec3 };
type SurfaceHit = { position: vec3; ray: AimRay; queriedAt: number };

export class SurfaceAnchorPlacement {
  public active = false;
  public tool: PlacementTool = "Place";
  private materialIndex = 0;
  private selected: AnchorNode | null = null;
  private picked: AnchorNode | null = null;
  private candidate: vec3 | null = null;
  private ray: AimRay | null = null;
  private hit: SurfaceHit | null = null;
  private session: HitTestSession | null = null;
  private sessionRunning = false;
  private querySerial = 0;
  private nextQueryAt = 0;
  private waitingUntil = 0;
  private readonly cursor: SceneObject;
  private readonly visual: RenderMeshVisual | null;
  private readonly surfaceColor = new vec4(0.18, 0.90, 0.62, 0.92);
  private readonly selectionColor = new vec4(1, 0.65, 0.22, 0.95);
  private readonly surfaceScale = new vec3(0.9, 0.9, 0.9);
  private readonly selectionScale = new vec3(1.7, 1.7, 1.7);

  constructor(private readonly bootstrap: AcousticEnsembleBootstrap) {
    this.cursor = bootstrap.bridgeVisualizer.anchorNodePrefab.instantiate(bootstrap.getSceneObject());
    this.cursor.name = "Surface Placement Cursor";
    this.cursor.enabled = false;
    this.visual = this.cursor.getComponent("Component.RenderMeshVisual");
  }
  public get material(): MaterialPreset {
    return PLACEMENT_MATERIALS[this.materialIndex];
  }
  public get toolLabel(): string {
    if (this.tool === "Move") return this.selected ? "Move to surface" : "Select to move";
    if (this.tool === "Remove") return "Select to remove";
    return `Place ${this.bootstrap.getPlacedAnchorCount()}/${MAX_PLACED_ANCHORS}`;
  }
  public setActive(active: boolean, native: boolean): void {
    if (this.active === active) return;
    this.active = active;
    this.setTool("Place");
    if (!active) {
      if (this.sessionRunning) this.session?.stop();
      this.sessionRunning = false;
    } else if (native) {
      try {
        if (!this.session) {
          const module = require("LensStudio:WorldQueryModule") as WorldQueryModule;
          const options = HitTestSessionOptions.create();
          options.filter = true;
          this.session = module.createHitTestSessionWithOptions(options);
        }
        this.session.start();
        this.sessionRunning = true;
      } catch (error) {
        print(`[SurfaceAnchorPlacement] World Query unavailable: ${error}`);
      }
    }
  }
  public setTool(tool: PlacementTool): void {
    this.tool = tool;
    this.selected = null;
    this.clearAim();
  }
  public cycleTool(): void {
    this.setTool(TOOLS[(TOOLS.indexOf(this.tool) + 1) % TOOLS.length]);
  }
  public selectMaterial(index: number): void {
    if (index >= 0 && index < PLACEMENT_MATERIALS.length) this.materialIndex = index;
  }
  public cycleMaterial(): void {
    this.selectMaterial((this.materialIndex + 1) % PLACEMENT_MATERIALS.length);
  }
  public reset(): void {
    this.setActive(false, false);
    this.materialIndex = 0;
  }
  public destroy(): void {
    this.setActive(false, false);
    if (!isNull(this.cursor)) this.cursor.destroy();
  }
  public clearAim(): void {
    if (this.ray || this.hit || this.waitingUntil > 0) this.querySerial++;
    this.ray = null;
    this.hit = null;
    this.nextQueryAt = 0;
    this.waitingUntil = 0;
    this.setCandidate(null, null);
  }
  public updatePreviewAim(point: vec3 | null): void {
    if (!this.active || !point) {
      this.clearAim();
      return;
    }
    if (this.needsSurface()) {
      this.setCandidate(point, null);
      return;
    }
    let picked: AnchorNode | null = null;
    let bestDistance = PICK_RADIUS_CM;
    for (const anchor of this.bootstrap.getPlacedAnchors()) {
      const distance = anchor.sceneObject.getTransform().getWorldPosition().distance(point);
      if (distance < bestDistance) {
        picked = anchor;
        bestDistance = distance;
      }
    }
    this.setCandidate(null, picked);
  }
  public updateWorldAim(origin: vec3, direction: vec3): void {
    if (!this.active || direction.lengthSquared < 0.001) {
      this.clearAim();
      return;
    }
    const ray = { origin, direction: direction.normalize() };
    if (!this.needsSurface()) {
      let picked: AnchorNode | null = null;
      let closest = MAX_RAY_CM;
      for (const anchor of this.bootstrap.getPlacedAnchors()) {
        const offset = anchor.sceneObject.getTransform().getWorldPosition().sub(ray.origin);
        const along = offset.dot(ray.direction);
        if (along > 0 && along < closest && offset.lengthSquared - along * along <= PICK_RADIUS_CM ** 2) {
          picked = anchor;
          closest = along;
        }
      }
      this.setCandidate(null, picked);
      return;
    }
    this.ray = ray;
    const now = getTime();
    this.showFreshHit(now);
    if (!this.sessionRunning || !this.session || now < this.nextQueryAt || now < this.waitingUntil) return;
    this.requestHit(this.session, ray, now);
  }
  public confirm(): boolean {
    if (!this.active) return false;
    if (this.ray && this.needsSurface()) this.showFreshHit(getTime());
    let changed = false;
    switch (this.tool) {
      case "Place":
        if (this.candidate) changed = this.bootstrap.placeSurfaceAnchor(this.candidate, this.material);
        break;
      case "Move":
        if (this.selected && this.candidate) {
          changed = this.bootstrap.moveSurfaceAnchor(this.selected, this.candidate);
          if (changed) this.selected = null;
        } else if (!this.selected && this.picked) {
          this.selected = this.picked;
          changed = true;
        }
        break;
      case "Remove":
        if (this.picked) changed = this.bootstrap.removeSurfaceAnchor(this.picked);
        break;
    }
    if (changed) this.clearAim();
    return changed;
  }
  private needsSurface(): boolean {
    return this.tool === "Place" || (this.tool === "Move" && this.selected !== null);
  }
  private requestHit(session: HitTestSession, ray: AimRay, now: number): void {
    const id = ++this.querySerial;
    const origin = new vec3(ray.origin.x, ray.origin.y, ray.origin.z);
    const direction = ray.direction;
    this.nextQueryAt = now + MIN_QUERY_INTERVAL_SEC;
    this.waitingUntil = now + HIT_LIFETIME_SEC;
    try {
      session.hitTest(origin, origin.add(direction.uniformScale(MAX_RAY_CM)), result => {
        if (!this.active || id !== this.querySerial) return;
        this.waitingUntil = 0;
        this.hit = null;
        if (result && result.normal.lengthSquared > 0.001) {
          const hitRange = result.position.sub(origin);
          if (hitRange.dot(direction) > 0 && hitRange.length <= MAX_RAY_CM + 1) {
            const normal = result.normal.normalize();
            const outward = normal.dot(direction) > 0 ? -SURFACE_LIFT_CM : SURFACE_LIFT_CM;
            this.hit = { position: result.position.add(normal.uniformScale(outward)), ray: { origin, direction }, queriedAt: now };
          }
        }
        this.showFreshHit(getTime());
      });
    } catch (error) {
      this.sessionRunning = false;
      this.clearAim();
      session.stop();
      print(`[SurfaceAnchorPlacement] Hit testing stopped: ${error}`);
    }
  }
  private showFreshHit(now: number): void {
    const hit = this.hit;
    const aim = this.ray;
    const valid = hit && aim && now - hit.queriedAt <= HIT_LIFETIME_SEC &&
      hit.ray.origin.distance(aim.origin) < 5 && hit.ray.direction.dot(aim.direction) > 0.9976;
    this.setCandidate(valid ? hit.position : null, null);
  }
  private setCandidate(position: vec3 | null, picked: AnchorNode | null): void {
    this.candidate = position;
    this.picked = picked;
    const target = picked?.sceneObject.getTransform().getWorldPosition() ?? position;
    if (this.cursor.enabled !== (target !== null)) this.cursor.enabled = target !== null;
    if (!target) return;
    this.cursor.getTransform().setWorldPosition(target);
    this.cursor.getTransform().setWorldScale(picked ? this.selectionScale : this.surfaceScale);
    if (this.visual) this.visual.mainPassOverrides.baseColor = picked ? this.selectionColor : this.surfaceColor;
  }
}
