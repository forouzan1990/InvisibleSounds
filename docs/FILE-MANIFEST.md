<!-- Recovered verbatim from "Invisible Sound Guide.pdf", pages 85-87. Hard line wraps removed; wording unchanged. -->
# File Manifest & Scene Hierarchy Contract

## 1. Existing Core Modules (DO NOT REWRITE LOGIC)

- `Assets/Scripts/ModalSynthEngine.ts`
  - Inputs: `audioOutputAsset: AudioTrackAsset`, `audioComponent: AudioComponent`
  - Key Methods: `triggerNote(rawFreq, velocity, material, isPercussive, recordToLoop)`, `toggleLoopRecording()`, `cycleScaleMood()`, `clearAllLoops()`, `getActiveVoiceCount()`
- `Assets/Scripts/TensionBridgeController.ts`
  - Inputs: `baseTension`, `betaStiffening`, `maxStrain`, `latchRadius`, `harmonicSnapAlpha`, `couplingEfficiency`
  - Key Methods: `setAudioDelegate(delegate)`, `registerAnchor(node)`, `findDockCandidate(...)`, `tryLatchBridge(...)`, `notifyObjectPoked(...)`, `evaluateFingerPluck(...)`
- `Assets/Scripts/BridgeVisualizer.ts`
  - Inputs: `bridgeController`, `anchorNodePrefab`, `strandSegmentPrefab`, `pulseBeadPrefab`
  - Key Methods: `setPinchProximityPosition(worldPos)`, `setDragPreview(active, sourceAnchorId, handWorldPos)`

## 2. Modules to Scaffold via CLAD MCP

- `Assets/Scripts/SpatialHandRouter.ts`
  - Connects SIK 4.0+ hand tracking (left/right pinch & index tip) + World Query / Surface Anchor placement to `TensionBridgeController` and `BridgeVisualizer`.
  - Handles the **3-Second Affordance Lifecycle** (`Scan` -> `PinchProximity` -> `DragPreview` -> `Latch/Poke` -> `PalmUpMicroMenu`).
  - Palm-Up Menu activates only when non-dominant palm normal dot product with HMD forward/down vector exceeds `0.75`, revealing 3 orbs (`LoopToggle`, `ScaleMood`, `ClearAll`).
- `Assets/Scripts/AcousticEnsembleBootstrap.ts`
  - Single entry point attached to root `AcousticEnsembleRoot`.
  - Implements `ModalAudioDelegate` to bridge `TensionBridgeController` callbacks directly into `ModalSynthEngine.triggerNote(...)`.
  - Spawns initial demo anchors (e.g., `Table_Wood` and `Glass_Cup`) in Preview/LEAF mode when physical world mesh is unavailable.

## 3. Required Lens Studio Scene Hierarchy (Created via CLAD MCP)

- `AcousticEnsembleRoot` (`AcousticEnsembleBootstrap`)
  - `ModalAudioEngine` (`AudioComponent` + `ModalSynthEngine` wired to `ProceduralAudioOutput`)
  - `BridgeSystem` (`TensionBridgeController` + `BridgeVisualizer` wired to `AnchorDotPrefab`, `StrandSegPrefab`, `PulseBeadPrefab`)
  - `HandInteractionSystem` (`SpatialHandRouter`)
  - `PalmMicroMenu` (3 child orb SceneObjects: `Orb_Loop`, `Orb_Mood`, `Orb_Clear`)
