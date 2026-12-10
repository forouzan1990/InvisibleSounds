import { Gemini } from "RemoteServiceGateway.lspkg/HostedExternal/Gemini";
import { GoogleGenAITypes } from "RemoteServiceGateway.lspkg/HostedExternal/GoogleGenAITypes";
import {
  AvaliableApiTypes, RemoteServiceGatewayCredentials
} from "RemoteServiceGateway.lspkg/RemoteServiceGatewayCredentials";
import type { MaterialPreset } from "../Scripts/ModalSynthEngine";

const MATERIALS: MaterialPreset[] = ["WOOD", "GLASS", "METAL", "FABRIC", "PLASTIC"];
type CacheEntry = { position: vec3; material: MaterialPreset };
type Pending = { position: vec3; callbacks: ((material: MaterialPreset) => void)[] };

// Classifies the real surface at a world point from one camera frame, once per spot.
@component
export class MaterialDetector extends BaseScriptComponent {
  @input cameraObject!: SceneObject;
  @input model: string = "gemini-2.5-flash";
  @input @hint("Smaller side of the camera frame sent to the model, in pixels") imageSize: number = 384;
  @input @hint("Points closer than this reuse an earlier answer") cacheRadiusCm: number = 12;

  private cameraTexture: Texture | null = null;
  private deviceCamera: DeviceCamera | null = null;
  private pending: Pending | null = null;
  private encodeRequested = false;
  private readonly cache: CacheEntry[] = [];
  private ready = false;

  onAwake(): void {
    // Camera requests can't be created during onAwake.
    this.createEvent("OnStartEvent").bind(() => this.start());
  }

  get isReady(): boolean {
    return this.ready;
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
    if (!this.ready) return;
    if (this.pending) {
      if (this.pending.position.distance(position) < this.cacheRadiusCm && callback) {
        this.pending.callbacks.push(callback);
      }
      return;
    }
    this.pending = { position, callbacks: callback ? [callback] : [] };
    this.encodeRequested = true;
  }

  private start(): void {
    const token = RemoteServiceGatewayCredentials.getApiToken(AvaliableApiTypes.Google);
    if (!token || token.startsWith("[")) {
      print("[MaterialDetector] No Google token in RemoteServiceGatewayCredentials; detection is off.");
      return;
    }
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
      print("[MaterialDetector] Ready");
    } catch (error) {
      print(`[MaterialDetector] Camera unavailable: ${error}`);
    }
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
