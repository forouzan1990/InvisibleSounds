import { SpatialHandRouter } from "./SpatialHandRouter";
import type { MenuAction } from "./SpatialHandRouter";
import type { AnchorNode, BridgeLink } from "./TensionBridgeController";

type PreviewDrag = {
  id: number;
  mode: "pinch" | "pluck" | "move" | "cut";
  start: vec3;
  pressedAt: number;
  lastTime: number;
  tap: boolean;
  anchor: AnchorNode | null;
  offset: vec3;
  cutMade: boolean;
  unhookTarget: BridgeLink | null;
};
const MATERIAL_KEYS = [Keys.One, Keys.Two, Keys.Three, Keys.Four, Keys.Five];

@component
export class DesktopPreviewInput extends BaseScriptComponent {
  @input
  @hint("Enable mouse and keyboard interaction in Desktop Preview")
  enableInDesktopPreview: boolean = true;
  @input router!: SpatialHandRouter;
  @input cameraObject!: SceneObject;

  private camera: Camera | null = null;
  private planeOrigin: vec3 | null = null;
  private planeNormal: vec3 | null = null;
  private drag: PreviewDrag | null = null;
  private menuPress: { id: number; action: MenuAction } | null = null;
  private placementPress: { id: number; start: vec3 } | null = null;
  private moveArmed = false;
  private cutHeld = false;
  private fretEnabled = false;
  private fretPoint: vec3 | null = null;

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
      this.fretEnabled = false;
      this.setFretPoint(null);
      if (this.router.surfacePlacement.active) this.router.surfacePlacement.clearAim();
      if (!this.drag) this.router.cancelDominantInput();
    });
    this.createEvent("TouchStartEvent").bind(event => this.press(event.getTouchId(), event.getTouchPosition()));
    this.createEvent("TouchMoveEvent").bind(event => this.move(event.getTouchId(), event.getTouchPosition()));
    this.createEvent("TouchEndEvent").bind(event => this.release(event.getTouchId(), event.getTouchPosition()));
    this.createEvent("KeyPressEvent").bind(event => this.handleKeyPress(event.key));
    this.createEvent("KeyReleaseEvent").bind(event => {
      if (event.key === Keys.X || event.modifiers.length === 0) this.handleKeyRelease(event.key);
    });
    print("[DesktopPreviewInput] Ready");
  }
  private handleKeyPress(key: Keys): void {
    if (key === Keys.R) this.reset();
    if (this.drag || this.menuPress || this.placementPress) return;
    if (this.router.surfacePlacement.active) {
      if (this.router.isPlacementEditing()) {
        if (key === Keys.M) this.router.surfacePlacement.setTool("Move");
        if (key === Keys.Backspace) this.router.surfacePlacement.setTool("Remove");
      }
      return;
    }
    if (key === Keys.M && !this.cutHeld) this.moveArmed = true;
    if (key === Keys.X) {
      this.cutHeld = true;
      this.moveArmed = false;
    }
  }
  private handleKeyRelease(key: Keys): void {
    if (key === Keys.X) this.cutHeld = false;
    if (key === Keys.L) this.router.synthEngine.toggleLoopRecording();
    if (key === Keys.Space) this.router.synthEngine.toggleLoopPlayback();
    if (key === Keys.C) this.router.synthEngine.clearAllLoops();
    const placement = this.router.surfacePlacement;
    if (!this.drag && !this.menuPress && !this.placementPress && key === Keys.N) {
      this.moveArmed = this.cutHeld = this.fretEnabled = false;
      this.setFretPoint(null);
      this.router.setPlacementMode(!placement.active);
      return;
    }
    if (placement.active) {
      const index = MATERIAL_KEYS.indexOf(key);
      if (this.router.isPlacementEditing() && !this.menuPress && !this.placementPress) {
        if (key === Keys.B) placement.toggleMode();
        if (index >= 0) {
          placement.selectMaterial(index);
          placement.setTool("Place");
        }
      }
      return;
    }
    if (key === Keys.F && !this.drag && !this.menuPress) {
      this.fretEnabled = !this.fretEnabled;
      this.setFretPoint(this.fretPoint);
    }
    if (key === Keys.P && this.fretEnabled && this.fretPoint) {
      this.router.bridgeController.pluckHeldFret(this.fretPoint);
    }
  }
  private setFretPoint(point: vec3 | null): void {
    this.fretPoint = point;
    this.router.routeFrettingInput(point, this.fretEnabled);
  }
  private updatePlacementAim(point: vec3 | null): void {
    const outward = this.planeNormal?.uniformScale(-1) ?? vec3.forward();
    this.router.surfacePlacement.updatePreviewAim(point, outward);
  }

  private ensurePreviewPlane(): void {
    if (this.planeOrigin) return;
    const cameraTransform = this.cameraObject.getTransform();
    const normal = cameraTransform.back;
    const demo = this.router.bridgeController.getAnchors().find(anchor => !this.router.bootstrap.isPlacedAnchor(anchor));
    this.planeNormal = normal;
    this.planeOrigin = demo?.sceneObject.getTransform().getWorldPosition()
      ?? cameraTransform.getWorldPosition().add(normal.uniformScale(45));
  }

  private cursorPoint(screen: vec2): vec3 | null {
    if (!this.camera || screen.x < 0 || screen.x > 1 || screen.y < 0 || screen.y > 1) return null;
    this.ensurePreviewPlane();
    const home = this.planeOrigin;
    const normal = this.planeNormal;
    if (!home || !normal) return null;

    // Intersect the pointer ray with the camera-facing plane through the demo anchors.
    const near = this.camera.screenSpaceToWorldSpace(screen, 0);
    const ray = this.camera.screenSpaceToWorldSpace(screen, 100).sub(near);
    const denominator = ray.dot(normal);
    if (Math.abs(denominator) < 0.0001) return null;
    const t = home.sub(near).dot(normal) / denominator;
    return t >= 0 ? near.add(ray.uniformScale(t)) : null;
  }

  private hover(screen: vec2): void {
    if (this.drag || this.menuPress || this.placementPress) return;
    const action = this.router.getPreviewMenuHit(screen);
    this.router.setPreviewMenuHover(action);
    if (action) {
      if (this.router.surfacePlacement.active) this.router.surfacePlacement.clearAim();
      this.setFretPoint(null);
      this.router.cancelDominantInput();
      return;
    }
    const point = this.cursorPoint(screen);
    if (this.router.surfacePlacement.active) {
      if (this.router.isPlacementEditing()) this.updatePlacementAim(point);
      return;
    }
    this.setFretPoint(point);
    if (point) this.router.routeDominantInput(point, point, false, 0, false);
  }

  private press(id: number, screen: vec2): void {
    if (this.drag || this.menuPress || this.placementPress) return;
    this.setFretPoint(null);
    const action = this.router.getPreviewMenuHit(screen);
    this.router.setPreviewMenuHover(action);
    if (action) {
      if (this.router.surfacePlacement.active) this.router.surfacePlacement.clearAim();
      this.menuPress = { id, action };
      this.router.cancelDominantInput();
      return;
    }
    const point = this.cursorPoint(screen);
    if (!point) return;
    if (this.router.surfacePlacement.active) {
      if (!this.router.isPlacementEditing()) return;
      this.placementPress = { id, start: point };
      this.updatePlacementAim(point);
      return;
    }

    const anchor = this.router.findNearestAnchor(point, 4.5);
    const unhookTarget = this.router.findUnhookCandidate(point);
    const mode = this.cutHeld ? "cut" : this.moveArmed ? "move" : anchor && !unhookTarget ? "pinch" : "pluck";
    if (mode === "move") this.moveArmed = false;
    if (mode !== "pluck" || !unhookTarget) this.router.bridgeController.clearUnhookTap();
    const offset = anchor?.sceneObject.getTransform().getWorldPosition().sub(point) ?? vec3.zero();
    const pressedAt = getTime();
    this.drag = { id, mode, start: point, pressedAt, lastTime: pressedAt, tap: true, anchor, offset, cutMade: false, unhookTarget };
    if (mode === "cut") {
      this.router.cancelDominantInput();
      this.router.bridgeController.evaluateFingerPluck(point, 0);
      return;
    }
    this.router.routeDominantInput(point, point, false, 0, false);
    if (mode === "pinch") this.router.routeDominantInput(point, point, true, 0, false);
  }

  private move(id: number, screen: vec2): void {
    if (this.placementPress?.id === id) {
      this.updatePlacementAim(this.router.getPreviewMenuHit(screen) ? null : this.cursorPoint(screen));
      return;
    }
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
    const dt = drag.mode === "pluck" || drag.mode === "cut" ? Math.max(now - drag.lastTime, 1 / 120) : 0;
    drag.lastTime = now;
    if (drag.mode === "cut") {
      if (this.cutHeld && !drag.cutMade) drag.cutMade = this.router.bridgeController.evaluateFingerSlice(point, dt);
      return;
    }
    if (drag.mode === "move" && drag.anchor) {
      drag.anchor.sceneObject.getTransform().setWorldPosition(point.add(drag.offset));
    }
    this.router.routeDominantInput(point, point, drag.mode === "pinch", dt, false);
  }

  private release(id: number, screen: vec2): void {
    if (this.placementPress?.id === id) {
      const start = this.placementPress.start;
      this.placementPress = null;
      const point = this.router.getPreviewMenuHit(screen) ? null : this.cursorPoint(screen);
      this.updatePlacementAim(point);
      if (point && start.distance(point) <= 1.6) this.router.surfacePlacement.confirm();
      return;
    }
    if (this.menuPress?.id === id) {
      const action = this.router.getPreviewMenuHit(screen);
      if (this.menuPress.action === action) {
        const editing = this.router.surfacePlacement.active;
        this.router.activateMenuAction(action);
        if (editing !== this.router.surfacePlacement.active) {
          this.moveArmed = this.cutHeld = this.fretEnabled = false;
        }
      }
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
    } else if (drag.mode === "pluck" && drag.tap && getTime() - drag.pressedAt <= 0.30 && drag.unhookTarget &&
      this.router.findUnhookCandidate(point) === drag.unhookTarget) {
      this.router.bridgeController.tapBridgeToUnhook(drag.unhookTarget, point);
    }
  }

  private reset(): void {
    this.ensurePreviewPlane();
    this.drag = null;
    this.menuPress = null;
    this.placementPress = null;
    this.moveArmed = false;
    this.cutHeld = false;
    this.fretEnabled = false;
    this.setFretPoint(null);
    this.router.resetWorkspace(this.router.bootstrap.hasDemoAnchors());
  }
}
