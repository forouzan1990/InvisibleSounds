<!-- Recovered verbatim from "Invisible Sound Guide.pdf", pages 87-88. Hard line wraps removed; wording unchanged. -->
# LEAF Automated Verification Scenarios

1. **Test L1 — 3-Second Affordance & Magnetic Docking:**
   - Initialize scene with 2 registered anchors: `anchor_wood` (`[0, 0, -0.5]`, `WOOD`) and `anchor_glass` (`[0.2, 0, -0.5]`, `GLASS`).
   - Move simulated pinch center to `[0.04, 0, -0.5]` (`< 0.08m` from `anchor_wood`) -> assert `BridgeVisualizer` magnetic halo expands (`scale > 0.012`).
   - Start pinch drag toward `anchor_glass`, release at `[0.19, 0, -0.5]` (`< 0.03m` latch radius) -> assert `TensionBridgeController.getBridges().length === 1`.

2. **Test L2 — Two-Object Pitch Bend & Harmonic Consonance:**
   - Translate `anchor_glass` from `x = 0.20` to `x = 0.35` (increasing strain $\varepsilon_{AB}$).
   - Assert `bridge.quantizedFreq` increases monotonically and remains within `15 cents` of an active `PENTATONIC` scale ratio relative to `rootFrequency`.

3. **Test L3 — Sympathetic Impulse Propagation:**
   - Call `notifyObjectPoked("anchor_wood", 0.85)`.
   - Advance frames by $\tau_d = L / \sqrt{T_{AB}/\mu_{AB}} + 0.02\text{s}$.
   - Assert `onSympatheticStrike` fired on `anchor_glass` and `ModalSynthEngine.getActiveVoiceCount() >= 1`.

4. **Test L4 — Anti-Fatigue Voice Ceiling:**
   - Trigger 20 rapid bridge plucks within `0.5s`.
   - Assert `ModalSynthEngine.getActiveVoiceCount() <= 6` on every frame and zero console errors occur.
