// A translucent right hand that acts out gestures for the tutorial. It skins the Interaction Kit
// hand mesh to its rig and poses the finger bones directly, so no hand tracking is involved.
// The rig's own bone axes are never assumed: the palm frame and each joint's bending axis are
// measured from bone positions once the rig loads.
// It glows: the skin is additive, and a rim-lit shell of light follows every finger, with a
// brighter bead on the index tip that marks where the "pen" touches.
import { GlowBead, GlowTube } from "./TaffyGlow";

export type HandPose = {
  // Curl of index, middle, ring and pinky, 0 = straight, 1 = fist.
  fingers: [number, number, number, number];
  // 0 = thumb relaxed open, 1 = thumb tip on the index tip as in a pinch.
  thumb: number;
};

export const POSE_OPEN: HandPose = { fingers: [0.08, 0.1, 0.12, 0.14], thumb: 0 };
export const POSE_READY: HandPose = { fingers: [0.3, 0.38, 0.45, 0.5], thumb: 0.6 };
export const POSE_PINCH: HandPose = { fingers: [0.42, 0.5, 0.58, 0.64], thumb: 1 };
export const POSE_POINT: HandPose = { fingers: [0, 0.9, 0.95, 0.95], thumb: 0.7 };

export function blendPose(a: HandPose, b: HandPose, t: number): HandPose {
  const mix = (x: number, y: number) => x + (y - x) * t;
  return {
    fingers: [mix(a.fingers[0], b.fingers[0]), mix(a.fingers[1], b.fingers[1]),
      mix(a.fingers[2], b.fingers[2]), mix(a.fingers[3], b.fingers[3])],
    thumb: mix(a.thumb, b.thumb)
  };
}

const FINGERS = ["index", "mid", "ring", "pinky"];
// Flex of the knuckle, middle and end joints at full curl, in degrees.
const CURL_DEG = [70, 95, 65];
const DEG = Math.PI / 180;
const GHOST_ALPHA = 0.32;
const GHOST_COLOR = new vec3(0.55, 0.88, 1.0);
const AURA_ENERGY = 0.75;
// Shell radius from the palm to the fingertip, in centimetres at life size.
const AURA_PALM_CM = 1.25;
const AURA_TIP_CM = 0.85;
const TIP_BEAD_CM = 0.32;

// `axes` are hand-space bending axes expressed in the bone's own frame, one per degree of freedom.
type Bone = { transform: Transform; rest: quat; axes: vec3[] };
type ThumbSolution = { a: number; b: number; c: number };

export class TaffyGhostHand {
  private readonly holder: SceneObject;
  private rig: SceneObject | null = null;
  private pass: Pass | null = null;
  private fingerBones: Bone[][] = [];
  private thumbBones: Bone[] = [];
  private fingerTips: Transform[] = [];
  private thumbTip: Transform | null = null;
  private pinchThumb: ThumbSolution = { a: 0, b: 0, c: 0 };
  // Rest frame of the hand in holder space; the pose rotation maps it onto the requested frame.
  private restFrameInverse = quat.quatIdentity();
  private ready = false;
  private alpha = 0;
  private scale = 1;
  private wrist: Transform | null = null;
  // One shell per chain: the four fingers and the thumb, each from the wrist out to the tip.
  private readonly aura: GlowTube[] = [];
  private readonly tipBead: GlowBead;

  constructor(parent: SceneObject, rigPrefab: ObjectPrefab, meshPrefab: ObjectPrefab, private readonly material: Material,
    glowMaterial: Material) {
    this.holder = global.scene.createSceneObject("Ghost Hand");
    this.holder.setParent(parent);
    this.holder.enabled = false;
    for (let i = 0; i < 5; i++) this.aura.push(new GlowTube(parent, glowMaterial, 14, 8, 201));
    this.tipBead = new GlowBead(parent, glowMaterial, 203);
    rigPrefab.instantiateAsync(this.holder, rig => {
      this.rig = rig;
      meshPrefab.instantiateAsync(rig, mesh => this.onMesh(mesh), e => print(`[Tutorial] ghost mesh failed: ${e}`), () => {});
    }, e => print(`[Tutorial] ghost rig failed: ${e}`), () => {});
  }

  get isReady(): boolean {
    return this.ready;
  }

  setAlpha(alpha: number): void {
    this.alpha = alpha;
    if (this.pass) this.pass.baseColor = new vec4(GHOST_COLOR.x, GHOST_COLOR.y, GHOST_COLOR.z, alpha * GHOST_ALPHA);
    this.holder.enabled = this.ready && alpha > 0.01;
    if (!this.holder.enabled) {
      for (const tube of this.aura) tube.hide();
      this.tipBead.hide();
    }
  }

  // Poses the hand so its pinch point (or index tip, when `anchorIndex`) sits on `target`, with
  // the fingers running along `fingerDir` and the palm facing `palmDir`.
  place(pose: HandPose, target: vec3, fingerDir: vec3, palmDir: vec3, anchorIndex = false, scale = 1): void {
    if (!this.ready) return;
    this.applyPose(pose);
    const t = this.holder.getTransform();
    t.setWorldScale(vec3.one().uniformScale(scale));
    const goal = quat.lookAt(fingerDir.normalize(), palmDir.uniformScale(-1).normalize());
    t.setWorldRotation(goal.multiply(this.restFrameInverse));
    t.setWorldPosition(target);
    const anchor = anchorIndex ? this.fingerTips[0].getWorldPosition() : this.pinchPoint();
    t.setWorldPosition(target.add(target.sub(anchor)));
    this.scale = scale;
    this.drawAura();
  }

  destroy(): void {
    this.holder.destroy();
    for (const tube of this.aura) tube.destroy();
    this.tipBead.destroy();
  }

  private drawAura(): void {
    if (!this.wrist || this.alpha < 0.01) return;
    const wrist = this.wrist.getWorldPosition();
    const chains: vec3[][] = this.fingerBones.map((bones, i) =>
      [wrist, ...bones.map(b => b.transform.getWorldPosition()), this.fingerTips[i].getWorldPosition()]);
    chains.push([wrist, ...this.thumbBones.map(b => b.transform.getWorldPosition()), this.thumbTip!.getWorldPosition()]);
    const s = this.scale;
    const energy = this.alpha * AURA_ENERGY;
    chains.forEach((points, i) => {
      // Fuller across the palm, slimmer toward the tip; the thumb is a little thicker.
      const thumb = i === 4 ? 1.12 : 1;
      this.aura[i].set(points, u => s * thumb * (AURA_PALM_CM + (AURA_TIP_CM - AURA_PALM_CM) * Math.min(1, u * 1.4)),
        GHOST_COLOR, energy);
    });
    this.tipBead.set(this.fingerTips[0].getWorldPosition(), TIP_BEAD_CM * s, GHOST_COLOR, this.alpha * 1.2);
  }

  private pinchPoint(): vec3 {
    const index = this.fingerTips[0].getWorldPosition();
    return this.thumbTip ? index.add(this.thumbTip.getWorldPosition()).uniformScale(0.5) : index;
  }

  private onMesh(mesh: SceneObject): void {
    const rig = this.rig!;
    const visual = mesh.getComponent("Component.RenderMeshVisual");
    const skin = rig.getComponent("Component.Skin");
    if (!visual || !skin) {
      print("[Tutorial] ghost hand prefab is missing its mesh or skin");
      return;
    }
    visual.setSkin(skin);
    const clone = this.material.clone();
    visual.mainMaterial = clone;
    visual.setRenderOrder(200);
    this.pass = clone.mainPass;
    this.pass.blendMode = BlendMode.Add;
    mesh.enabled = true;

    const bone = (name: string): Bone | null => {
      const object = findByName(rig, name);
      if (!object) return null;
      const transform = object.getTransform();
      return { transform, rest: transform.getLocalRotation(), axes: [] };
    };
    for (const finger of FINGERS) {
      const joints = [bone(`${finger}-0`), bone(`${finger}-1`), bone(`${finger}-2`)];
      const tip = findByName(rig, `${finger}-3`);
      if (joints.some(j => !j) || !tip) {
        print(`[Tutorial] ghost hand rig has no ${finger} bones`);
        return;
      }
      this.fingerBones.push(joints as Bone[]);
      this.fingerTips.push(tip.getTransform());
    }
    const thumb = [bone("thumb-0"), bone("thumb-1"), bone("thumb-2")];
    const thumbTip = findByName(rig, "thumb-3");
    const wrist = findByName(rig, "wrist");
    if (thumb.some(j => !j) || !thumbTip || !wrist) {
      print("[Tutorial] ghost hand rig has no thumb or wrist");
      return;
    }
    this.thumbBones = thumb as Bone[];
    this.thumbTip = thumbTip.getTransform();
    this.wrist = wrist.getTransform();
    this.calibrate(wrist.getTransform());
    this.ready = true;
    this.setAlpha(this.alpha);
  }

  private calibrate(wrist: Transform): void {
    const t = this.holder.getTransform();
    t.setWorldPosition(vec3.zero());
    t.setWorldRotation(quat.quatIdentity());
    t.setWorldScale(vec3.one());

    const position = (b: Bone | Transform) => ("transform" in b ? b.transform : b).getWorldPosition();
    const along = position(this.fingerBones[1][0]).sub(wrist.getWorldPosition()).normalize();
    const across = position(this.fingerBones[0][0]).sub(position(this.fingerBones[3][0]));
    const side = across.sub(along.uniformScale(across.dot(along))).normalize();
    // Right hand: index-to-pinky crossed with the fingers points out of the palm.
    const palm = side.cross(along).normalize();
    this.restFrameInverse = quat.lookAt(along, palm.uniformScale(-1)).invert();

    // Fingers bend about the side-to-side axis; pick the sign that moves the tip into the palm.
    this.fingerBones.forEach((bones, i) => {
      const tip = this.fingerTips[i];
      for (const b of bones) b.axes = [toLocal(b, side)];
      const before = tip.getWorldPosition();
      this.flex(bones[1], [25 * DEG]);
      const inward = tip.getWorldPosition().sub(before).dot(palm) >= 0;
      bones[1].transform.setLocalRotation(bones[1].rest);
      if (!inward) for (const b of bones) b.axes = [b.axes[0].uniformScale(-1)];
    });

    // The thumb swings at its base about the hand's length and palm axes, then curls about its own side axis.
    const [base, middle, end] = this.thumbBones;
    const thumbDir = position(this.thumbTip!).sub(position(base)).normalize();
    const thumbSide = thumbDir.cross(palm).normalize();
    base.axes = [toLocal(base, along), toLocal(base, palm)];
    middle.axes = [toLocal(middle, thumbSide)];
    end.axes = [toLocal(end, thumbSide)];
    this.solvePinch();
  }

  // Searches thumb angles that bring the thumb tip onto the index tip of the pinch pose.
  private solvePinch(): void {
    this.applyFingers(POSE_PINCH.fingers);
    const index = this.fingerTips[0];
    let best: ThumbSolution = { a: 0, b: 0, c: 0 };
    let bestDistance = Infinity;
    const search = (centre: ThumbSolution, step: number, curlStep: number) => {
      const from = { ...centre };
      for (let a = from.a - step * 6; a <= from.a + step * 6; a += step) {
        for (let b = from.b - step * 6; b <= from.b + step * 6; b += step) {
          for (let c = from.c - curlStep * 3; c <= from.c + curlStep * 3 + 1e-3; c += curlStep) {
            this.applyThumb({ a, b, c });
            const distance = this.thumbTip!.getWorldPosition().distance(index.getWorldPosition());
            if (distance < bestDistance) {
              bestDistance = distance;
              best = { a, b, c };
            }
          }
        }
      }
    };
    search(best, 15, 1 / 3);
    search(best, 4, 0.1);
    search(best, 1, 0.03);
    this.pinchThumb = best;
    this.applyThumb({ a: 0, b: 0, c: 0 });
    print(`[Tutorial] ghost hand ready (pinch gap ${bestDistance.toFixed(1)} cm)`);
  }

  private applyPose(pose: HandPose): void {
    this.applyFingers(pose.fingers);
    const s = this.pinchThumb;
    this.applyThumb({ a: s.a * pose.thumb, b: s.b * pose.thumb, c: s.c * pose.thumb });
  }

  private applyFingers(curls: readonly number[]): void {
    this.fingerBones.forEach((bones, i) => {
      bones.forEach((bone, j) => this.flex(bone, [CURL_DEG[j] * curls[i] * DEG]));
    });
  }

  private applyThumb(s: ThumbSolution): void {
    const [base, middle, end] = this.thumbBones;
    this.flex(base, [s.a * DEG, s.b * DEG]);
    this.flex(middle, [35 * s.c * DEG]);
    this.flex(end, [55 * s.c * DEG]);
  }

  private flex(bone: Bone, angles: number[]): void {
    let rotation = bone.rest;
    angles.forEach((angle, i) => {
      rotation = rotation.multiply(quat.angleAxis(angle, bone.axes[i]));
    });
    bone.transform.setLocalRotation(rotation);
  }
}

// A world (holder-space) direction expressed in the bone's frame, so a local turn about it is a turn
// about that direction in the hand.
function toLocal(bone: Bone, direction: vec3): vec3 {
  return bone.transform.getWorldRotation().invert().multiplyVec3(direction).normalize();
}

function findByName(root: SceneObject, name: string): SceneObject | null {
  if (root.name === name) return root;
  for (let i = 0; i < root.getChildrenCount(); i++) {
    const found = findByName(root.getChild(i), name);
    if (found) return found;
  }
  return null;
}
