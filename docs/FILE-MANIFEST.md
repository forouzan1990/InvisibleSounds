# Project file manifest

Open `InvisibleSound.esproj` with the adjacent `Assets` and `Packages` directories intact. Lens Studio resolves scene, script, and asset references through their matching `.meta` files.

| Path | Contents |
|---|---|
| `InvisibleSound.esproj`, `Assets/Scene.scene` | SPECS project manifest and saved scene |
| `Assets/Scripts/` | Seven TypeScript modules and their metadata |
| `Assets/Audio/` | `ProceduralAudioOutput` and its metadata |
| `Assets/Prefabs/`, `Assets/Meshes/`, `Assets/Materials/`, `Assets/Render/` | Anchor, strand and pulse prefabs, meshes, emissive materials, shaders, and render assets |
| `Packages/` | InteractionKit, UIKit, Motion, and Icons native packages with metadata |
| `tsconfig.json`, `jsconfig.json` | Project scripting configuration |
| `docs/` | Current handoff, audio and visual references, P9 test status, and recovered design material |
| `recovered/`, `prompts/` | Historical code and recovery prompts |

## Saved scene

- **Camera Object** has world device tracking. **Lighting**, **ThemeManager**, and **InteractionKit** retain the project setup.
- **AcousticEnsembleRoot** hosts `AcousticEnsembleBootstrap`. **ModalAudioEngine** pairs `ModalSynthEngine` with the procedural track's audio component. **BridgeSystem** binds the controller and visualizer to the reusable prefabs. **HandInteractionSystem** binds the native hand router and the editor adapter. **PalmMicroMenu** supplies the authored Loop, Mood, and Clear orbs. The Anchors orb and labels are created by the router at runtime.
- The bootstrap creates demo anchors when enabled. Surface placement registers session-local anchors with the same controller and visualizer. The visualizer preallocates its strand, fret marker, pulse, and recoil slots.

Lens Studio regenerates `Cache` and `Support`. Local preferences, session settings, debug keys, logs, recovery archives, and verification probes are excluded by the repository's packaging rules.
