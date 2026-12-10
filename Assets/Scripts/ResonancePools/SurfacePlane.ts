import type { WorldSurface } from "../WorldSurfaceQuery";
import type { SurfacePoint } from "./CircleRecognition";

const SURFACE_OFFSET_CM = 0.25;

/** A locked world frame with the membrane in its local XZ plane. */
export class SurfacePlane {
  public readonly origin: vec3;
  public readonly normal: vec3;
  public readonly rotation: quat;
  private readonly xAxis: vec3;
  private readonly zAxis: vec3;

  constructor(surface: WorldSurface) {
    this.normal = surface.normal.normalize();
    this.origin = surface.position.add(this.normal.uniformScale(SURFACE_OFFSET_CM));
    this.rotation = quat.rotationFromTo(vec3.up(), this.normal);
    this.xAxis = this.rotation.multiplyVec3(vec3.right());
    this.zAxis = this.rotation.multiplyVec3(vec3.forward());
  }

  public local(point: vec3): SurfacePoint {
    const offset = point.sub(this.origin);
    return { x: offset.dot(this.xAxis), y: offset.dot(this.normal), z: offset.dot(this.zAxis) };
  }

  public world(point: SurfacePoint): vec3 {
    return this.origin
      .add(this.xAxis.uniformScale(point.x))
      .add(this.normal.uniformScale(point.y))
      .add(this.zAxis.uniformScale(point.z));
  }
}
