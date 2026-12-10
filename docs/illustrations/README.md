# Illustrations

These illustrations document the original design. The implemented controls and validation status are in the [README](../../README.md).

## High-resolution explainer illustrations (new, 3200 × 1800 PNG)

These are fresh, high-resolution redraws of the three explainer illustrations from the original chat.
They are drawn as clean technical diagrams so that every label is legible and every number matches the
recovered specification (`docs/VISUAL-SPEC.md`, `docs/PROJECT-HANDOFF.md`, `docs/AUDIO-DSP-SPEC.md`,
`CHAT-RECOVERY-SUMMARY.md`).

| File | What it shows |
|---|---|
| `01_storyboard_3_steps.png` | The 3-second onboarding: **0–1 s** surface discovery (breathing anchor dots) → **1–2 s** magnetic pinch halo, then the 10-dot Bezier drag preview and the amber dock ring → **2–3 s** latched 14-segment strand, pluck ripple and the sympathetic bead. |
| `02_system_architecture_dsp_flow.png` | Sensing (SIK 4.0+ hands, world mesh, impacts) → physics and coupling engine (series stiffness, exponential tension, harmonic gravity quantizer, sympathetic delay) → real-time 24 kHz PCM modal synth (loop sequencer, 6-voice resonator bank, phantom sub-bass, anti-fatigue filter, master stage) → open-ear SPECS speakers. Includes the strict DAG and the thermal budget. |
| `03_interaction_spatial_ui_details.png` | **Panel A:** two-object tension bridge and pluck dynamics with exact sizes and constants. **Panel B:** the palm-up diegetic micro-menu (Loop / Mood / Clear orbs, 35 mm hover height, `dot(palmNormal, toCamera) > 0.75`). |

Notes:

- The scene art (table, glass, spoon, hands) is stylised vector art, not photography. The originals were
  AI-generated pictures; only their low-resolution copies survived in the PDF (see below).
- One value was corrected to match the written spec: the palm-menu threshold is **`0.75`** (the low-resolution
  original printed `0.82`).
- The pictures are schematic: the orbs are drawn above the fingertips so they do not cover the hand, although
  the spec places them 35 mm above the palm centre. The dimension line marks the spec value.

## `recovered_lowres/` — what survived in the PDF

Extracted from `Invisible Sound Guide.pdf`. The PDF stored them as small bitmaps, so these are **not** the
original high-resolution files.

| File | What it is | Size in PDF |
|---|---|---|
| `00_user_onepager_sketch.png` | The user's own first one-pager, "Elastic Vertex Strings" (5-step scenario, physics row) | 295 × 236 |
| `01_storyboard_3_steps.png` | Generated explainer: 0–1 s surface discovery, 1–2 s magnetic pinch and drag, 2–3 s coupled bridge and sympathetic wave | 456 × 256 |
| `02_system_architecture_dsp_flow.png` | Generated explainer: physical inputs → physics and coupling engine → 24 kHz PCM modal synth engine → SPECS speakers | 652 × 366 |
| `03_interaction_spatial_ui_details.png` | Generated explainer: two-object bridge and pluck dynamics; palm-up micro-menu (Loop / Mood / Clear) | 652 × 366 |
| `04_repo_structure_diagram.png` | Generated diagram of the intended repo layout | 620 × 294 |

The original high-resolution versions were not preserved in the export, and the two SVG diagrams that the last
(incomplete) zip is said to have contained — `GuitarWebArchitecture.svg` and `SignalFlowDiagram.svg` — are not
recoverable at all.
