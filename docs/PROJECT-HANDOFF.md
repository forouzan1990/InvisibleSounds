<!-- Recovered verbatim from "Invisible Sound Guide.pdf", pages 102-107. Hard line wraps removed; wording and formulas unchanged. -->
# InvisibleSound project handoff

## Feature-complete MVP

The saved Lens Studio 5.25.2.26120502 project targets SPECS and includes InteractionKit 4.0.0. P9 completed scripted Desktop Preview integration and compilation. Final Desktop hands-on listening and physical SPECS validation are pending.

- Placement uses native World Query with world device tracking for session-local anchors. Desktop Preview uses a fixed simulated plane. Choose one of five instruments, then place, reposition, or remove anchors. Up to five placements can coexist with the optional five-anchor demo. **Anchors → Workspace** selects an empty or demo reset.
- The bridge controller supports eight simultaneous links with centimeter-to-meter conversion, duplicate prevention, strain and snap, plucks, fretting, vibrato, strumming, and deliberate cutting or unhooking. Sympathetic replies use the physical propagation delay. The amber pulse travels for at least 350 ms with a fading trail and destination glow.
- The synth streams 24 kHz mono PCM through six voices. A deterministic 16-step loop at 96 BPM records direct strikes and plucks and supports playback, overdub, pause, and clear. Anchor removal prunes the relevant loop notes and detaches its links. A cut string's existing loop notes can still play.
- The final stress test produced −12.87 dBFS worst one-second RMS with six voices, eight bridges, no clipping, and no audio sink stops. Desktop p95 frame time was 101 ms under stress. Thirty placement/removal cycles retained zero extra scene objects.

Setup, control mappings, and validation status are in the [README](../README.md). Current assets and scene wiring are in the [file manifest](FILE-MANIFEST.md).

## Recovered design handoff

The sections below preserve the pre-MVP design and its original values for historical reference.

## 1. Executive Summary & Vision

**Invisible Sound (Elastic Vertex Strings)** transforms everyday physical objects around the user (such as a wooden table, a glass cup, or a metal spoon) into tactile, spatially anchored musical instruments on **SPECS**.

Instead of floating 2D menus or static pre-recorded loops, users see subtle, breathable anchor dots on physical surfaces. Pinching and dragging an elastic vertex from **Object A** and docking it onto **Object B** creates a persistent **Two-Object Tension Bridge**. Moving the physical objects alters bridge strain and pitch in real time; plucking the suspended strand plays harmonic notes; and poking one object sends a visible energy wave across the bridge to trigger sympathetic resonance on the linked object.

---

## 2. Target Hardware & Runtime Constraints

- **Target Device:** SPECS (open-ear spatial speakers, 6-microphone array, stereo hand tracking, world mesh / spatial anchors).
- **Engine & SDK:** Lens Studio **v5.25.1**, Spectacles Interaction Kit (**SIK 4.0.0+**).
- **Build & Test Tooling:** Cursor + **CLAD MCP** (live scene/asset/compiler control) + **LEAF** (Lens Evaluation & Automation Framework).
- **Thermal & Memory Budget:**
  - Real-time PCM audio runs at **`24000 Hz`** (`AudioOutputProvider`).
  - Maximum concurrent modal voices capped strictly at **`6`**.
  - Zero per-frame `SceneObject` instantiation or destruction (all strands, beads, and halos use pre-allocated object pools).
  - No continuous per-frame ML inference (material tagging happens only during initial scan/anchor placement).

---

## 3. Physics & Mathematical Kernel

### 3.1 Single-Surface Elastic Vertex Dynamics

Each physical object/surface is assigned material acoustics (`stiffness` K, `linearDensity` μ, `damping` ζ, `baseFreq` f₁):

| Material Preset | Stiffness K (N/m) | Linear Density μ (kg/m) | Damping ζ | Modal Partial Ratios |
| :--- | :--- | :--- | :--- | :--- |
| **`WOOD`** | `180` | `0.028` | `11.0` | `1.00, 2.76, 5.40` |
| **`GLASS`** | `420` | `0.012` | `2.6` | `1.00, 2.32, 4.18` |
| **`METAL`** | `510` | `0.015` | `2.1` | `1.00, 2.00, 3.41` |
| **`FABRIC`** | `65` | `0.035` | `18.0` | `1.00, 1.50, 2.10` |

### 3.2 Two-Object Tension Bridge Coupling (`TensionBridgeController.ts`)

When a user drags a vertex from **Object A** (\(\mathbf{p}_A\)) and releases within **`0.03 m`** (`latchRadius`) of an anchor on **Object B** (\(\mathbf{p}_B\)), a persistent `BridgeLink` is created with rest length \(L_0 = \Vert{}\mathbf{p}_B(t_0) - \mathbf{p}_A(t_0)\Vert{}\).

1. **Instantaneous Length & Positive Strain (\(\varepsilon_{AB}\)):**

   \[L(t) = \Vert{}\mathbf{p}_B(t) - \mathbf{p}_A(t)\Vert{}, \qquad \varepsilon_{AB}(t) = \max\left(0,\; \frac{L(t) - L_0}{L_0}\right)\]

   - If \(\varepsilon_{AB}(t) > \varepsilon_{\text{max}}\) (`1.75`), the bridge snaps cleanly and emits `onBridgeSnapped`.

2. **Series Stiffness (\(K_{AB}\)) & Exponential Tension (\(T_{AB}\)):**

   \[K_{AB} = \frac{K_A K_B}{K_A + K_B}, \qquad T_{AB}(t) = T_0 + K_{AB}\left(e^{\beta \varepsilon_{AB}(t)} - 1\right)\]

   *(Defaults: T₀ = 12.0 N, β = 2.4.)*

3. **Fundamental Bridge Frequency & Harmonic Gravity Quantization:**

   \[f_{1,AB}(t) = \frac{1}{2L(t)}\sqrt{\frac{T_{AB}(t)}{\mu_{AB}}}, \qquad \mu_{AB} = \frac{\mu_A + \mu_B}{2}\]

   \[f_{\text{play}} = (1 - \alpha)f_{1,AB}(t) + \alpha(f_{\text{root}} \cdot r_k)\]

   - With α = 0.85, sliding objects on a table creates expressive microtonal bends while magnetically settling onto consonant intervals (\(r_k\)) of the active scale (`PENTATONIC`, `LYDIAN`, or `DORIAN`).

4. **Sympathetic Impulse Propagation (Call-and-Response):**
   - Poking Object A with velocity v₀ launches a traveling wave toward Object B with propagation delay \(\tau_d\) and attenuated gain \(A_B\):

   \[c_{\text{wave}} = \sqrt{\frac{T_{AB}(t)}{\mu_{AB}}}, \qquad \tau_d = \frac{L(t)}{c_{\text{wave}}}\]

   \[A_B = v_0 \cdot \eta_{\text{couple}} \cdot e^{-\zeta_{AB}\tau_d} \cdot \min\left(1,\; \frac{T_{AB}(t)}{3T_0}\right)\]

   - At \(t = t_0 + \tau_d\), Object B triggers its own material voice at gain \(A_B\).

---

## 4. Zero-Guesswork 3-Second Spatial UI (`BridgeVisualizer.ts`)

### 4.1 Diegetic Color Palette (Unlit Emissive)

- **Cool Cyan (`#00F0FF`, alpha `0.85`):** Idle anchor dots and relaxed strings.
- **Bioluminescent Teal (`#2EE59D`, alpha `0.92`):** Magnetic pinch proximity halo, harmonic sweet-spot tension, and active loop rhythm sparks.
- **Warm Amber (`#FFB347`, alpha `1.00`):** Object B docking target ring and traveling sympathetic impulse beads.
- **Coral Amber (`#FF9F1C`, alpha `0.96`):** High-strain warning as bridge approaches \(\varepsilon_{\text{max}}\).

### 4.2 Interaction State Flow

1. **Surface Discovery (`0.0s – 1.0s`):** Up to 4 subtle breathing cyan micro-dots (`0.008 m` diameter) appear on each detected object surface.
2. **Magnetic Pinch Halo (`< 0.08 m` proximity):** Bringing thumb and index finger within `8 cm` of any anchor expands its ring up to `0.022 m` and shifts its color to `#2EE59D` (signaling *"pinch here"* without text).
3. **Bezier Drag Preview (`Pinch Held`):** Dragging away from Object A renders a 10-dot quadratic Bezier arc toward the hand. Entering `0.03 m` of an anchor on Object B snaps the preview arc onto Object B and pulses a `0.026 m` `#FFB347` docking ring.
4. **Latched Bridge & Standing Wave:** Releasing pinch locks a 14-segment catenary strand (`sagDepth = 0.035 * (1 - normStrain)`). Swiping a finger across the strand (`speed > 0.16 m/s`, `radius <= 0.022 m`) triggers a pluck note and animates a decaying 1st + 2nd harmonic standing wave.
5. **Palm-Up Micro-Menu:** Turning the non-dominant palm toward the camera (`dot(palmNormal, toCamera) > 0.75`) reveals 3 floating `0.018 m` orbs `0.035 m` above the palm:
   - `Orb_Loop`: Toggle loop recording (`#00F0FF` idle / `#FF4D6D` recording).
   - `Orb_Mood`: Cycle scale (`PENTATONIC` / `LYDIAN` / `DORIAN`).
   - `Orb_Clear`: Clear all bridges and loops.

---

## 5. Anti-Fatigue Psychoacoustic Audio Engine (`ModalSynthEngine.ts`)

To ensure open-ear SPECS playback is warm, musical, and never harsh or fatiguing:

1. **Velocity-Mapped Low-Pass Warmth Filter:** One-pole low-pass filter per voice scales cutoff from `900 Hz` (soft tap) to `6500 Hz` (hard strike), eliminating piercing high-frequency resonances on open-ear drivers.
2. **Phantom Sub-Bass (Missing Fundamental):** Percussive pokes (`isPercussive = true`, e.g., wooden table) layer a `110 Hz` pitch-dropped punch with `165 Hz` (3rd harmonic) and `220 Hz` (4th harmonic) overtones so the ear perceives deep `55 Hz` bass without small-speaker distortion.
3. **6-Voice Polyphony Cap & `40 ms` Anti-Click Stealing:** Active voices never exceed `6`; stealing the oldest voice applies a smooth `40 ms` crossfade envelope, followed by a master `tanh` soft limiter.
4. **Organic Loop Humanizer:** The 16-step pattern sequencer (`96 BPM` default) applies `±6 ms` human timing jitter, `±8%` velocity variance, a `15%` probability of organic ghost-note drops, and a `12%` chance of consonant fifth ornaments on repeats.
5. **Subtle Binaural Ambient Bed:** A low-level (`~ -24 dBFS`) stereo pad with a `4 Hz` theta frequency offset (`rootFrequency` vs. `rootFrequency + 4 Hz`) swells gently during interaction to unify room acoustics.

---

## 6. Architecture & Dependency Graph (Strict DAG)

```text
AcousticEnsembleRoot (AcousticEnsembleBootstrap.ts)
 ├── HandInteractionSystem (SpatialHandRouter.ts)
 │    ├──► BridgeVisualizer.ts (visual state updates only)
 │    └──► TensionBridgeController.ts (pinch/drag/latch/pluck/poke events)
 └── BridgeSystem (TensionBridgeController.ts + BridgeVisualizer.ts)
      └──► ModalAudioEngine (ModalSynthEngine.ts via ModalAudioDelegate)
```

- **Rule:** Data and commands flow strictly downward along the arrows above. No circular imports, no duplicate `AudioOutputProvider` instances, and no per-frame prefab allocation.
