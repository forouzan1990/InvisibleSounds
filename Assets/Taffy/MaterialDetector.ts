import { Gemini } from "RemoteServiceGateway.lspkg/HostedExternal/Gemini";
import { GoogleGenAITypes } from "RemoteServiceGateway.lspkg/HostedExternal/GoogleGenAITypes";
import {
  AvaliableApiTypes, RemoteServiceGatewayCredentials
} from "RemoteServiceGateway.lspkg/RemoteServiceGatewayCredentials";
import type { MaterialPreset } from "../Scripts/ModalSynthEngine";
import type { SurfacePatch } from "./TaffyGeometry";

const MATERIALS: MaterialPreset[] = ["WOOD", "GLASS", "METAL", "FABRIC", "PLASTIC"];
type CacheEntry = { position: vec3; material: MaterialPreset };
type Pending = { position: vec3; callbacks: ((material: MaterialPreset) => void)[] };

// A frozen camera frame plus where the surface around a point sits in it.
export type SurfaceAppearance = { texture: Texture | null; patch: SurfacePatch | null; color: vec3 | null };
type AppearanceEntry = { position: vec3; at: number; appearance: SurfaceAppearance };

const PATCH_PROBE_CM = 4;
const SAMPLE_INTERVAL_SEC = 0.35;
// Only reuse a frozen frame when the pinch is almost on the same spot — a wider reuse
// pulled wall/nearby texture onto the cone base.
const APPEARANCE_REUSE_CM = 2;
const APPEARANCE_MAX_AGE_SEC = 3;
const COLOR_WINDOW_PX = 9;
const NO_APPEARANCE: SurfaceAppearance = { texture: null, patch: null, color: null };

// The display is additive, so a surface colour becomes a light of the same hue — keep it close
// to the real sample so teal stays teal and yellow stays mustard, not neon.
export function surfaceLight(color: vec3): vec3 {
  const peak = Math.max(color.x, color.y, color.z);
  if (peak < 0.04) return new vec3(0.75, 0.78, 0.82);
  const full = color.uniformScale(1 / peak);
  const grey = (full.x + full.y + full.z) / 3;
  const saturated = vec3.lerp(new vec3(grey, grey, grey), full, 1.05);
  const clamp = (v: number) => Math.max(0, Math.min(1, v));
  const lit = new vec3(clamp(saturated.x), clamp(saturated.y), clamp(saturated.z));
  // Prefer the true hue over washing toward white.
  return vec3.lerp(new vec3(1, 1, 1), lit, 0.62);
}

// Samples how the real surface looks at a world point from the camera (on device, no network),
// and optionally classifies its material with Gemini once per spot when a Google token is set.
@component
export class MaterialDetector extends BaseScriptComponent {
  @input cameraObject!: SceneObject;
  @input model: string = "gemini-2.5-flash";
  @input @hint("Smaller side of the camera frame, in pixels") imageSize: number = 512;
  @input @hint("Points closer than this reuse an earlier answer") cacheRadiusCm: number = 12;

  private cameraTexture: Texture | null = null;
  private deviceCamera: DeviceCamera | null = null;
  private pending: Pending | null = null;
  private encodeRequested = false;
  private readonly cache: CacheEntry[] = [];
  private readonly appearances: AppearanceEntry[] = [];
  private lastSampleAt = -Infinity;
  private ready = false;
  private classifying = false;

  onAwake(): void {
    // Camera requests can't be created during onAwake.
    this.createEvent("OnStartEvent").bind(() => this.start());
  }

  get isReady(): boolean {
    return this.ready;
  }

  // Live device camera feed, used by surface ripples so the real surface can appear to move.
  get liveTexture(): Texture | null {
    return this.cameraTexture;
  }

  // Shader UV of a world point in the live camera (origin bottom-left). Null if off-screen.
  surfaceUV(world: vec3): vec2 | null {
    const point = this.imagePoint(world);
    return point ? new vec2(point.x, 1 - point.y) : null;
  }

  // True while a Gemini request is in flight.
  get isClassifying(): boolean {
    return this.classifying && this.pending !== null;
  }

  materialNear(position: vec3): MaterialPreset | null {
    let best: CacheEntry | null = null;
    let bestDistance = this.cacheRadiusCm;
    for (const entry of this.cache) {
      const distance = entry.position.distance(position);
      if (distance < bestDistance) {
        best = entry;
        bestDistance = distance;
      }
    }
    return best ? best.material : null;
  }

  // Calls back once with the material at `position`; cached spots answer immediately.
  detect(position: vec3, callback?: (material: MaterialPreset) => void): void {
    const known = this.materialNear(position);
    if (known) {
      callback?.(known);
      return;
    }
    if (!this.classifying) return;
    if (this.pending) {
      if (this.pending.position.distance(position) < this.cacheRadiusCm && callback) {
        this.pending.callbacks.push(callback);
      }
      return;
    }
    this.pending = { position, callbacks: callback ? [callback] : [] };
    this.encodeRequested = true;
  }

  // Throttled hover sampling, so the frame is frozen before the hand covers the surface.
  prefetchAppearance(position: vec3, normal: vec3): void {
    if (this.cachedAppearance(position)) return;
    if (getTime() - this.lastSampleAt < SAMPLE_INTERVAL_SEC) return;
    this.sampleAppearance(position, normal);
  }

  // Must be called from an UpdateEvent: copying the camera texture fails inside camera callbacks.
  appearanceAt(position: vec3, normal: vec3): SurfaceAppearance {
    return this.cachedAppearance(position) ?? this.sampleAppearance(position, normal);
  }

  private cachedAppearance(position: vec3): SurfaceAppearance | null {
    const now = getTime();
    for (let i = this.appearances.length - 1; i >= 0; i--) {
      const entry = this.appearances[i];
      if (now - entry.at > APPEARANCE_MAX_AGE_SEC) continue;
      if (entry.position.distance(position) < APPEARANCE_REUSE_CM) return entry.appearance;
    }
    return null;
  }

  private sampleAppearance(position: vec3, normal: vec3): SurfaceAppearance {
    this.lastSampleAt = getTime();
    if (!this.cameraTexture || !this.deviceCamera) return NO_APPEARANCE;
    const centre = this.imagePoint(position);
    if (!centre) return NO_APPEARANCE;

    let frozen: Texture;
    try {
      frozen = ProceduralTextureProvider.createFromTexture(this.cameraTexture);
    } catch (error) {
      print(`[MaterialDetector] Could not freeze the camera frame: ${error}`);
      return NO_APPEARANCE;
    }

    // Freeze the device-reference view used for this frame so later cone UVs stay
    // locked to the exact surface pixels, including perspective.
    const src = this.cameraObject.getTransform().getInvertedWorldTransform();
    const frozenView = mat4.fromColumns(src.column0, src.column1, src.column2, src.column3);
    const deviceCamera = this.deviceCamera;
    const projectFrozen = (world: vec3): vec2 | null => {
      let point = deviceCamera.project(frozenView.multiplyPoint(world));
      if (point.x > 1.5 || point.y > 1.5) {
        const resolution = deviceCamera.resolution;
        point = new vec2(point.x / resolution.x, point.y / resolution.y);
      }
      const inside = point.x >= 0 && point.x <= 1 && point.y >= 0 && point.y <= 1;
      return inside ? point : null;
    };

    const n = normal.normalize();
    const reference = Math.abs(n.y) < 0.9 ? vec3.up() : vec3.right();
    const e1 = n.cross(reference).normalize();
    const e2 = n.cross(e1);
    const toUV = (p: vec2) => new vec2(p.x, 1 - p.y);
    const c = toUV(centre);
    const p1 = projectFrozen(position.add(e1.uniformScale(PATCH_PROBE_CM)));
    const p2 = projectFrozen(position.add(e2.uniformScale(PATCH_PROBE_CM)));
    const patch: SurfacePatch = {
      centre: c, e1, e2,
      a1: p1 ? toUV(p1).sub(c).uniformScale(1 / PATCH_PROBE_CM) : new vec2(0, 0),
      a2: p2 ? toUV(p2).sub(c).uniformScale(1 / PATCH_PROBE_CM) : new vec2(0, 0),
      uvAt: (world) => {
        const point = projectFrozen(world);
        return point ? toUV(point) : null;
      }
    };

    const appearance: SurfaceAppearance = { texture: frozen, patch, color: this.averageColor(frozen, c) };
    this.appearances.push({ position, at: getTime(), appearance });
    if (this.appearances.length > 12) this.appearances.shift();
    return appearance;
  }

  private averageColor(texture: Texture, uv: vec2): vec3 | null {
    try {
      const provider = texture.control as ProceduralTextureProvider;
      const width = texture.getWidth();
      const height = texture.getHeight();
      const size = Math.min(COLOR_WINDOW_PX, width, height);
      const x = Math.max(0, Math.min(width - size, Math.round(uv.x * width - size / 2)));
      const y = Math.max(0, Math.min(height - size, Math.round(uv.y * height - size / 2)));
      const data = new Uint8Array(size * size * 4);
      provider.getPixels(x, y, size, size, data);
      let r = 0, g = 0, b = 0;
      for (let i = 0; i < data.length; i += 4) {
        r += data[i]; g += data[i + 1]; b += data[i + 2];
      }
      const count = size * size * 255;
      return new vec3(r / count, g / count, b / count);
    } catch (error) {
      print(`[MaterialDetector] Could not read surface colour: ${error}`);
      return null;
    }
  }

  private start(): void {
    try {
      const cameraModule = require("LensStudio:CameraModule") as CameraModule;
      const request = CameraModule.createCameraRequest();
      request.cameraId = CameraModule.CameraId.Default_Color;
      request.imageSmallerDimension = this.imageSize;
      this.cameraTexture = cameraModule.requestCamera(request);
      this.deviceCamera = global.deviceInfoSystem.getTrackingCameraForId(CameraModule.CameraId.Default_Color);
      const provider = this.cameraTexture.control as CameraTextureProvider;
      provider.onNewFrame.add(() => this.onFrame());
      this.ready = true;
    } catch (error) {
      print(`[MaterialDetector] Camera unavailable: ${error}`);
      return;
    }
    const token = RemoteServiceGatewayCredentials.getApiToken(AvaliableApiTypes.Google);
    this.classifying = !!token && !token.startsWith("[");
    print(`[MaterialDetector] Ready (surface sampling on, Gemini ${this.classifying ? "on" : "off: no Google token"})`);
  }

  private onFrame(): void {
    if (!this.encodeRequested || !this.pending || !this.cameraTexture) return;
    this.encodeRequested = false;
    const pending = this.pending;
    const point = this.imagePoint(pending.position);
    if (!point) {
      print("[MaterialDetector] Surface point is outside the camera view.");
      this.pending = null;
      return;
    }
    Base64.encodeTextureAsync(
      this.cameraTexture,
      image => this.classify(image, point, pending),
      () => {
        print("[MaterialDetector] Could not encode the camera frame.");
        this.pending = null;
      },
      CompressionQuality.IntermediateQuality,
      EncodingType.Jpg
    );
  }

  // Normalized [0..1] image coordinates of a world point, origin top-left.
  private imagePoint(world: vec3): vec2 | null {
    if (!this.deviceCamera) return null;
    const local = this.cameraObject.getTransform().getInvertedWorldTransform().multiplyPoint(world);
    let point = this.deviceCamera.project(local);
    if (point.x > 1.5 || point.y > 1.5) {
      const resolution = this.deviceCamera.resolution;
      point = new vec2(point.x / resolution.x, point.y / resolution.y);
    }
    const inside = point.x >= 0 && point.x <= 1 && point.y >= 0 && point.y <= 1;
    return inside ? point : null;
  }

  private classify(image: string, point: vec2, pending: Pending): void {
    // Gemini reads points as [y, x] on a 0-1000 scale.
    const y = Math.round(point.y * 1000);
    const x = Math.round(point.x * 1000);
    const request: GoogleGenAITypes.Gemini.Models.GenerateContentRequest = {
      model: this.model,
      type: "generateContent",
      body: {
        contents: [{
          role: "user",
          parts: [
            { inlineData: { mimeType: "image/jpeg", data: image } },
            {
              text: `This frame is from smart glasses. Look at the surface at point [${y}, ${x}] ` +
                `(y, x on a 0-1000 scale). Which material is it made of, judged by how it would ` +
                `sound if tapped? Answer with one of: ${MATERIALS.join(", ")}.`
            }
          ]
        }],
        generationConfig: {
          temperature: 0,
          responseMimeType: "application/json",
          responseSchema: {
            type: "OBJECT",
            properties: { material: { type: "STRING", enum: MATERIALS } },
            required: ["material"]
          },
          thinkingConfig: { thinkingBudget: 0 }
        }
      }
    };

    const sentAt = getTime();
    Gemini.models(request)
      .then(response => {
        const text = response.candidates?.[0]?.content?.parts?.[0]?.text ?? "";
        const material = (JSON.parse(text).material ?? "") as MaterialPreset;
        if (MATERIALS.indexOf(material) < 0) throw new Error(`unexpected answer: ${text}`);
        print(`[MaterialDetector] ${material} in ${(getTime() - sentAt).toFixed(2)} s`);
        this.cache.push({ position: pending.position, material });
        pending.callbacks.forEach(callback => callback(material));
      })
      .catch(error => print(`[MaterialDetector] Detection failed: ${error}`))
      .then(() => {
        if (this.pending === pending) this.pending = null;
      });
  }
}
