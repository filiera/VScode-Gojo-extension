# VScode-Gojo-extension

Your very own walking, floating **Gojo Satoru** companion living in VS Code's **Secondary Side Bar**!

## Features

- **Secondary Side Bar Companion:** Gojo hangs out on the right side of VS Code, walking along the bottom, idling, and occasionally levitating around the sidebar.
- **Reacts to Highlighted Code:** When you highlight lines in your editor, Gojo occasionally floats up/down to match that line's height on screen, turns to look at your code, and drops a comment.
- **Limitless Floating & Blue Aura:** Smooth vertical bobbing/wobble while floating plus an occasional glowing blue cursed-energy aura (with rising wisps!).
- **Interactive:** Click Gojo directly for a cheeky reaction, or use Command Palette actions.
- **LLM-Ready Architecture:** Dialogue is isolated behind a `DialogueProvider` interface (`src/dialogue/types.ts`), with a starter `src/dialogue/llmDialogueProvider.ts` ready for Gemini, OpenAI, Anthropic, or local Ollama later.

## Getting Started

### Prerequisites

- **Node.js 18+** (recommended LTS)
- **VS Code 1.106+** (required for native `viewsContainers.secondarySideBar` support)
  - *Tip:* If you're on an older VS Code version, change `"secondarySideBar"` to `"activitybar"` in `package.json`, then drag the Gojo view into the right Secondary Side Bar manually.

### Run & Test Locally

```bash
npm install
npm run compile
```

Then open this folder in VS Code and press **`F5`** to launch an **Extension Development Host** window.

In the new VS Code window:
1. Open the **Secondary Side Bar** on the right (`Ctrl+Alt+B` / `Cmd+Alt+B`) and select **Gojo Companion** — or run **`Gojo: Open Companion`** from the Command Palette (`Ctrl+Shift+P` / `Cmd+Shift+P`).
2. Highlight some lines of code to see Gojo float over and react, or run **`Gojo: Float to Highlighted Line`** / **`Gojo: Say Something Random`** anytime.

## Settings

Search for `gojoCompanion` in VS Code Settings to customize:

- `gojoCompanion.selectionReactionChance` (default `0.45`): How often Gojo floats over when you highlight code.
- `gojoCompanion.selectionCooldownSeconds` (default `8`): Minimum seconds between automatic selection reactions.
- `gojoCompanion.idleChatterIntervalSeconds` (default `22`): Average seconds between random idle quips.
- `gojoCompanion.enableBlueAura` (default `true`): Toggle the occasional blue Limitless aura while floating.
- `gojoCompanion.spriteScale` (default `0.72`): Adjust Gojo's size inside the sidebar.

## Re-extracting Sprites

`media/gojo-sprites.png` and `media/gojo-sprites.json` are generated from `Gojo_Sprite.png` using a zero-dependency Python script:

```bash
npm run extract-sprites
```

## Plugging in an LLM Later

See `src/dialogue/llmDialogueProvider.ts`. Implement `getResponse(context)` using your preferred LLM API and swap `StaticDialogueProvider` for `LlmDialogueProvider` in `src/extension.ts`. The webview already supports an automatic `"..."` thinking bubble while waiting for async responses!

## Credits & Attribution

- Satoru Gojo walking sprite sheet generated with [Easy-Peasy.AI](https://easy-peasy.ai/) ([source image](https://easy-peasy.ai/ai-image-generator/images/satoru-gojo-sprite-sheet-784f55e4-af16-479a-9a42-fead6cbf3a27)).
