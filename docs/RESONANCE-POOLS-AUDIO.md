# Resonance Pools audio

The three drums use the same acoustic tom recording by Versilian Studios and the Versilian Community Sample Library contributors. The source is `TomH_HitS_v3_rr1_Mid.wav`, a stick hit from the library's Tom 1. The recording is available under CC0 1.0. [Source recording](https://github.com/sgossner/VCSL/blob/c1ea7bcc3c7309650ab0da9d15c9cd1fbc4a4c7e/Membranophones/Struck%20Membranophones/Tom%201/Stick/TomH_HitS_v3_rr1_Mid.wav) · [Library and license](https://github.com/sgossner/VCSL)

`Assets/Audio/ResonanceTom.wav` stores fifteen one-second segments in placement and zone order. Each uses the trimmed mono recording, band-limited resampling from its measured 108.4533 Hz body resonance, and peak normalization. The attack and overtones come from the recording. Higher notes have shorter recorded decay because the sample is played faster. Tuning aligns the strongest body resonance to 12-tone equal temperament with A4 at 440 Hz.

| Placement order | Center | | | | Rim |
|---|---:|---:|---:|---:|---:|
| Drum 1 | A2 | B2 | C♯3 | E3 | F♯3 |
| Drum 2 | A3 | B3 | C♯4 | E4 | F♯4 |
| Drum 3 | A4 | B4 | C♯5 | E5 | F♯5 |

Click for a normal strike or Shift-click for a stronger, faster attack at the same pitch. Playing A–C♯–E or F♯–A–C♯ within 600 ms, in any octave or order, starts golden ripples at the three contact points. R clears drums, chord history, and playback.

Desktop Preview decoded all 15 notes within 0.026 cents of their targets. A scripted run of 120 strong strikes at 40/s reached six voices, −17.21 dBFS RMS, 0.696 peak, and 39.1 ms p95 frame time. Preview reported the playback sink active during the run and stopped after reset. Manual listening remains pending.

## SPECS interaction

- Hold thumb to middle finger on either hand and aim your free index finger near a surface. Trace a closed circle with the index fingertip, then release thumb from middle finger to place it. The trail follows the first valid plane.
- Tap a membrane with either index finger and withdraw before tapping again. Faster approaches play stronger strikes at the same pitch.
- Hold the drawing gesture with both hands for 0.8 seconds to reset the pools. Original anchors, strings, and loops stay active. On SPECS the drums use the same six-voice mixer as the original instruments.
- Lens Studio starts in the top-down mouse view. Turn off **Desktop Top Down** on the Resonance Pools component to inspect the original SPECS camera in Preview.

Scripted Preview covered simulated horizontal, vertical, and inclined surfaces, world poses through camera movement, all note zones, two-hand strikes, tracking loss, and reset. The mixed stress run of 120 drum strikes plus 12 original instrument notes reached six voices, −16.80 dBFS RMS, and 81.9 ms p95 with no clipping. Physical World Query, hand gestures, and device listening remain pending.
