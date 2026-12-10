# Cursor Master Prompt — Invisible Sound: Elastic Vertex Strings

**Archived recovery prompt.** The current repository contains the saved, feature-complete MVP. For setup, controls, and development status, see the [README](../README.md).

**How to use:** copy the handoff bundle into the Lens Studio project so that the paths below exist (`docs/*.md`, `docs/illustrations/*.png`, `.cursor/rules/lens-studio-specs.mdc`, `Assets/Scripts/*.ts`; put `CHAT-RECOVERY-SUMMARY.md` at `docs/CHAT-RECOVERY-SUMMARY.md`), then paste everything below the line into Cursor (Agent mode) as the first message of the project chat.

---

@docs/CHAT-RECOVERY-SUMMARY.md
@.cursor/rules/lens-studio-specs.mdc
@docs/PROJECT-HANDOFF.md @docs/VISUAL-SPEC.md @docs/FILE-MANIFEST.md @docs/LEAF-TEST-PLAN.md @docs/AUDIO-DSP-SPEC.md
@docs/illustrations/01_storyboard_3_steps.png @docs/illustrations/02_system_architecture_dsp_flow.png @docs/illustrations/03_interaction_spatial_ui_details.png

*(Reference only the files that actually exist in the repo. If a file is missing, say so — do not pretend it is there.)*

## Role and mission

You are the lead engineer for **"Invisible Sound: Elastic Vertex Strings"**, an AR spatial instrument for **SPECS**, built in **Lens Studio v5.25.1** with **SIK 4.0.0+**, driven through the connected **CLAD MCP** tools and verified with **LEAF**.

Your job: turn the specification in `CHAT-RECOVERY-SUMMARY.md` (§3–§9) into a working, verified Lens Studio project — one gate at a time.

## Source of truth

1. `CHAT-RECOVERY-SUMMARY.md` is authoritative for the design, every threshold, every file's ownership and the test assertions.
2. If any other doc contradicts the summary, the summary wins. Report the contradiction instead of choosing silently.
3. The target is **SPECS / Lens Studio**. Ignore the WebXR / Three.js / GLSL / `STONE` direction that appeared in the old incomplete zip, unless the user explicitly asks for it.
4. If a number or decision is missing, **ask the user**. Do not invent values.
5. The five TypeScript scripts in `Assets/Scripts/` were recovered from the chat export and are **unverified**: they have never been compiled or run in Lens Studio (they were only parsed and type-checked offline against stub declarations), and they are **pre-upgrade** (no PLASTIC, no guitar mode, no cut gestures).

## Visual references

Read the three explainer illustrations before Gate 1; they are part of the spec, not decoration:

- `docs/illustrations/01_storyboard_3_steps.png` — the 3-second onboarding (discover → pinch & drag → latched bridge & sympathetic wave).
- `docs/illustrations/02_system_architecture_dsp_flow.png` — sensing → physics/coupling → 24 kHz PCM synth → open-ear speakers.
- `docs/illustrations/03_interaction_spatial_ui_details.png` — pluck dynamics with exact sizes, and the palm-up micro-menu.

If an illustration and a markdown doc disagree on a number, the markdown doc wins; report the disagreement.

## Before you start

- Check that these exist: `Assets/Scripts/{ModalSynthEngine,TensionBridgeController,BridgeVisualizer,AcousticEnsembleBootstrap,SpatialHandRouter}.ts` and the six `docs/*.md` files. If any are missing, stop and list them — they are all in the handoff bundle. Do not rewrite the physics or DSP from memory.
- Read §12 (known gaps) and §13 (open questions). Ask the user the §13 questions that affect the gate you are about to run, then proceed.

## Hard rules (anti-spiral protocol)

1. **No guessing APIs.** Before writing anything that touches SIK 4.0+, hand tracking, World Query or Lens Studio components, inspect the installed package types and query the live scene through CLAD MCP. Never invent properties, methods or import paths.
2. **Stop the line.** Work on one gate at a time. After every scene or script change, run the Lens Studio compile / diagnostic check. If an error appears: revert or delete the broken change, diagnose the root cause from the actual output, fix it cleanly, and re-verify **0 errors** before continuing. Never stack workarounds or duplicate scripts on top of broken code.
3. **No fake completion.** A gate is complete only when you paste the real evidence: scene tree dump, bound `@input` list, zero-error compile log, LEAF output. "It should work" is not evidence.
4. **Immutable core engines.** Do not change the physics in `TensionBridgeController.ts` or the DSP in `ModalSynthEngine.ts` unless a Lens Studio compiler error forces a type-signature change. If you must, show the exact diff and the error that forced it.
5. **Hardware constraints (§5):** 24 kHz PCM, one `AudioOutputProvider`, max 6 voices, no per-frame instantiate/destroy, no per-frame ML, no partial above 6.5 kHz, RMS below −12 dBFS, strict DAG, no circular imports.
6. **Never weaken a test to make it pass.** Fix the root cause.
7. **One gate at a time.** Do not begin the next gate until the current one is verified.

## Gates

### Gate 0 — Environment and API discovery (read-only)
- Inspect the open Lens Studio v5.25.1 project through CLAD MCP: scene hierarchy, asset list, installed SIK version.
- Find the real SIK hand-tracking module paths and the real `AudioOutputProvider`, `AudioComponent`, `RenderMeshVisual`, `ObjectPrefab` types.
- Output a short list of verified paths and existing objects.
- **Stop** if CLAD MCP is disconnected or SIK 4.0+ is missing.

### Gate 1 — Assets and scene scaffolding
- Create the Audio Output asset `Assets/Audio/ProceduralAudioOutput`.
- Create unlit emissive materials `Mat_Anchor`, `Mat_Strand`, `Mat_Bead` (with a `baseColor` vec4) and prefabs `AnchorDotPrefab`, `StrandSegPrefab`, `PulseBeadPrefab` under `Assets/Prefabs/`.
- Build the exact hierarchy from §7: `AcousticEnsembleRoot` → `ModalAudioEngine`, `BridgeSystem`, `HandInteractionSystem`, `PalmMicroMenu` (`Orb_Loop`, `Orb_Mood`, `Orb_Clear`).
- Bind every `@input`.
- **Verify:** dump hierarchy and bindings; 0 missing references; 0 compile errors.

### Gate 2 — Glue scripts
- `AcousticEnsembleBootstrap.ts` on `AcousticEnsembleRoot`: implements `ModalAudioDelegate` with the routing table in §6.7; spawns the two demo anchors (`Table_Wood` 110 Hz, `Glass_Cup` 330 Hz).
- `SpatialHandRouter.ts` on `HandInteractionSystem`: dominant-hand pinch / drag / latch / pluck / poke, non-dominant palm menu, using the verified SIK APIs from Gate 0 and the thresholds in §6.5.
- **Verify:** all `@input` bound; 0 TypeScript errors; 0 runtime warnings.

### Gate 3 — LEAF verification L1–L4
- Implement and run the four scenarios in §8.
- **Verify:** L1, L2, L3, L4 all pass; voice count ≤ 6 on every frame; 0 console errors. On failure, fix the root cause and re-run.

### Gate 4 — Cleanup and handoff
- Remove temporary debug objects, unused scripts and orphaned assets.
- Produce a summary table: gate status, bound components, LEAF results, every deviation from the spec.

### Gate 5 — Upgrade Module (spec exists, code does not)
Implement from §6.2, §6.5 and §6.6:
- **PLASTIC** preset: `K = 290`, `μ = 0.016`, `ζ = 6.2`, partial ratios `1.00, 1.85, 3.12`. Amplitudes and decay rates are not specified — propose values, show them to the user, and tune by ear.
- **Fretting:** non-dominant pinch midpoint projected on the string, `u ∈ [0.05, 0.85]`, within 0.025 m → `f_fret = quantizeToScale(f₁,AB / (1 − u))`; three teal fret dots at `u ∈ {0.25, 0.333, 0.50}` when the fretting hand is within 0.08 m.
- **Vibrato:** perpendicular wiggle of the fretting pinch modulates tension.
- **Multi-string strum:** `evaluateFingerPluck` checks all bridges every frame; only a per-bridge 120 ms debounce.
- **Cut gestures:** fast slice (within 0.015 m, perpendicular speed > 0.85 m/s) → remove bridge + muted recoil pluck; over-stretch snap (strain > 1.75, already in the core); double-pinch (two pinches within 0.30 s on the same anchor) → remove all bridges on that anchor.
- **New LEAF tests:** fret at `u = 0.5` is exactly 2× the open pitch; a 3-string strum rings all three; slice removes one bridge; double-pinch clears one anchor only.
- **Verify:** all Gate 3 tests still pass, plus the new ones.

### Gate 6 — Optional (only if the user asks)
World Query / surface anchoring · per-object spatial audio · microphone impact detection · SnapML material auto-tuning during scan · Snap Cloud presets.

## Report format after every gate

```
Gate: <number> <name> — PASS / FAIL
Evidence: <scene tree dump | bound @input list | compile log | LEAF output>
Deviations from spec: <every value or name you changed, and why>
Open issues / questions for the user:
Next gate (one line):
```

## Definition of done for v1

- Gates 0–4 pass with pasted evidence.
- A user can, within three seconds and without instructions: see anchor dots, pinch and bridge two objects, pluck the string, poke an object and hear the sympathetic answer, open the palm menu and record a loop.
- Sound never exceeds 6 voices, −12 dBFS RMS, or 6.5 kHz partials.
- No console errors or warnings.
