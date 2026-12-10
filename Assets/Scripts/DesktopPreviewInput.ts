import { SpatialHandRouter } from "./SpatialHandRouter";
import type { MenuAction } from "./SpatialHandRouter";
import type { AnchorNode } from "./TensionBridgeController";

type PreviewDrag = {
  id: number;
  mode: "pinch" | "pluck" | "move";
  start: vec3;
  lastTime: number;
  tap: boolean;
  anchor: AnchorNode | null;
  offset: vec3;
};

@component
export class DesktopPreviewInput extends BaseScriptComponent {
  @input
  @hint("Enable mouse and keyboard interaction in Desktop Preview")
  enableInDesktopPreview: boolean = true;
  @input router!: SpatialHandRouter;
  @input cameraObject!: SceneObject;

  private camera: Camera | null = null;
  private readonly home = new Map<AnchorNode, vec3>();
  private drag: PreviewDrag | null = null;
  private menuPress: { id: number; action: MenuAction } | null = null;
  private moveArmed = false;

  onAwake(): void {
    if (!this.enableInDesktopPreview || !global.deviceInfoSystem.isEditor()) return;
    this.createEvent("OnStartEvent").bind(() => this.bindInput());
  }

  private bindInput(): void {
    this.camera = this.cameraObject.getComponent("Component.Camera");
    if (!this.camera) {
      print("[DesktopPreviewInput] Camera component missing.");
      return;
    }

    this.router.setDesktopInputActive(true);
    this.createEvent("HoverStartEvent").bind(event => this.hover(event.getHoverPosition()));
    this.createEvent("HoverEvent").bind(event => this.hover(event.getHoverPosition()));
    this.createEvent("HoverEndEvent").bind(() => {
      this.router.setPreviewMenuHover(null);
      if (!this.drag) this.router.cancelDominantInput();
    });
    this.createEvent("TouchStartEvent").bind(event => this.press(event.getTouchId(), event.getTouchPosition()));
    this.createEvent("TouchMoveEvent").bind(event => this.move(event.getTouchId(), event.getTouchPosition()));
    this.createEvent("TouchEndEvent").bind(event => this.release(event.getTouchId(), event.getTouchPosition()));
    this.createEvent("KeyPressEvent").bind(event => {
      if (event.key === Keys.M && !this.drag && !this.menuPress) this.moveArmed = true;
      if (event.key === Keys.R) this.reset();
    });
    this.createEvent("KeyReleaseEvent").bind(event => {
      if (event.modifiers.length === 0) this.handleLoopKey(event.key);
    });
    print("[DesktopPreviewInput] Ready");
  }
  private handleLoopKey(key: Keys): void {
    if (key === Keys.L) this.router.activateMenuAction("loop");
    if (key === Keys.Space) this.router.synthEngine.toggleLoopPlayback();
    if (key === Keys.C) this.router.activateMenuAction("clear");
  }

  private captureHome(): void {
    if (this.home.size > 0) return;
    for (const anchor of this.router.bridgeController.getAnchors()) {
      this.home.set(anchor, anchor.sceneObject.getTransform().getWorldPosition());
    }
  }

  private cursorPoint(screen: vec2): vec3 | null {
    if (!this.camera || screen.x < 0 || screen.x > 1 || screen.y < 0 || screen.y > 1) return null;
    this.captureHome();
    const home = this.home.values().next().value as vec3 | undefined;
    if (!home) return null;

    // Intersect the pointer ray with the camera-facing plane through the demo anchors.
    const near = this.camera.screenSpaceToWorldSpace(screen, 0);
    const ray = this.camera.screenSpaceToWorldSpace(screen, 100).sub(near);
    const normal = this.cameraObject.getTransform().back;
    const denominator = ray.dot(normal);
    if (Math.abs(denominator) < 0.0001) return null;
    const t = home.sub(near).dot(normal) / denominator;
    return t >= 0 ? near.add(ray.uniformScale(t)) : null;
  }

  private hover(screen: vec2): void {
    if (this.drag || this.menuPress) return;
    const action = this.router.getPreviewMenuHit(screen);
    this.router.setPreviewMenuHover(action);
    if (action) {
      this.router.cancelDominantInput();
      return;
    }
    const point = this.cursorPoint(screen);
    if (point) this.router.routeDominantInput(point, point, false, 0, false);
  }

  private press(id: number, screen: vec2): void {
    if (this.drag || this.menuPress) return;
    const action = this.router.getPreviewMenuHit(screen);
    this.router.setPreviewMenuHover(action);
    if (action) {
      this.menuPress = { id, action };
      this.router.cancelDominantInput();
      return;
    }
    const point = this.cursorPoint(screen);
    if (!point) return;

    const anchor = this.router.findNearestAnchor(point, 4.5);
    const mode = this.moveArmed ? "move" : anchor ? "pinch" : "pluck";
    this.moveArmed = false;
    const offset = anchor?.sceneObject.getTransform().getWorldPosition().sub(point) ?? vec3.zero();
    this.drag = { id, mode, start: point, lastTime: getTime(), tap: true, anchor, offset };
    this.router.routeDominantInput(point, point, false, 0, false);
    if (mode === "pinch") this.router.routeDominantInput(point, point, true, 0, false);
  }

  private move(id: number, screen: vec2): void {
    if (this.menuPress?.id === id) {
      const action = this.router.getPreviewMenuHit(screen);
      this.router.setPreviewMenuHover(this.menuPress.action === action ? action : null);
      return;
    }
    const drag = this.drag;
    if (!drag || drag.id !== id) return;
    const point = this.cursorPoint(screen);
    if (!point) return;
    this.updateDrag(drag, point);
  }

  private updateDrag(drag: PreviewDrag, point: vec3): void {
    if (point.distance(drag.start) > 0.8) drag.tap = false;
    const now = getTime();
    const dt = drag.mode === "pluck" ? Math.max(now - drag.lastTime, 1 / 120) : 0;
    drag.lastTime = now;
    if (drag.mode === "move" && drag.anchor) {
      drag.anchor.sceneObject.getTransform().setWorldPosition(point.add(drag.offset));
    }
    this.router.routeDominantInput(point, point, drag.mode === "pinch", dt, false);
  }

  private release(id: number, screen: vec2): void {
    if (this.menuPress?.id === id) {
      const action = this.router.getPreviewMenuHit(screen);
      if (this.menuPress.action === action) this.router.activateMenuAction(action);
      this.router.setPreviewMenuHover(action);
      this.menuPress = null;
      return;
    }
    const drag = this.drag;
    if (!drag || drag.id !== id) return;
    this.drag = null;
    const point = this.cursorPoint(screen);
    if (!point) {
      this.router.cancelDominantInput();
      return;
    }
    this.updateDrag(drag, point);
    if (drag.mode === "pinch") {
      this.router.routeDominantInput(point, point, false, 0, false);
      if (drag.tap) this.router.evaluateDirectAnchorPoke(point);
    }
  }

  private reset(): void {
    this.captureHome();
    this.drag = null;
    this.menuPress = null;
    this.moveArmed = false;
    this.router.cancelDominantInput();
    this.router.clearPokeCooldowns();
    this.router.setPreviewMenuHover(null);
    this.router.activateMenuAction("clear");
    this.router.bridgeController.clearAllBridges();
    this.router.resetMood();
    for (const [anchor, position] of this.home) {
      anchor.sceneObject.getTransform().setWorldPosition(position);
      anchor.isLooping = false;
    }
  }
}
