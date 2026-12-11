// Hover indicator for one hand: a glowing ring laid on whatever a pinch would act on, plus a
// short label that faces the viewer, so it is always clear what the hand is about to do.
import { glowLabel } from "./TaffyGlow";

export type CursorStyle = "surface" | "air" | "string" | "connect";

const STYLE: Record<CursorStyle, { color: vec3; radius: number }> = {
  surface: { color: new vec3(0.0, 0.94, 1.0), radius: 2.2 },
  air: { color: new vec3(0.85, 0.9, 1.0), radius: 1.3 },
  string: { color: new vec3(1.0, 0.82, 0.3), radius: 1.2 },
  connect: { color: new vec3(0.4, 1.0, 0.5), radius: 2.6 }
};

const RING_SEGMENTS = 40;
const RING_WIDTH = 0.18; // fraction of the radius
const LABEL_LIFT_CM = 3.5;

export class TaffyCursor {
  private readonly root: SceneObject;
  private readonly ring: SceneObject;
  private readonly pass: Pass;
  private readonly labelObject: SceneObject;
  private readonly label: Text;

  constructor(parent: SceneObject, material: Material, private readonly camera: SceneObject) {
    this.root = global.scene.createSceneObject("Taffy Cursor");
    this.root.setParent(parent);

    this.ring = global.scene.createSceneObject("Ring");
    this.ring.setParent(this.root);
    const visual = this.ring.createComponent("Component.RenderMeshVisual");
    visual.mesh = this.buildRing();
    const clone = material.clone();
    visual.mainMaterial = clone;
    this.pass = clone.mainPass;

    this.labelObject = global.scene.createSceneObject("Label");
    this.labelObject.setParent(this.root);
    this.label = this.labelObject.createComponent("Component.Text");
    this.label.size = 36;
    this.label.depthTest = false;
    this.label.horizontalAlignment = HorizontalAlignment.Center;
    this.label.verticalAlignment = VerticalAlignment.Bottom;
    this.label.textFill.color = new vec4(1, 1, 1, 0.9);
    glowLabel(this.label, new vec3(0.35, 0.85, 1.0));
    this.root.enabled = false;
  }

  show(position: vec3, normal: vec3, style: CursorStyle, text: string): void {
    const look = STYLE[style];
    const pulse = 1 + 0.08 * Math.sin(getTime() * 6);
    const t = this.ring.getTransform();
    t.setWorldPosition(position.add(normal.uniformScale(0.15)));
    t.setWorldRotation(quat.rotationFromTo(vec3.forward(), normal.normalize()));
    t.setWorldScale(vec3.one().uniformScale(look.radius * pulse));
    this.ring.enabled = true;
    this.pass.baseColor = new vec4(look.color.x, look.color.y, look.color.z, 1.6);
    this.placeLabel(position.add(normal.uniformScale(1)).add(vec3.up().uniformScale(LABEL_LIFT_CM)), text);
    this.root.enabled = true;
  }

  // Text only, e.g. a start-up hint floating in front of the viewer.
  showLabel(position: vec3, text: string, size = 48): void {
    this.ring.enabled = false;
    this.label.size = size;
    this.placeLabel(position, text);
    this.root.enabled = true;
  }

  hide(): void {
    this.root.enabled = false;
  }

  private placeLabel(position: vec3, text: string): void {
    this.labelObject.enabled = text.length > 0;
    if (!text) return;
    this.label.text = text;
    const t = this.labelObject.getTransform();
    t.setWorldPosition(position);
    const toCamera = this.camera.getTransform().getWorldPosition().sub(position);
    if (toCamera.lengthSquared > 1e-6) t.setWorldRotation(quat.lookAt(toCamera.normalize(), vec3.up()));
  }

  // Flat annulus in the XY plane facing +Z, unit outer radius. UVs mark it as "string" for the shader.
  private buildRing(): RenderMesh {
    const builder = new MeshBuilder([
      { name: "position", components: 3 },
      { name: "normal", components: 3, normalized: true },
      { name: "texture0", components: 2 },
      { name: "texture1", components: 2 }
    ]);
    builder.topology = MeshTopology.Triangles;
    builder.indexType = MeshIndexType.UInt16;
    const inner = 1 - RING_WIDTH;
    const vertices: number[] = [];
    for (let i = 0; i <= RING_SEGMENTS; i++) {
      const a = (i / RING_SEGMENTS) * Math.PI * 2;
      const c = Math.cos(a), s = Math.sin(a);
      vertices.push(c * inner, s * inner, 0, 0, 0, 1, 0, 0, -1, -1);
      vertices.push(c, s, 0, 0, 0, 1, 0, 0, -1, -1);
    }
    builder.appendVerticesInterleaved(vertices);
    const indices: number[] = [];
    for (let i = 0; i < RING_SEGMENTS; i++) {
      const a = i * 2;
      indices.push(a, a + 1, a + 2, a + 2, a + 1, a + 3);
    }
    builder.appendIndices(indices);
    builder.updateMesh();
    return builder.getMesh();
  }
}
