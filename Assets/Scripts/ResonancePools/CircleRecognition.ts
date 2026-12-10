// All points are on the local XZ surface, in centimeters.
export type SurfacePoint = { x: number; y: number; z: number };
export type DrawnCircle = { center: SurfacePoint; radius: number };

export function recognizeCircle(points: readonly SurfacePoint[]): DrawnCircle | null {
  const count = points.length;
  if (count < 12) return null;

  let meanX = 0;
  let meanZ = 0;
  for (const point of points) {
    meanX += point.x;
    meanZ += point.z;
  }
  meanX /= count;
  meanZ /= count;

  // Solve the centered least-squares circle fit.
  let xx = 0;
  let zz = 0;
  let xz = 0;
  let xs = 0;
  let zs = 0;
  for (const point of points) {
    const x = point.x - meanX;
    const z = point.z - meanZ;
    const squared = x * x + z * z;
    xx += x * x;
    zz += z * z;
    xz += x * z;
    xs += x * squared;
    zs += z * squared;
  }
  const determinant = xx * zz - xz * xz;
  if (determinant < (xx + zz) ** 2 * 0.025 || determinant < 0.0001) return null;
  const x = meanX + (xs * zz - zs * xz) / (2 * determinant);
  const z = meanZ + (zs * xx - xs * xz) / (2 * determinant);
  let radius = 0;
  for (const point of points) radius += Math.hypot(point.x - x, point.z - z);
  radius /= count;
  if (radius < 3 || radius > 28) return null;

  const start = points[0];
  const end = points[count - 1];
  if (Math.hypot(end.x - start.x, end.z - start.z) > radius * 0.32) return null;

  let area = 0;
  let perimeter = 0;
  let turn = 0;
  let sweep = 0;
  let errorSquared = 0;
  for (let i = 0; i < count; i++) {
    const a = points[i];
    const b = points[(i + 1) % count];
    const ax = a.x - x;
    const az = a.z - z;
    const bx = b.x - x;
    const bz = b.z - z;
    const error = Math.hypot(ax, az) / radius - 1;
    if (Math.abs(error) > 0.34) return null;
    errorSquared += error * error;
    const cross = ax * bz - az * bx;
    const angle = Math.atan2(cross, ax * bx + az * bz);
    area += cross * 0.5;
    perimeter += Math.hypot(b.x - a.x, b.z - a.z);
    turn += angle;
    sweep += Math.abs(angle);
  }
  const circularity = 4 * Math.PI * Math.abs(area) / (perimeter * perimeter);
  if (Math.sqrt(errorSquared / count) > 0.15 || circularity < 0.83 ||
      Math.abs(Math.abs(turn) - 2 * Math.PI) > 0.3 || sweep - Math.abs(turn) > 0.95) return null;
  return { center: { x, y: 0, z }, radius };
}
