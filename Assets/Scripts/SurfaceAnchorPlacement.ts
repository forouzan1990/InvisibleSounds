import { AcousticEnsembleBootstrap, MAX_PLACED_ANCHORS, PLACEMENT_MATERIALS } from "./AcousticEnsembleBootstrap";
import type { MaterialPreset } from "./ModalSynthEngine";
import type { AnchorNode } from "./TensionBridgeController";
import { WorldSurfaceQuery } from "./WorldSurfaceQuery";

export type PlacementTool = "Place" | "Move" | "Remove";
export type PlacementMode = "Surface" | "Free";
const TOOLS: readonly (readonly [PlacementTool, PlacementMode])[] = [
  ["Place", "Surface"], ["Place", "Free"], ["Move", "Surface"], ["Move", "Free"], ["Remove", "Surface"]
];
const MAX_RAY_CM = 250;
const PICK_RADIUS_CM = 3;
const SURFACE_LIFT_CM = 0.6;
type PlacementPose = { position: vec3; rotation: quat };

export class SurfaceAnchorPlacement {
  public active = false;
  public tool: PlacementTool = "Place";
  public mode: PlacementMode = "Surface";
  private native = false;
  private materialIndex = 0;
  private selected: AnchorNode | null = null;
  private picked: AnchorNode | null = null;
  private candidate: PlacementPose | null = null;
  private readonly query = new WorldSurfaceQuery(() => this.showFreshHit(getTime()));
  private readonly cursor: SceneObject;
  private readonly visual: RenderMeshVisual | null;
  private readonly dotMesh: RenderMesh | null;
  private readonly surfaceColor = new vec4(0.18, 0.90, 0.62, 0.62);
  private readonly selectionColor = new vec4(1, 0.65, 0.22, 0.95);
  private readonly surfaceScale = new vec3(1.45, 1.45, 1.45);
  private readonly selectionScale = new vec3(1.7, 1.7, 1.7);

  constructor(private readonly bootstrap: AcousticEnsembleBootstrap) {
    this.cursor = bootstrap.bridgeVisualizer.anchorNodePrefab.instantiate(bootstrap.getSceneObject());
    this.cursor.name = "Placement Ghost";
    this.cursor.enabled = false;
    this.visual = this.cursor.getComponent("Component.RenderMeshVisual");
    this.dotMesh = this.visual?.mesh ?? null;
  }
  public get material(): MaterialPreset {
    return PLACEMENT_MATERIALS[this.materialIndex];
  }
  public get toolLabel(): string {
    if (this.tool === "Move") return `Move ${this.mode}\n${this.selected ? "Set position" : "Select anchor"}`;
    if (this.tool === "Remove") return "Remove\nSelect anchor";
    return `Place ${this.mode}\n${this.bootstrap.getPlacedAnchorCount()}/${MAX_PLACED_ANCHORS}`;
  }
  public setActive(active: boolean, native: boolean): void {
    if (this.active === active) return;
    this.active = active;
    this.native = active && native;
    this.setTool("Place");
  }
  private syncQuerySession(): void {
    this.query.setActive(this.native && this.mode === "Surface" && this.needsDestination());
  }
  public setTool(tool: PlacementTool, mode: PlacementMode = this.mode): void {
    this.tool = tool;
    this.mode = mode;
    this.selected = null;
    this.clearAim();
    this.syncQuerySession();
  }
  public cycleTool(): void {
    const index = TOOLS.findIndex(([tool, mode]) => tool === this.tool && (tool === "Remove" || mode === this.mode));
    const [tool, mode] = TOOLS[(index + 1) % TOOLS.length];
    this.setTool(tool, mode);
  }
  public toggleMode(): void {
    this.mode = this.mode === "Surface" ? "Free" : "Surface";
    this.clearAim();
    this.syncQuerySession();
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
    this.mode = "Surface";
  }
  public destroy(): void {
    this.setActive(false, false);
    if (!isNull(this.cursor)) this.cursor.destroy();
  }
  public clearAim(): void {
    this.query.clear();
    this.setCandidate(null, null);
  }
  public updatePreviewAim(point: vec3 | null, normal: vec3): void {
    if (!this.active || !point) {
      this.clearAim();
      return;
    }
    if (this.needsDestination()) {
      this.setCandidate(this.poseAt(point, normal), null);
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
  public updateWorldAim(origin: vec3, direction: vec3, interactionPoint: vec3): void {
    if (!this.active || direction.lengthSquared < 0.001) {
      this.clearAim();
      return;
    }
    const ray = { origin, direction: direction.normalize() };
    if (!this.needsDestination()) {
      let picked: AnchorNode | null = null;
      let closest = MAX_RAY_CM;
      for (const anchor of this.bootstrap.getPlacedAnchors()) {
        const position = anchor.sceneObject.getTransform().getWorldPosition();
        if (position.distance(interactionPoint) < PICK_RADIUS_CM) {
          picked = anchor;
          break;
        }
        const offset = position.sub(ray.origin);
        const along = offset.dot(ray.direction);
        if (along > 0 && along < closest && offset.lengthSquared - along * along <= PICK_RADIUS_CM ** 2) {
          picked = anchor;
          closest = along;
        }
      }
      this.setCandidate(null, picked);
      return;
    }
    if (this.mode === "Free") {
      this.setCandidate(this.poseAt(interactionPoint, ray.direction.uniformScale(-1)), null);
      return;
    }
    const now = getTime();
    this.query.update(ray.origin, ray.direction, now);
    this.showFreshHit(now);
  }
  public confirm(): boolean {
    if (!this.active) return false;
    if (this.native && this.mode === "Surface" && this.needsDestination()) this.showFreshHit(getTime());
    let changed = false;
    switch (this.tool) {
      case "Place":
        if (this.candidate) changed = this.bootstrap.placeSurfaceAnchor(this.candidate.position, this.material, this.candidate.rotation);
        break;
      case "Move":
        if (this.selected && this.candidate) {
          changed = this.bootstrap.moveSurfaceAnchor(this.selected, this.candidate.position, this.candidate.rotation);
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
    if (changed) {
      this.clearAim();
      this.syncQuerySession();
    }
    return changed;
  }
  private needsDestination(): boolean {
    return this.tool === "Place" || (this.tool === "Move" && this.selected !== null);
  }
  private showFreshHit(now: number): void {
    const hit = this.query.fresh(now);
    const pose = hit ? this.poseAt(hit.position.add(hit.normal.uniformScale(SURFACE_LIFT_CM)), hit.normal) : null;
    this.setCandidate(pose, null);
  }
  private poseAt(position: vec3, normal: vec3): PlacementPose {
    return { position, rotation: quat.rotationFromTo(vec3.up(), normal) };
  }
  private setCandidate(pose: PlacementPose | null, picked: AnchorNode | null): void {
    this.candidate = pose;
    this.picked = picked;
    const target = picked?.sceneObject.getTransform().getWorldPosition() ?? pose?.position ?? null;
    if (this.cursor.enabled !== (target !== null)) this.cursor.enabled = target !== null;
    if (!target) return;
    const transform = this.cursor.getTransform();
    transform.setWorldPosition(target);
    transform.setWorldScale(picked ? this.selectionScale : this.surfaceScale);
    if (pose) transform.setWorldRotation(pose.rotation);
    if (this.visual) {
      const mesh = picked ? this.dotMesh : this.bootstrap.bridgeVisualizer.dockRingMesh;
      if (mesh && this.visual.mesh !== mesh) this.visual.mesh = mesh;
      this.visual.mainPassOverrides.baseColor = picked ? this.selectionColor : this.surfaceColor;
    }
  }
}
