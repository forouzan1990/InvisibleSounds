<!-- Recovered verbatim from "Invisible Sound Guide.pdf", pages 93-95. Hard line wraps removed; wording unchanged.
     The 3-second onboarding strip was a wrapped ASCII diagram in the export; it is reflowed here into a table with the same cells. -->
# InvisibleSound visual reference

## Current MVP

- Cyan anchor dots respond to pinch proximity. A dotted guide leads to the amber dock ring. A latched strand changes color as it stretches and ripples when plucked.
- The fret markers sit at 25%, 33.3%, and 50% of the strand. Looping anchors glow and show orbiting teal sparks.
- Sympathetic sound follows the acoustic propagation delay. The amber bead has a separate visual travel duration of at least 350 ms, a fading trail, and a destination glow. Cutting or unhooking produces an amber recoil and a short procedural sound.
- The labeled menu retains the original orb style. Desktop Preview shows it below the playing area. SPECS presents it near the non-dominant palm. Play controls are Loop, Mood, Clear, and Anchors. Placement and Workspace reuse the same orbs.
- Surface placement shows a cursor for a fresh hit. Move and Remove highlight the target placed anchor. Workspace resets support an empty scene or the five demo anchors.

The sections below preserve the pre-MVP visual blueprint. For the shipped control mapping, see the [README](../README.md).

## 1. Visual Language & Palette (Unlit Emissive, High Contrast on Real-World Pass-Through)

- **Relaxed / Idle State (`#00F0FF` — Cool Cyan, Alpha 0.85):** Calm, ready-to-touch anchor dots and low-tension strings.
- **Harmonic Sweet Spot (`#2EE59D` — Bioluminescent Teal, Alpha 0.92):** Magnetic pinch proximity halo and consonant mid-tension strings.
- **Docking / Impulse Active (`#FFB347` — Warm Amber, Alpha 1.00):** Target docking ring on Object B and traveling sympathetic energy beads.
- **High Tension Warning (`#FF9F1C` — Coral Amber, Alpha 0.96):** String approaching `maxStrain = 1.75` right before snapping.
- **Hard Rule:** Zero floating 2D text panels, zero rectangular HUD boxes, zero opaque backgrounds. Everything is diegetic 3D geometry anchored to physical objects or hands.

## 2. Spatial Layout & 3-Second Onboarding Visual Sequence

| | 0.0s - 1.0s: Surface Scan | 1.0s - 2.0s: Pinch Proximity | 2.0s - 3.0s: Drag & Magnetic Dock |
| :--- | :--- | :--- | :--- |
| **Objects** | Object A · Object B | Object A · Object B | Object A · Object B |
| **Glyph** | `( o )` · `( o )` | `(( O ))` · `( o )` | `( o )` · · · · · · · > `(( @ ))` |
| **Meaning** | Cyan dot · Cyan dot | Teal halo · Cyan dot | Cyan anchor (pinched) · Bezier arc · Amber dock ring |
| **Size** | r = 0.008m · r = 0.008m | r = 0.022m · r = 0.008m | 10 dots · r = 0.026m (<=3cm) |

### Exact Geometric & Visual Rules

1. **Anchor Nodes (`AnchorDotPrefab`):**
   - Base sphere scale: `0.008 m` (8 mm) diameter, breathing sinusoidally `±15%` at `3.0 rad/s`.
   - Maximum `4` anchor nodes per physical object/surface (`Table_Wood` = `WOOD`, `Glass_Cup` = `GLASS`).

2. **Magnetic Pinch Halo (`< 0.08 m` from Thumb-Index Midpoint):**
   - When user's pinch midpoint enters `8.0 cm` of an anchor, smoothly expand the node scale from `0.008 m` up to `0.022 m` and lerp color from `#00F0FF` to `#2EE59D`.

3. **Drag Preview Arc (`Pinch Active` on Object A):**
   - Render `10` dotted beads (`0.004 m` radius) along a quadratic Bezier curve from Object A (`p0`) through an elevated control point (`mid + [0, 0.025, 0]`) to the user's hand (`p2`).
   - When `p2` enters `0.03 m` (`latchRadius`) of any anchor on Object B, snap `p2` visually onto Object B's anchor and pulse Object B's ring at `0.026 m` in `#FFB347`.

4. **Latched Tension Bridge (`StrandSegPrefab` x 14 segments):**
   - Render as a catenary curve (`sagDepth = 0.035 * (1 - normStrain)`) that pulls taut as the user moves Object B away from Object A.
   - Thickness scales from `0.0032 m` (slack) down to `0.0021 m` (taut).
   - **Pluck Ripple:** Swiping an index fingertip across the bridge (`speed > 0.16 m/s`, `radius <= 0.022 m`) excites a 1st + 2nd harmonic standing wave (`amplitude = 0.012 m * pluckEnvelope`) that decays over `0.55 s`.

5. **Sympathetic Impulse & Loop Sparks (`PulseBeadPrefab`):**
   - **Sympathetic Wave:** Poking Object A (`velocity > 0.10`) spawns a `0.009 m` `#FFB347` energy bead that travels from A to B over exact physics duration `tau_d = L / sqrt(T_AB / mu_AB)` and triggers Object B's modal voice upon arrival.
   - **Loop Rhythm Indicator:** Any anchor with active loop events displays a single `0.005 m` `#2EE59D` spark orbiting `0.022 m` around the anchor once per 16-step bar.

6. **Palm-Up Micro-Menu (`PalmMicroMenu`):**
   - Hidden (`enabled = false`) by default.
   - Appears **only** when the non-dominant hand's palm normal faces the camera (`dot(palmNormal, toCameraDir) > 0.75`).
   - Positions `3` interactive poke orbs (`0.018 m` diameter, spaced `0.045 m` apart) `0.035 m` above the palm center:
     - **Left Orb (`Orb_Loop`):** Toggles loop recording (`#00F0FF` idle -> `#FF4D6D` pulsing red when recording).
     - **Center Orb (`Orb_Mood`):** Cycles harmony scale (`PENTATONIC` = Teal `#2EE59D`, `LYDIAN` = Violet `#B388FF`, `DORIAN` = Amber `#FFB347`).
     - **Right Orb (`Orb_Clear`):** Clears all bridges and loops with a soft descending chime.
