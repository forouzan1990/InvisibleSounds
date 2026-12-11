# InvisibleSound

InvisibleSound is a spatial musical instrument for SPECS. Connect musical anchors with elastic strings, strum and fret them, and record loops. Draw Resonance Pools on surfaces and play them as tuned drums. Strings can send a sympathetic note and amber pulse to a connected anchor.

## Setup

1. Clone this repository and open `InvisibleSound.esproj` in Lens Studio **5.25.2**. The verified build used **5.25.2.26120502** and **InteractionKit 4.0.0**. The scene, asset metadata, and native packages are bundled.
2. Verify the project targets **SPECS**, then run and focus **Preview 1**. The original world-tracked stereo camera is the default in Preview and on SPECS. Anchors, strings, and drums share that view. Desktop anchor placement uses a fixed simulated plane. For mouse-only drum testing, enable **Desktop Top Down** on the **Resonance Pools D1** object in the Inspector, then refresh Preview.
3. The workspace starts empty. Turn on `spawnDefaultDemoAnchors` in the `AcousticEnsembleBootstrap` Inspector to start with the five demo anchors. During a session, use **Anchors → Workspace → Reset Empty** or **Reset Demo**.
4. Follow the [SPECS hardware test](#specs-hardware-test) to validate on the device.

The project regenerates local caches and scripting references on open. The included asset and scene structure is listed in the [file manifest](docs/FILE-MANIFEST.md).

## Desktop Preview controls

| Action | Control |
|---|---|
| Place an anchor | Click **Anchors** or press **N**. Press **1–5** for Wood, Glass, Metal, Fabric, or Plastic, respectively. Press **B** to switch Surface/Free. Both modes use the Preview plane. Click to commit the ghost ring. |
| Move or remove a placed anchor | In **Anchors**, press **M**, click the anchor, then click its new location. Press **Backspace**, then click an anchor to remove it. The placement-tool and Material orbs also cycle their choices. |
| Return to playing | Click **Done** or press **N**. |
| Strike, connect, and strum | Click an anchor to strike it. Left-drag from one anchor to another and release to connect. Left-drag across strings to strum. |
| Stretch a string | In playing mode, press **M**, then drag an anchor. Excessive stretch snaps the bridge. |
| Fret and add vibrato | Hover a fret marker and press **F**. Press **P** to pluck the held fret. Move the pointer across the string to bend the ringing note. Press **F** again to release. |
| Slice or unhook | Hold **X** before a quick left-drag across a string to cut the first bridge crossed. Double-click one strand within **300 ms** to unhook it. |
| Record and play | Click **Loop** or press **L** to cycle record, play, and overdub. **Space** pauses or resumes. **Clear** or **C** clears the loop and preserves bridges. |
| Change mood or reset | **Mood** cycles Pentatonic, Lydian, and Dorian. **R** resets the selected workspace. **Anchors → Workspace** switches between an empty and demo reset. |

## SPECS controls

Face your non-dominant palm toward you to show the menu. Tap its orbs with your dominant index finger.

| Action | Gesture |
|---|---|
| Place, move, or remove | Tap **Anchors**. The placement-tool orb cycles Place Surface, Place Free, Move Surface, Move Free, and Remove. **Material** cycles the five instruments. Lower your palm, aim, then pinch and release to confirm. Surface aligns the ghost to the hit normal. Free uses the dominant pinch position in world space. Move takes two confirmations, first the anchor and then its destination. Tap **Done** to return to playing. |
| Strike, connect, and strum | Poke an anchor to strike it. Pinch near an anchor, drag to the amber dock ring at another anchor, and release. Sweep your dominant index finger across one or more strings to strum. |
| Fret and add vibrato | Pinch the string with your non-dominant hand and pluck with the dominant index finger. Wiggle the fretting pinch across the string to bend the pitch. Open the pinch to release. |
| Slice or unhook | Hold a spread index-and-middle-finger scissors pose, with ring and pinky curled, and swipe quickly across a string. Double-pinch the selected strand within **300 ms** to unhook it. |
| Record, play, or clear | Tap **Loop** to cycle record, play, and overdub. Hold **Loop** for about **0.55 s** to pause or resume. **Clear** clears music and preserves bridges. |
| Change mood or reset | Tap **Mood** to cycle scales. Use **Anchors → Workspace → Reset Empty / Reset Demo** to reset. |

## Resonance Pools

Draw up to three drums on horizontal, vertical, or inclined surfaces. Each drum has five zones from center to rim, **A, B, C♯, E, F♯**. The first drum starts at A2, the second at A3, and the third at A4. Strikes produce ripples clipped at the rim. Play A–C♯–E or F♯–A–C♯ in any octave within 600 ms to send golden ripples from the three hit points.

| Mode | Controls |
|---|---|
| Desktop top-down | Enable **Desktop Top Down**. Left-drag a closed circle in empty space. Click a drum or Shift-click for a stronger strike. **R** resets the drums and **Z** toggles the debug grid. |
| SPECS | Hold thumb to middle finger on either hand and trace a circle with your free index fingertip. Release to place. Tap with either index finger and withdraw before tapping again. Hold the drawing gesture with both hands for 0.8 seconds to reset the drums. |

All three drums use `TomH_HitS_v3_rr1_Mid.wav`, an acoustic tom stick hit recorded by Versilian Studios and the Versilian Community Sample Library contributors under **CC0 1.0**. Its fifteen tuned variations are bundled with the project. [Source recording](https://github.com/sgossner/VCSL/blob/c1ea7bcc3c7309650ab0da9d15c9cd1fbc4a4c7e/Membranophones/Struck%20Membranophones/Tom%201/Stick/TomH_HitS_v3_rr1_Mid.wav) · [Library and license](https://github.com/sgossner/VCSL) · [Audio and tuning details](docs/RESONANCE-POOLS-AUDIO.md)

## Architecture

- **Placement and input** — `SurfaceAnchorPlacement` uses World Query in Surface mode and an interaction position in Free mode. Both create session-local anchors in world space. Any material can repeat within the five-placement cap. `SpatialHandRouter` and `DesktopPreviewInput` route native and editor input to shared actions.
- **Physics and visuals** — `AcousticEnsembleBootstrap` registers up to five placed anchors alongside the optional demo. `TensionBridgeController` converts scene centimeters to meters for string physics, handles up to eight bridges, and schedules sympathetic replies. `BridgeVisualizer` pools strands, fret markers, pulses, and recoil effects.
- **Audio and loops** — `ModalSynthEngine` streams 24 kHz mono PCM with six voices. Wood is a kalimba/marimba, Glass a crystal chime, Metal a handpan, Fabric a soft kick, and Plastic electronic percussion. The 16-step sequencer runs at 96 BPM. Direct strikes and plucks are recorded. Playback can launch sympathetic replies. Removing an anchor prunes its bridge and loop references.
- **Drums** — Resonance Pools shares the World Query infrastructure with anchor placement. A drum locks its surface plane on drawing start and keeps its world pose. On SPECS the drums and strings share one six-voice mixer and limiter.

Implementation details and historical design decisions are documented in the [project handoff](docs/PROJECT-HANDOFF.md) and [audio reference](docs/AUDIO-DSP-SPEC.md).

## Verification

**P9 scripted Desktop Preview passed.** The integration run covered placement and material routing, linking, moving, fretting and vibrato, strumming and cutting, loop recording and transport, anchor removal, and both workspace resets. Mocked World Query covered valid and invalid hits, stale results, and tracking loss. The final project compiled, saved, and restarted Preview cleanly after probe removal.

| P9 stress and cleanup | Result |
|---|---|
| Workload | 480 strikes at 40/s, ten anchors, and eight bridges |
| Worst rolling one-second PCM RMS | **−12.87 dBFS** |
| Polyphony and output | **Six voices**, no clipping, and no audio sink stops during the run |
| Desktop stress frame time | **101 ms p95** |
| Object cleanup | Thirty placement/removal cycles retained zero extra scene objects |

**Desktop Preview:** Automated mouse and keyboard tests passed for top-down drawing, Shift-click, both chords, and reset. The default stereo view also supported placing and connecting anchors with the Desktop controls.

**Simulated spatial Preview:** A connected string and three drums played in the same scene. Simulated horizontal, vertical, and inclined drums kept their world poses through camera movement. Checks covered all fifteen zones, independent hands, tracking loss, invalid hits, reset, and input priority for menus, placement, and strings.

| Drum validation | Result |
|---|---|
| 15 decoded pitches | Within **0.026 cents** of equal temperament |
| Top-down stress | 120 strong strikes at 40/s, **−17.21 dBFS RMS**, **39.1 ms p95** |
| Spatial mixed stress | 120 drum strikes and 12 original instrument notes, **−16.80 dBFS RMS**, **81.9 ms p95** |
| Both stress runs | **Six voices**, no clipping |

**Pending manual and hardware validation** — Final Desktop hands-on controls and listening sign-off, physical SPECS gestures and surface acquisition, world stability during head movement and relocalization, audible device playback, and device frame time, memory, and thermal profiling.

## SPECS hardware test

1. Connect an awake device to Lens Studio, choose **Preview Lens**, and open the draft on SPECS. [Snap device setup](https://www.developers.snap.com/spectacles/get-started/start-building/connecting-lens-studio-to-spectacles) · [Running a draft](https://www.developers.snap.com/spectacles/get-started/start-building/test-lens-on-spectacles)
2. Place two anchors and connect them. Exit anchor placement, then hold thumb to middle finger and trace with the free index fingertip on a tabletop, wall, and inclined surface. Release to place each circle. Move your head and verify the drums stay fixed.
3. Tap and withdraw with both hands. Check all five zones, audible playback, and golden chord ripples. Open anchor placement and try the drawing pose, then try latching, cutting, and unhooking a string near a drum. Each gesture should affect its intended instrument.
4. Lose tracking during a stroke and aim off a surface before trying again. Verify no drum is created in either case. Hold the drawing gesture with both hands for 0.8 seconds and check that only the drums reset.
