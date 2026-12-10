<!-- Recovered verbatim from "Invisible Sound Guide.pdf", pages 137-141. Hard line wraps removed; wording and formulas unchanged. -->
# InvisibleSound procedural audio reference

## Current MVP audio

- `ModalSynthEngine` writes 24 kHz mono PCM through one `AudioOutputProvider` and six voice slots. The oldest voice can be replaced with a 40 ms fade-in. An output RMS controller follows soft saturation, with an internal target of −13.5 dBFS.
- The five current voice recipes are in [P5.2 instrument voices](#p52-instrument-voices). The ambient bed mixes the root and a second oscillator 4 Hz higher into the mono output. The Fabric kick and Plastic percussion keep their pitch identities across mood changes.
- The deterministic sequencer runs 16 sixteenth-note steps at 96 BPM, or 2.5 seconds per bar. It records direct strikes and plucks, then plays at exact step boundaries. Overdubs first replay on the next bar. Playback reproduces sympathetic responses without recording them. Relevant loop notes are removed when an anchor is removed.
- Live fretted tones use phase-continuous vibrato. Recorded bridge plucks store the fret position and follow the current bridge tuning when the bridge exists.
- P9 measured −12.87 dBFS worst one-second RMS across 480 strikes at 40/s with eight bridges, six voices, no clipping, and no audio sink stops. This is Desktop Preview PCM evidence. Final listening sign-off and physical SPECS playback are pending.

## Recovered DSP design

The numbered stages below preserve the pre-MVP design. Follow the current summary and P5.2 recipes for implemented behavior.

## 1. Engine Architecture & Hardware Budget (`ModalSynthEngine.ts`)

- **Output API:** Lens Studio `AudioOutputProvider` (`enqueueAudioFrame` on a single `AudioTrackAsset` named `ProceduralAudioOutput`).
- **Sample Rate ($f_s$):** `24000 Hz` (hard-locked for SPECS thermal stability and CPU headroom).
- **Polyphony Cap:** `MAX_VOICES = 6` concurrent modal voices.
- **Voice-Stealing Crossfade:** `40 ms` (`960` samples at `24 kHz`) linear fade-in/out when stealing the oldest active voice (`ageSamples` max) to eliminate clicks.
- **Master Output Ceiling:** `tanh(mix * 0.65)` soft saturation limiter keeping continuous RMS below `-12 dBFS`.

---

## 2. Stage 1: Material Modal Resonator Bank

Each triggered voice computes 3 exponentially decaying sinusoidal partials tuned to physical material ratios ($r_m$), relative amplitudes ($a_m$), and decay rates ($\zeta_m$):

$$y_{\text{modal}}(t) = \sum_{m=0}^{2} a_m \cdot v \cdot w_m(v) \cdot e^{-\zeta_m t} \cdot \sin\big(2\pi \cdot \min(6500,\; f_{\text{play}} \cdot r_m) \cdot t\big)$$

Where $v \in [0.05, 1.0]$ is normalized strike velocity, and upper partial brightness scales dynamically with velocity:

- $w_0(v) = 1.0$
- $w_{1,2}(v) = 0.4 + 0.6v$

### Material Acoustic Lookup Table (`MATERIAL_MODES`)

| Material Preset | Partial 1 ($r_0, a_0, \zeta_0$) | Partial 2 ($r_1, a_1, \zeta_1$) | Partial 3 ($r_2, a_2, \zeta_2$) | Acoustic Character |
| :--- | :--- | :--- | :--- | :--- |
| **`WOOD`** | `1.00`, `0.65`, `11.0` | `2.76`, `0.25`, `22.0` | `5.40`, `0.10`, `38.0` | Warm hollow knock / marimba body |
| **`GLASS`** | `1.00`, `0.55`, `2.6` | `2.32`, `0.32`, `4.1` | `4.18`, `0.18`, `6.8` | Long crystalline chime / resonant ring |
| **`METAL`** | `1.00`, `0.50`, `2.1` | `2.00`, `0.35`, `3.0` | `3.41`, `0.22`, `4.8` | Bright metallic harmonic sustain |
| **`FABRIC`** | `1.00`, `0.80`, `18.0` | `1.50`, `0.15`, `32.0` | `2.10`, `0.05`, `45.0` | Muted, heavily damped soft thud |

---

## 3. Stage 2: Harmonic Gravity Quantizer

Raw string tension frequencies $f_{1,AB}(t) = \frac{1}{2L(t)}\sqrt{\frac{T_{AB}(t)}{\mu_{AB}}}$ are magnetically pulled toward the nearest scale degree across 4 octaves ($k \in \{0,1,2,3\}$) relative to `rootFrequency` ($f_{\text{root}} = 110\text{ Hz}$):

$$f_{\text{target}} = \arg\min_{f = f_{\text{root}} \cdot 2^k \cdot r_i} \big|f_{\text{raw}} - f\big|$$

$$f_{\text{play}} = (1 - \alpha) f_{\text{raw}} + \alpha f_{\text{target}}, \qquad \alpha = 0.85$$

### Active Scale Ratio Sets (`SCALE_RATIOS`)

- **`PENTATONIC`:** `[1.0, 9/8, 5/4, 3/2, 5/3, 2.0, 9/4, 5/2, 3.0]`
- **`LYDIAN`:** `[1.0, 9/8, 5/4, 45/32, 3/2, 5/3, 15/8, 2.0, 9/4]`
- **`DORIAN`:** `[1.0, 9/8, 6/5, 4/3, 3/2, 5/3, 9/5, 2.0, 9/4]`

---

## 4. Stage 3: Phantom Sub-Bass Generator (Missing-Fundamental Illusion)

Because SPECS open-ear speakers roll off sharply below `90 Hz`, percussive pokes (`isPercussive = true`) synthesize an upper-harmonic stack that tricks the auditory cortex into perceiving a deep **`55 Hz`** fundamental:

1. **Instantaneous Pitch-Drop Punch:**

   $$f_{\text{punch}}(t) = 110.0 + 45.0 \cdot e^{-35.0 t}\text{ Hz}$$

2. **Harmonic Reconstruction Stack:**

   $$y_{\text{bass}}(t) = E_{\text{bass}}(t) \cdot \Big(\sin(\phi_b) + 0.55\sin(1.5\phi_b) + 0.30\sin(2.0\phi_b)\Big)$$

   - $\phi_b$: `110 Hz` (2nd harmonic of `55 Hz`)
   - $1.5\phi_b$: `165 Hz` (3rd harmonic of `55 Hz`)
   - $2.0\phi_b$: `220 Hz` (4th harmonic of `55 Hz`)

3. **Per-Sample Envelope Decay:** $E_{\text{bass}}[n] = 0.9982 \cdot E_{\text{bass}}[n-1]$, initialized to $0.85 v$.

---

## 5. Stage 4: Anti-Fatigue One-Pole Warm Low-Pass Filter

Every voice passes through a velocity-mapped single-pole IIR low-pass filter to prevent harsh transients on open-ear transducers:

1. **Velocity-Mapped Cutoff Frequency ($f_c$):**

   $$f_c(v) = 900.0 + 5600.0 \cdot v^2\text{ Hz} \quad \big(\text{range: } 900\text{ Hz} \rightarrow 6500\text{ Hz ceiling}\big)$$

2. **Filter Coefficient ($\alpha_{\text{LP}}$):**

   $$\Delta t = \frac{1}{24000}, \qquad RC = \frac{1}{2\pi f_c(v)}, \qquad \alpha_{\text{LP}} = \frac{\Delta t}{RC + \Delta t}$$

3. **Difference Equation:**

   $$y_{\text{LP}}[n] = y_{\text{LP}}[n-1] + \alpha_{\text{LP}} \big(x[n] - y_{\text{LP}}[n-1]\big)$$

---

## 6. Stage 5: Organic 16-Step Loop Humanizer & Binaural Bed

### 6.1 Humanized Pattern Sequencer (`96 BPM` Default)

- **Step Resolution:** 16 sixteenth-note steps per bar (`samplesPerSixteenth = floor((60 / BPM / 4) * 24000)` = `3750` samples at `96 BPM`).
- **Micro-Timing Swing:** Each step boundary draws a fresh sample offset $\Delta n \in [-144, +144]$ samples (`±6.0 ms` at `24 kHz`).
- **Probabilistic Variation:**
  - **Playback Probability:** `85%` (`15%` organic ghost-note drop per repeat).
  - **Velocity Humanization:** Multiplies stored velocity by $U(0.92, 1.08)$ (`±8%`).
  - **Harmonic Ornamentation:** `12%` chance per repeat to shift the note up a consonant fifth (`1.5x` frequency).

### 6.2 Ambient Theta Binaural Bed (`enableAmbientBed = true`)

- **Left / Right Carrier Frequencies:** $f_L = f_{\text{root}}$ (`110 Hz`), $f_R = f_{\text{root}} + 4.0\text{ Hz}$ (`114 Hz` $\rightarrow$ `4 Hz` theta pulse).
- **Dynamic Interaction Swell:**

  $$g_{\text{bed}}[n] = 0.045 + 0.035 \cdot E_{\text{interact}}[n] \quad (\approx -24\text{ dBFS idle})$$

  - Each user strike adds $+0.35v$ to $E_{\text{interact}}$ (clamped to `1.0`), decaying smoothly per sample via $E_{\text{interact}}[n] = 0.99992 \cdot E_{\text{interact}}[n-1]$.

---

## 7. LEAF Audio Verification Assertions

- **Voice Ceiling (`L4`):** `getActiveVoiceCount() <= 6` at every frame under `40 Hz` stress-triggering.
- **Pitch Accuracy (`L2`):** Emitted `quantizedFreq` stays within `±15 cents` of `SCALE_RATIOS` targets when $\alpha = 0.85$.
- **Spectral Safety:** No oscillator partial exceeds `6500 Hz` (`Math.min(6500.0, freq * p.ratio)`).

## P3.3 material tuning deviations

| Parameter | Canonical | P3.3 implementation |
|---|---|---|
| Wood partial amplitudes | 0.65, 0.25, 0.10 | 0.65, 0.22, 0.045 |
| Wood decay rates (s⁻¹) | 11, 22, 38 | 19, 42, 70 |
| Wood low-pass cutoff (Hz) | 900 + 5600v² | 650 + 2350v² |
| Glass partial amplitudes | 0.55, 0.32, 0.18 | 0.52, 0.36, 0.24 |
| Glass decay rates (s⁻¹) | 2.6, 4.1, 6.8 | 2.6, 3.55, 4.8 |

Partial ratios, oscillator onset, glass filtering, and the wood phantom-bass generator retain their canonical values. The P3.2 master gain still follows the existing soft limiter.

## P5 demo materials

The Preview layout is Wood (110 Hz), Glass (330 Hz), and Metal (440 Hz) across the top, then Fabric (165 Hz) and Plastic (220 Hz) below. Metal and Fabric use the canonical material coefficients. Wood and Glass keep the approved P3.3 defaults.

Plastic uses the recovered stiffness (290 N/m), linear density (0.016 kg/m), coupling damping (6.2), and modal ratios (1.00, 1.85, 3.12). The canonical spec leaves its partial amplitudes and decay rates open. P5 uses amplitudes **0.62, 0.28, 0.10** and decay rates **11.5, 21, 35 s⁻¹** for a short, hollow strike. Plastic uses the standard velocity-mapped filter. Phantom bass stays assigned to percussive Wood and Fabric strikes.

## P5.1 material identities

The table gives the P5.1 implementation values. The modal attack ramps linearly over the listed time. The low-pass cutoff is base + range × velocity². For rows with an impact, the procedural bipolar transient is level × velocity × x(2 − x)e⁻ˣ, where x is time in seconds × rate.

| Material | Modal ratios | Amplitudes | Decays (s⁻¹) | Attack (ms) | Cutoff base + range (Hz) | Impact level / rate (s⁻¹) |
|---|---|---|---|---:|---|---|
| Wood | 1, 2.76, 5.4 | 0.63, 0.29, 0.035 | 19, 35, 70 | 1.6 | 650 + 2350 | — |
| Glass | 1, 2.32, 4.18 | 0.40, 0.29, 0.27 | 4.1, 3.8, 5.25 | 7 | 1200 + 5300 | — |
| Metal | 1, 2.68, 5.18 | 0.46, 0.38, 0.20 | 1.45, 1.9, 2.7 | 2.4 | 1250 + 5250 | 0.16 / 1100 |
| Fabric | 1, 1.5, 2.1 | 0.44, 0.055, 0.012 | 38, 70, 105 | 7 | 260 + 430 | 0.72 / 225 |
| Plastic | 1, 1.85, 3.12 | 0.40, 0.34, 0.15 | 24, 34, 58 | 0.8 | 850 + 2300 | 0.65 / 850 |

Fabric uses the low-passed impact for its thump. Wood retains the phantom-bass exciter. The demo pitches, bridge physics, and master level control keep their prior settings.

## P5.2 instrument voices

The following recipes supersede the P5.1 material table. The three melodic demo notes form an A-major voicing at the default tuning. They use the existing quantizer for direct notes, bridge plucks, and sympathetic replies.

| Anchor | Demo pitch | Synthesis and articulation | Cutoff base + velocity² range (Hz) | Maximum voice duration |
|---|---:|---|---|---:|
| Wood, kalimba/marimba | 220 Hz (A3) | Three bar modes at 1, 2.98, and 5.85× the tuned note, with decay rates 5.6, 17, and 37 s⁻¹. A short filtered noise tap excites the melody. | 900 + 3000 | 1.35 s |
| Glass, crystal chime | 550 Hz (C♯5) | Phase modulation at 3.83× adds bright sidebands to carriers at 1 and 2.01×. An 8.3 ms attack softens the strike, and the modulation fades faster than the ringing carriers. | 2200 + 4300 | 2.40 s |
| Metal, handpan | 330 Hz (E4) | Harmonic membrane modes at 1, 2, and 3×, a 3.1 Hz beat on the sustained body, and a short filtered strike. | 1350 + 5150 | 4.10 s |
| Fabric, soft kick | 165 Hz nominal | A sine body sweeps from 160.5 Hz toward 82.5 Hz at the demo pitch with a 46 s⁻¹ sweep rate. Its second and third harmonics carry the attack on small speakers. | 280 + 1200 | 0.75 s |
| Plastic, electronic percussion | 440 Hz nominal | A 67 s⁻¹ pitch sweep from 726 Hz toward 352 Hz at the demo pitch, odd harmonics, and a high-passed procedural noise burst. | 1750 + 4250 | 0.46 s |

The previous Wood phantom-bass exciter is retired in favor of its tuned bar body. Fabric's low body and audible overtones come from the same swept oscillator. The six-slot pool, soft clipper, RMS control, bridge model, and resonance routing stay in place.
