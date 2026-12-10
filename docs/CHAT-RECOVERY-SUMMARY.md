# Invisible Sound: Elastic Vertex Strings — Recovered Chat Summary

**Archive status.** This document preserves the original design and the state of the recovery. The feature-complete MVP now compiles and passed scripted P9 Preview verification. Current setup, controls, measurements, and pending physical validation are in the [README](../README.md).

**Purpose:** handoff context for Cursor · **Recovered:** 2026-12-03
**Source:** the 159-page browser chat export `Invisible Sound Guide.pdf`
**Why it exists:** near the end of that chat the assistant lost its context, failed the last build request, and shipped an incomplete zip that drifted to the wrong platform. This document reconstructs the whole thread so Cursor can lead the project without guessing.

---

## 0. Original recovery workflow

1. Put this file in the repo (for example `docs/CHAT-RECOVERY-SUMMARY.md`) and reference it in Cursor with `@docs/CHAT-RECOVERY-SUMMARY.md`.
2. Paste `CURSOR-MASTER-PROMPT.md` as the first message of the Cursor chat.
3. Sections 3–9 are the **canonical spec** (what to build, with every agreed number).
4. Section 10 is the **history** (why the design looks like this).
5. Sections 11–13 list **what is missing** and **what still needs a decision**.

---

## 1. The project in one paragraph

**Invisible Sound: Elastic Vertex Strings** is an AR spatial instrument for **Snap Spectacles (SPECS)**. Everyday objects around the user (wooden table, glass, metal spoon, plastic ball…) become anchored "sound objects". The user pinches an anchor on one object and drags a glowing elastic string to an anchor on another object. The string latches and becomes a **persistent, playable string** (a "tension bridge") between two real objects. Moving the objects changes the string's length and tension, and therefore its pitch. The string can be plucked with a finger, fretted and strummed like a guitar, and poking one object sends a visible energy pulse along the string that makes the other object sound after a physical delay. Sounds are never samples: they are synthesized in real time (24 kHz PCM) from material physics, then kept consonant and "humanized" so the result is never harsh or boring. Recorded taps form 16-step loops, so a handful of objects can generate a piece of music.

**Origin:** the user's research into "invisible sound" — psychoacoustics (missing fundamental / phantom bass, binaural beats, HRTF spatial audio, Shepard tones) and ambient/generative music. This AR instrument is the practical application of that research.

---

## 2. Status at recovery

| Area | Status |
|---|---|
| Design and spec (core) | Complete in the chat: physics, audio, visual language, gestures, architecture, tests |
| Design and spec (Upgrade Module) | Complete as a spec: PLASTIC preset, guitar mode, three cut gestures |
| Code | 5 TypeScript files, **pre-upgrade** versions. Recovered from the PDF text and included in this bundle under `Assets/Scripts/` — parsed and type-checked offline, **never compiled in Lens Studio** |
| Docs | 5 markdown docs + 1 Cursor rule + 2 master prompts. Recovered and included under `docs/`, `.cursor/rules/` and `prompts/` |
| Illustrations | 3 explainers redrawn at 3200 × 1800 in `illustrations/`; the PDF copies (≤ 652 × 366) are kept in `illustrations/recovered_lowres/` |
| Upgrade Module code | **Never produced.** The assistant failed ("Something went wrong"), then lost context |
| Last zip | Incomplete and **wrong direction** (WebXR / Three.js / GLSL / `STONE`) — see §4.2 |
| Build / tests | **Nothing has ever been compiled or run** in Lens Studio. No LEAF test has run |

At recovery, the bundle contained the specification and recovered code. The current repository includes the implemented Lens Studio project.

---

## 3. The experience in plain words (full interaction loop)

1. **Discover (0–1 s):** small breathing cyan dots appear on real objects (up to 4 per object). No text, no menus.
2. **Pinch (1–2 s):** bringing thumb + index within 8 cm of a dot makes it swell and turn teal ("pinch here").
3. **Bridge (2–3 s):** pinch the dot and pull. A dotted arc follows the hand toward the nearest dot on another object. Within 3 cm the target shows an amber docking ring. Release → the string latches with a short metallic click.
4. **Play the string:** swipe a fingertip across it to pluck; or fret with the non-dominant hand and strum with the dominant hand (guitar mode); wiggling the fretting pinch gives vibrato.
5. **Play the objects:** poke an object's dot → it sounds with its material voice (wood = warm thump with phantom sub-bass, glass = chime, metal = bright ring, fabric = soft thud, plastic = marimba/kalimba pop). The poke also launches an amber bead along every string attached to that object; when the bead arrives, the other object sounds (sympathetic resonance).
6. **Loop:** turning the non-dominant palm up shows three orbs — **Loop** (record/play taps into a 16-step bar), **Mood** (Pentatonic / Lydian / Dorian), **Clear**.
7. **Cut a string:** slice through it fast with a finger (scissors gesture), or pull the objects apart until it snaps, or double-pinch an anchor to unhook all its strings.

The user's original one-pager described the lifecycle as **Look → Pinch & Drag → Pluck → Poke + Palm Menu → Release**.

---

## 4. Platform and toolchain

### 4.1 Authoritative (stated by the user)

| Item | Value |
|---|---|
| Device | **SPECS** (Snap Spectacles): open-ear spatial speakers, 6-microphone array, stereo hand tracking, world mesh / spatial anchors |
| Engine | **Lens Studio v5.25.1** |
| Interaction SDK | **Spectacles Interaction Kit (SIK) 4.0.0+** |
| Agent tooling | **Cursor** (coding agent) + **CLAD MCP** (drives Lens Studio: scene, assets, compiler) + **LEAF** (automated test scenarios) |
| Optional, later | **Snap Cloud** (Supabase plugin, alpha) for room presets / multi-user jam — only after the core runs at target FPS |

### 4.2 Drift warning — do not follow the last zip

After the context loss, the assistant produced a "SpatialGuitarWeb" bundle describing **WebXR + Three.js + custom GLSL string shaders**, an "XR semantic surface labels" mapper, a `STONE` material, and prompts named `01_webxr_threejs_integration_prompt.md`, `02_custom_glsl_string_shader_prompt.md`, `03_browser_audio_tester_prompt.md`.

None of that was requested by the user or supported by the earlier design. Treat it as **unverified drift**. The user's stated target is SPECS / Lens Studio. If a browser or WebXR prototype is wanted, it is a separate track and must be confirmed by the user first.

---

## 5. Non-negotiable runtime constraints (thermal / CPU on SPECS)

- PCM audio at **24,000 Hz**, written through **one** `AudioOutputProvider` (`enqueueAudioFrame`) on one Audio Output asset `ProceduralAudioOutput`.
- **Maximum 6** concurrent modal voices; 40 ms crossfade when stealing a voice.
- **No** `SceneObject` instantiate/destroy inside `UpdateEvent` — pre-allocated pools only.
- **No** continuous per-frame ML inference. Material tagging, if ever added, happens only during a scan.
- No oscillator partial above **6.5 kHz**; master limiter `tanh(mix × 0.65)`; continuous RMS below **−12 dBFS**.
- Strict DAG, zero circular imports: `Bootstrap → SpatialHandRouter → TensionBridgeController → ModalSynthEngine / BridgeVisualizer`.
- No Node.js modules, no Web Audio API, no Three.js inside Lens Studio scripts.

---

## 6. Canonical spec

### 6.1 Physics kernel — `TensionBridgeController.ts`

**Data**

- `AnchorNode { id, objectId, sceneObject, stiffness K, linearDensity μ, damping ζ, baseFreq f₁, isLooping, loopPhase }`
- `BridgeLink { id, anchorA, anchorB, restLength L₀, stiffnessAB, linearDensityAB, dampingAB, currentLength, strain, tension, quantizedFreq, pluckEnvelope, activePulses[] }`
- `SympatheticPulse { id, bridgeId, fromAnchorId, toAnchorId, progress 0..1, duration τ_d, transmittedGain }`
- `ModalAudioDelegate { onBridgePlucked(bridgeId, freqHz, velocity, worldPos), onSympatheticStrike(anchor, gain, worldPos), onBridgeLatched(bridge, worldPos), onBridgeSnapped(bridgeId, worldPos) }`

**Inspector inputs (defaults)**

| Input | Default |
|---|---|
| `baseTension` T₀ | 12.0 N |
| `betaStiffening` β | 2.4 |
| `maxStrain` ε_max | 1.75 |
| `latchRadius` | 0.03 m |
| `harmonicSnapAlpha` α | 0.85 |
| `couplingEfficiency` η | 0.72 |

**Per frame, for each bridge**

1. `L(t) = |p_B(t) − p_A(t)|`
2. `ε = max(0, (L − L₀) / L₀)` — a slack string stays at baseline tension.
3. If `ε > maxStrain` → emit `onBridgeSnapped(id)` and delete the bridge.
4. `K_AB = K_A·K_B / (K_A + K_B)`, `μ_AB = (μ_A + μ_B)/2`, `ζ_AB = (ζ_A + ζ_B)/2`
5. `T_AB = T₀ + K_AB·(e^{β·ε} − 1)`
6. `f₁,AB = (1 / 2L)·√(T_AB / μ_AB)`
7. Harmonic gravity: `f_play = (1 − α)·f₁,AB + α·(f_root · r_k)`, where `r_k` is the nearest ratio of the active scale; clamp to **110–880 Hz**.
8. `pluckEnvelope` decays at 1.8 per second. Pulses advance by `dt / τ_d`; on arrival emit `onSympatheticStrike`.

**Latching**

- `findDockCandidate(sourceAnchorId, dragWorldPos, searchRadius = 0.35)` → nearest anchor on a **different** object.
- `tryLatchBridge(anchorAId, releaseWorldPos)` → creates the bridge if the release point is within `latchRadius`; prevents duplicates in both directions; `L₀ = max(0.03, distance at latch)`.

**Pluck detection** — `evaluateFingerPluck(fingerWorldPos, dt)`

- finger speed > **0.16 m/s**
- point-to-segment distance ≤ **0.022 m** (finger entering the cylinder)
- debounce while `pluckEnvelope > 0.75`
- velocity `= min(1, (speed − 0.15) / 1.35)`

**Sympathetic pulse** — `notifyObjectPoked(anchorId, velocity)` for every bridge attached to the poked anchor

- `c_wave = √(T_AB / μ_AB)`
- `τ_d = clamp(L / c_wave, 0.03, 1.2)` seconds
- `A_B = v₀ · η · e^{−ζ_AB·τ_d} · (0.35 + 0.65·min(1, T_AB / (3·T₀)))`

**Scale ratios**

| Scale | Ratios |
|---|---|
| Pentatonic | 1, 9/8, 5/4, 3/2, 5/3, 2, 9/4, 5/2, 3 |
| Lydian | 1, 9/8, 5/4, 45/32, 3/2, 5/3, 15/8, 2, 9/4 |
| Dorian | 1, 9/8, 6/5, 4/3, 3/2, 5/3, 9/5, 2, 9/4 |

### 6.2 Materials

| Preset | K (N/m) | μ (kg/m) | ζ | Partial ratios | Amplitudes | Decay rates | Character |
|---|---|---|---|---|---|---|---|
| WOOD | 180 | 0.028 | 11.0 | 1.00, 2.76, 5.40 | 0.65, 0.25, 0.10 | 11, 22, 38 | warm hollow knock / marimba |
| GLASS | 420 | 0.012 | 2.6 | 1.00, 2.32, 4.18 | 0.55, 0.32, 0.18 | 2.6, 4.1, 6.8 | long crystalline chime |
| METAL | 510 | 0.015 | 2.1 | 1.00, 2.00, 3.41 | 0.50, 0.35, 0.22 | 2.1, 3.0, 4.8 | bright metallic sustain |
| FABRIC | 65 | 0.035 | 18.0 | 1.00, 1.50, 2.10 | 0.80, 0.15, 0.05 | 18, 32, 45 | muted soft thud |
| **PLASTIC** (Upgrade Module) | 290 | 0.016 | 6.2 | 1.00, 1.85, 3.12 | *not specified* | *not specified* | hollow, bouncy "marimba-meets-kalimba" |

`STONE` appeared only in the drifted last zip and has no spec. Ignore it unless the user defines it.

### 6.3 Audio engine — `ModalSynthEngine.ts`

**Inputs:** `audioOutputAsset`, `audioComponent`, `sampleRate = 24000`, `rootFrequency = 110 Hz (A2)`, `harmonicSnapAlpha = 0.85`, `bpm = 96`, `enableAmbientBed = true`.

**Public API:** `triggerNote(rawFreq, velocity, material = "GLASS", isPercussive = false, recordToLoop = true) → quantizedFreq`, `toggleLoopRecording()`, `cycleScaleMood()`, `clearAllLoops()`, `getActiveVoiceCount()`, `quantizeToScale(rawFreq)`.

**Per voice**

- 3 sine partials: `amp_m = a_m · v · w_m(v)` with `w₀ = 1`, `w₁,₂ = 0.4 + 0.6v`; `freq_m = min(6500, f_play · r_m)`; envelope `e^{−ζ_m·t}`.
- Anti-fatigue one-pole low-pass: `f_c(v) = 900 + 5600·v²` Hz (900 Hz soft → 6500 Hz hard); `RC = 1/(2π f_c)`; `α_LP = Δt / (RC + Δt)`; `y[n] = y[n−1] + α_LP·(x[n] − y[n−1])`.
- Phantom sub-bass (only when `isPercussive`): pitch-dropping punch `f(t) = 110 + 45·e^{−35t}` Hz; stack `sin φ + 0.55·sin 1.5φ + 0.30·sin 2φ` (= 110 + 165 + 220 Hz → perceived **55 Hz**); envelope starts at `0.85·v` and decays `×0.9982` per sample.
- A voice ends when `ζ₀·t > 7.6` and `bassEnv < 0.002`. Stealing the oldest voice uses a 40 ms (960-sample) fade.
- Quantizer: clamp raw to 55–1760 Hz, search 4 octaves of the active scale around `rootFrequency`, blend with α.

**Master**

- Ambient binaural bed: left = `rootFrequency`, right = `rootFrequency + 4 Hz` (4 Hz theta pulse); gain `0.045 + 0.035·E` (≈ −24 dBFS idle); each strike adds `0.35·v` to `E` (clamped to 1); `E ×= 0.99992` per sample.
- Output: `tanh(mix × 0.65)`.

**Loop humanizer**

- 16 sixteenth-note steps; `samplesPerSixteenth = floor((60 / bpm / 4) · 24000)` (= 3750 at 96 BPM).
- Per-step timing jitter ±6 ms (uniform ±144 samples).
- Playback probability 85 % (15 % ghost/drop).
- Velocity × U(0.92, 1.08).
- 12 % chance of a fifth ornament (×1.5).
- Loop events are recorded at the current step with `probability 0.85`.

### 6.4 Visual language — `BridgeVisualizer.ts` + `VISUAL-SPEC.md`

**Palette (unlit emissive)**

| Color | Alpha | Meaning |
|---|---|---|
| `#00F0FF` cyan | 0.85 | idle / relaxed |
| `#2EE59D` teal | 0.92 | pinch halo, harmonic sweet spot, loop spark, fret dots |
| `#FFB347` amber | 1.00 | docking ring, traveling impulse beads, Dorian mood |
| `#FF9F1C` coral amber | 0.96 | high tension / about to snap, Clear orb |
| `#FF4D6D` | — | loop recording |
| `#B388FF` | — | Lydian mood |

**Hard rule:** no floating 2D text, no rectangular HUD, no opaque backgrounds. Everything is 3D geometry anchored to objects or hands.

| Element | Spec |
|---|---|
| Anchor dot | 0.008 m sphere, breathing ±15 % at 3 rad/s, max 4 per object |
| Pinch halo | pinch midpoint within 0.08 m → dot grows to 0.022 m, turns teal |
| Drag preview | 10 beads (0.004 m) on a quadratic Bezier `p₀ → mid + [0, 0.025, 0] → hand`; snaps onto Object B's anchor within 0.03 m |
| Dock ring | 0.026 m, pulsing amber (12 rad/s) |
| Strand | 14 pooled segments per bridge, up to 8 bridges; catenary sag `0.035·(1 − normStrain)`; thickness 0.0032 → 0.0021 m; color lerp cyan → teal (0–50 % strain) → coral (50–100 %) |
| Pluck ripple | standing wave (1st + 2nd harmonic), amplitude `0.012 m · pluckEnvelope`, about 0.55 s decay |
| Impulse bead | 0.009 m amber, travels A → B over exactly `τ_d` |
| Loop spark | 0.005 m teal, orbit radius 0.022 m, one revolution per 16-step bar |
| Palm menu | hidden by default; shown when `dot(palmNormal, toCamera) > 0.75`; 3 orbs Ø 0.018 m, 0.045 m apart, 0.035 m above the palm; poke radius 0.02 m; 0.4 s cooldown |
| Pools | 10 preview dots, 8 × 14 strand segments, 24 beads |

### 6.5 Gestures

| Gesture | Hand | Rule | Result |
|---|---|---|---|
| Proximity halo | dominant | thumb–index midpoint < 0.08 m from an anchor | halo |
| Start drag | dominant | pinch begins within 0.045 m of an anchor | Bezier preview |
| Latch | dominant | release pinch within 0.03 m of another object's anchor | bridge created + metallic click |
| Pluck | dominant | index tip crosses the string, speed > 0.16 m/s, within 0.022 m | note at `quantizedFreq` |
| Poke | dominant | index tip within 0.025 m of an anchor, 0.28 s debounce, velocity 0.8 | object voice + sympathetic pulses (v₀ = 0.85) |
| **Fret** (Upgrade) | non-dominant | pinch midpoint projected on the string, `u ∈ [0.05, 0.85]`, within 0.025 m | `f_fret = quantizeToScale(f₁,AB / (1 − u))` |
| **Vibrato** (Upgrade) | non-dominant | wiggle the fretting pinch perpendicular to the string | tension modulation |
| **Strum** (Upgrade) | dominant | sweep across several strings; per-bridge 120 ms debounce, no global lockout | chord |
| **Slice / cut** (Upgrade) | dominant | fingertip crosses the string within 0.015 m at perpendicular speed > 0.85 m/s | bridge removed + muted recoil pluck |
| Over-stretch snap | — | strain > 1.75 | bridge snaps (already in the core) |
| **Double-pinch unhook** (Upgrade) | dominant | two pinches within 0.30 s on the same anchor | all bridges on that anchor removed |
| Palm menu | non-dominant | palm faces the camera (dot > 0.75) | 3 orbs |

Fret dots (Upgrade): 3 teal markers at `u ∈ {0.25, 0.333, 0.50}` whenever the fretting hand is within 0.08 m of the bridge.

### 6.6 Multi-object web (Upgrade Module)

Any number of objects can be chained (Table → Glass → Plastic ball). Intended registers:

| String | Register |
|---|---|
| Wood ↔ Glass | 110–220 Hz (bass / low-mid) |
| Glass ↔ Plastic | 330–660 Hz (lead / melody) |
| Plastic ↔ Wood | 220–440 Hz (rhythmic mid) |

One poke on wood sends pulses down every attached string. Different `τ_d` per string produce an automatic 3-note arpeggio from a single tap.

### 6.7 Event routing — `AcousticEnsembleBootstrap.ts` (implements `ModalAudioDelegate`)

| Event | Call |
|---|---|
| `onBridgePlucked` | `triggerNote(freqHz, velocity, "GLASS", false, true)`; mark both anchors `isLooping` |
| `onSympatheticStrike` | `triggerNote(anchor.baseFreq, gain, anchorMaterial, isPercussive = WOOD or FABRIC, false)` |
| `onBridgeLatched` | `triggerNote(bridge.quantizedFreq, 0.45, "METAL", false, false)` |
| `onBridgeSnapped` | `triggerNote(rootFrequency, 0.6, "WOOD", true, false)` |

**Demo anchors** (Preview / LEAF / first run): `anchor_wood` ("Table_Wood", WOOD, 110 Hz) and `anchor_glass` ("Glass_Cup", GLASS, 330 Hz), 0.45 m in front of the camera, ±0.12 m sideways, 0.14 m below camera height. Public helper: `registerPhysicalAnchor(id, objectId, worldPos, material, baseFreq)`. Bar phase = `(60 / bpm) · 4` seconds.

---

## 7. Architecture, scene and assets

**Repo layout (from the chat's diagram)**

```text
/project-root
├── .cursor/rules/lens-studio-specs.mdc   # compiler / API / thermal guardrails
├── docs/
│   ├── PROJECT-HANDOFF.md                # architecture, math, 3-second UI rules
│   ├── FILE-MANIFEST.md                  # file ownership + dependency DAG
│   └── LEAF-TEST-PLAN.md                 # automated scenarios + assertions
└── Assets/Scripts/
    ├── ModalSynthEngine.ts
    ├── TensionBridgeController.ts
    ├── BridgeVisualizer.ts
    ├── SpatialHandRouter.ts
    └── AcousticEnsembleBootstrap.ts
```

Later additions agreed in the chat: `docs/VISUAL-SPEC.md`, `docs/AUDIO-DSP-SPEC.md`.

**Scene hierarchy**

```text
AcousticEnsembleRoot            (AcousticEnsembleBootstrap.ts)
├── ModalAudioEngine            (AudioComponent + ModalSynthEngine.ts → ProceduralAudioOutput)
├── BridgeSystem                (TensionBridgeController.ts + BridgeVisualizer.ts)
├── HandInteractionSystem      (SpatialHandRouter.ts)
└── PalmMicroMenu              (Orb_Loop, Orb_Mood, Orb_Clear)
```

**Assets**

- `Assets/Audio/ProceduralAudioOutput` (Audio Output asset)
- `Assets/Prefabs/{AnchorDotPrefab, StrandSegPrefab, PulseBeadPrefab}`
- Materials `Mat_Anchor`, `Mat_Strand`, `Mat_Bead` (unlit emissive, `baseColor` vec4)

**Ownership rules**

- `ModalSynthEngine` owns all DSP, PCM writing and sequencing (one `AudioOutputProvider` only).
- `TensionBridgeController` owns all physics and emits events.
- `BridgeVisualizer` is read-only visual; it never mutates physics.
- `SpatialHandRouter` owns hand input.
- `AcousticEnsembleBootstrap` wires everything and spawns anchors.

---

## 8. Verification (LEAF)

| ID | Scenario | Assertion |
|---|---|---|
| L1 | anchors `anchor_wood [0,0,−0.5]`, `anchor_glass [0.2,0,−0.5]`; pinch center to `[0.04,0,−0.5]`; drag, release at `[0.19,0,−0.5]` | halo scale > 0.012; `getBridges().length === 1` |
| L2 | move `anchor_glass` x from 0.20 to 0.35 | `quantizedFreq` rises monotonically and stays within 15 cents of a PENTATONIC ratio |
| L3 | `notifyObjectPoked("anchor_wood", 0.85)`, advance `τ_d + 0.02 s` | `onSympatheticStrike` fired on `anchor_glass`; `getActiveVoiceCount() ≥ 1` |
| L4 | 20 rapid plucks within 0.5 s | `getActiveVoiceCount() ≤ 6` on every frame; 0 console errors |
| UI-1 | hand within 0.07 m → drag → release within 0.03 m | halo, dotted guide, latch, strain color |
| AU-1 | 20 rapid plucks while varying L | ≤ 6 voices, RMS < −12 dBFS, fundamentals within 15 cents of the scale |
| B1 | latch, then translate B by +0.15 m | 1 bridge; `f₁,AB` increases and stays within 5 % of the target ratio |
| B2 | poke A at velocity 0.8 | pulse spawns; B emits audio at `τ_d ± 15 ms` |

New tests are needed for the Upgrade Module: fret at `u = 0.5` gives exactly 2× the open pitch; strum across 3 strings; slice cut; double-pinch unhook.

---

## 9. Working method for Cursor (anti-spiral protocol)

1. **No guessing APIs.** Inspect the installed SIK / Lens Studio types and the live scene through CLAD MCP before writing code.
2. **Stop the line.** One gate at a time. After every change run the compile / diagnostic check. On error: revert cleanly, find the root cause, fix, re-verify 0 errors. Never stack workarounds.
3. **No fake completion.** A gate is done only with pasted evidence: scene tree dump, bound `@input` list, zero-error compile log, LEAF output.
4. **Immutable core engines.** Do not alter the physics or DSP math unless a compiler error forces a type-signature change.
5. **Gates.** 0 environment / API discovery → 1 assets and scene scaffolding → 2 glue scripts → 3 LEAF L1–L4 → 4 cleanup and handoff. Add Gate 5 for the Upgrade Module.

---

## 10. Conversation timeline (22 user turns)

| # | User asked | Outcome / decision |
|---|---|---|
| 1 | Research "invisible sound" | Ultrasound / infrasound, invisible speakers, psychoacoustics: HRTF, missing fundamental, binaural beats, Shepard tone |
| 2 | Build an AR project where objects become instruments (spoon on table, glass taps, loops); target SPECS, Lens Studio v5.25.1, CLAD, LEAF, Snap Cloud if needed | Four systems: sensing, procedural audio, generative loop sequencer, agentic build/test. World-anchored zones, hybrid mic + hand impact detection, phantom bass, spatial loops, binaural bed, Euclidean sequencer, pentatonic / Dorian |
| 3 | "Aren't we missing ML training?" + objects stretchable by pinch/taps, each with an authentic sound; attached the first one-pager "Elastic Vertex Strings" | No custom training. Zero-training world mesh is the core; pretrained SnapML only during Scan for material auto-tuning; custom ML only for niche objects. Avoid per-frame ML (thermal). Phases 1–3 |
| 4 | Two-object tension bridge math + interaction states | Full math, state machine, data model, per-frame loop, LEAF B1 / B2 |
| 5 | A UI graspable in the first seconds; sound never annoying or boring | 3-second affordance UI, diegetic visuals, palm menu, five anti-fatigue guardrails, LEAF UI-1 / AU-1 |
| 6 | TypeScript for `BridgeVisualizer.ts` + `TensionBridgeController.ts` | Both files written |
| 7 | `ModalSynthEngine.ts` | Written (24 kHz PCM, phantom bass, anti-fatigue filter, humanizer) |
| 8 | Pack the research and create the prompt for CLAD / Cursor; be explicit | Repo layout, `.cursor` rule, `FILE-MANIFEST.md`, `LEAF-TEST-PLAN.md`, Master CLAD prompt (4 phases) |
| 9 | Be even more explicit, fully visual; no spirals, no fake "done", no building on errors | `VISUAL-SPEC.md` + Anti-Spiral Master Prompt (Gates 0–4) |
| 10 | Ready-to-save `PROJECT-HANDOFF.md` | Written |
| 11 | "we can't have explainer illustrations?" | Illustration 1: 3-step storyboard |
| 12 | More illustrations + explain how the sounds are generated | Illustrations 2 (architecture and DSP flow) and 3 (interaction and UI details); plain-language sound explanation |
| 13 | The two glue scripts | `AcousticEnsembleBootstrap.ts`, `SpatialHandRouter.ts` |
| 14 | `AUDIO-DSP-SPEC.md` | Written |
| 15 | "Can you produce the sounds so I can test before the build?" | Browser audition synth (interactive; not preserved in the export) |
| 16 | "How do I cancel a string? What about a plastic ball? The string is our new instrument — play it like a guitar chord" | Three cancel gestures, multi-object web, PLASTIC preset, two-hand guitar mode, Upgrade Module rules |
| 17 | "Over-stretch break should exist already; add a scissors gesture for a quick trigger and reaction; update all docs; pack everything incl. images in a zip" | Assistant failed twice ("Something went wrong"); request not fulfilled |
| 18 | "What is the issue?" | Assistant said it was waiting for a choice between two options |
| 19 | "Update all files in a holding folder and add all images" | Partial: 3 TS files, `GuitarWebArchitecture.svg`, `holding_folder_bundle.md` (contents not in the export) |
| 20 | "Zip all files, prompts, md files and illustrations" | `SpatialGuitarWeb_ProjectBundle.zip` — incomplete, drifted to WebXR / Three.js / GLSL / `STONE` |
| 21 | "Files are missing, even the Cursor prompt and all images — are you aware of the whole conversation?" | Assistant admitted it only saw the last few messages and asked the user to re-share |
| 22 | (this request) Recover a summary of the chat to lead Cursor | This document |

Ideas from the early turns that were **not** carried into the final code (still open): microphone impact detection, true 3D spatialization per object, world-mesh anchoring, Snap Cloud persistence, SnapML material auto-tuning, Euclidean rhythm generation.

---

## 11. Artifact inventory — what can be recovered from the PDF

| Artifact | State in the chat | Recoverable from the PDF? |
|---|---|---|
| `TensionBridgeController.ts` (pre-upgrade) | full code | Yes — pages 41–52 |
| `BridgeVisualizer.ts` | full code | Yes — pages 52–63 |
| `ModalSynthEngine.ts` (pre-upgrade) | full code | Yes — pages 66–79 |
| `AcousticEnsembleBootstrap.ts` | full code | Yes — pages 117–124 |
| `SpatialHandRouter.ts` (pre-upgrade) | full code | Yes — pages 124–135 |
| `PROJECT-HANDOFF.md` | full text | Yes — pages 102–107 |
| `VISUAL-SPEC.md` | full text | Yes — pages 93–96 |
| `FILE-MANIFEST.md` | full text | Yes — pages 85–87 |
| `LEAF-TEST-PLAN.md` | full text | Yes — pages 87–88 |
| `AUDIO-DSP-SPEC.md` | full text | Yes — pages 137–141 |
| `.cursor/rules/lens-studio-specs.mdc` | full text | Yes — pages 84–85 |
| Master CLAD prompt (phases) | full text | Yes — pages 88–90 |
| Anti-Spiral master prompt (gates) | full text | Yes — pages 96–100 |
| Illustration 1 — 3-step storyboard | generated | Yes, low resolution only (456 × 256) |
| Illustration 2 — system architecture and DSP flow | generated | Yes, low resolution only (652 × 366) |
| Illustration 3 — interaction and spatial UI details | generated | Yes, low resolution only (652 × 366) |
| The user's first one-pager sketch | attached by the user | Yes, low resolution (295 × 236) |
| Repo-structure diagram | generated | Yes (620 × 294) |
| Post-upgrade TS files (PLASTIC, fretting, strum, cut) | in the holding folder / zip | **No** — only the spec survives (pages 146–150) |
| `GuitarWebArchitecture.svg`, `SignalFlowDiagram.svg` | in the zip | **No** |
| `holding_folder_bundle.md`, zip `README.md` | in the zip | **No** |
| WebXR / GLSL / browser-tester prompts | in the zip | **No** (and they belong to the drifted direction) |
| Browser audition synth (HTML) | interactive widget | **No** |
| High-resolution originals of the illustrations | — | **No** |

**Note on code recovery:** the PDF text contained ligature characters, hard-wrapped lines and lost indentation. The five scripts in `Assets/Scripts/` were reconstructed and re-indented, then checked three ways: they parse as TypeScript, they type-check against stub declarations of the Lens Studio / SIK surface, and — ignoring whitespace, commas and semicolons — they are character-for-character identical to the PDF text. They have still never been compiled or run in Lens Studio.

---

## 12. Known gaps and inconsistencies

1. **Upgrade Module not implemented.** PLASTIC, fretting, strumming, vibrato, slice-cut and double-pinch unhook exist only as spec. PLASTIC amplitudes and decay rates were never given.
2. **No real-world anchoring.** The code only spawns two demo anchors in front of the camera. World Query / surface anchoring and "up to 4 anchors per object" are not implemented.
3. **No spatial audio.** The engine writes a single PCM stream; per-object 3D position is not used. The early vision ("the spoon's crack stays locked to the spoon") is not met.
4. **No microphone impact detection.** The hybrid mic + hand idea is absent; pokes are hand-only with a fixed velocity of 0.8.
5. **The sequencer is a 16-step recorder**, not the Euclidean generator described early on.
6. **Doc / code mismatches inside the chat itself:**
   - the engine introduction said "16-voice" while the code caps at 6;
   - the handoff's sympathetic gain formula `min(1, T/(3T₀))` differs slightly from the code `0.35 + 0.65·…`;
   - `Orb_Clear` is specified to play "a soft descending chime" but the code only clears;
   - the gate prompt puts the demo anchors at `y = −0.15` while the code uses `−0.14`.
7. **SIK import paths** (`SpectaclesInteractionKit/Providers/HandInputData/...`) were written from memory and must be verified in the project (Gate 0).
8. **Nothing has ever been compiled or run** in Lens Studio. Treat all code as unverified.
9. **The last zip's direction** conflicts with the user's stated target — see §4.2.

---

## 13. Open questions (Cursor should ask, not assume)

1. **Platform:** confirm that SPECS / Lens Studio v5.25.1 is still the target (the last zip drifted to WebXR).
2. **Upgrade Module:** build it now, or only after the core passes L1–L4?
3. **Spatial audio:** keep the single PCM stream, or add per-object spatialized audio?
4. **Anchoring:** implement World Query / surface anchors now, or keep demo anchors for the first build?
5. **Material auto-detection** (SnapML during scan): in scope for v1?
6. **Snap Cloud** presets / multi-user jam: later, or never?
7. **PLASTIC partial amplitudes and decay rates:** to be tuned by ear.
8. **Illustrations:** the original high-resolution files are lost. High-resolution redraws are in `illustrations/`; confirm that their look is acceptable before Cursor relies on them.
