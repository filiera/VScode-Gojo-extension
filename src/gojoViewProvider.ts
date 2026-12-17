import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { DialogueContext, DialogueProvider } from './dialogue/types';
import {
  HostToWebviewMessage,
  SpriteSheetMeta,
  WebviewConfig,
  WebviewToHostMessage,
} from './protocol';

export class GojoViewProvider implements vscode.WebviewViewProvider {
  public static readonly viewType = 'gojoCompanion.view';

  private view?: vscode.WebviewView;
  private isWebviewReady = false;
  private spriteMeta: SpriteSheetMeta;

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly dialogueProvider: DialogueProvider
  ) {
    const metaPath = path.join(extensionUri.fsPath, 'media', 'gojo-sprites.json');
    this.spriteMeta = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as SpriteSheetMeta;
  }

  public resolveWebviewView(
    webviewView: vscode.WebviewView,
    _context: vscode.WebviewViewResolveContext,
    _token: vscode.CancellationToken
  ): void {
    this.view = webviewView;
    this.isWebviewReady = false;

    webviewView.webview.options = {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.joinPath(this.extensionUri, 'media')],
    };

    webviewView.webview.html = this.getHtml(webviewView.webview);

    webviewView.webview.onDidReceiveMessage((msg: WebviewToHostMessage) => {
      void this.handleWebviewMessage(msg);
    });

    webviewView.onDidDispose(() => {
      this.view = undefined;
      this.isWebviewReady = false;
    });
  }

  public pushConfigUpdate(): void {
    this.postMessage({
      type: 'configUpdate',
      config: this.readConfig(),
    });
  }

  public pushDebugSelection(
    payload: Extract<HostToWebviewMessage, { type: 'debugSelection' }>
  ): void {
    this.postMessage(payload);
  }

  public async sayDialogue(context: DialogueContext): Promise<void> {
    if (!this.view || !this.isWebviewReady) {
      return;
    }
    const response = await this.fetchDialogueWithThinkingIndicator(context);
    this.postMessage({
      type: 'speak',
      text: response.text,
      auraBurst: response.auraBurst,
    });
  }

  public async floatToLineAndReact(
    normalizedY: number,
    lineNumber: number,
    context: DialogueContext
  ): Promise<void> {
    if (!this.view || !this.isWebviewReady) {
      return;
    }

    // Start floating immediately so Gojo glides to the line while any future LLM thinks!
    this.postMessage({
      type: 'gotoLine',
      normalizedY,
      lineNumber,
      auraBurst: true,
    });

    const response = await this.fetchDialogueWithThinkingIndicator(context);
    this.postMessage({
      type: 'speak',
      text: response.text,
      auraBurst: response.auraBurst,
    });
  }

  private async handleWebviewMessage(msg: WebviewToHostMessage): Promise<void> {
    switch (msg.type) {
      case 'ready': {
        this.isWebviewReady = true;
        if (!this.view) {
          return;
        }
        const spriteUri = this.view.webview.asWebviewUri(
          vscode.Uri.joinPath(this.extensionUri, 'media', 'gojo-sprites.png')
        );
        this.postMessage({
          type: 'init',
          spriteUrl: spriteUri.toString(),
          spriteMeta: this.spriteMeta,
          config: this.readConfig(),
        });
        // Friendly greeting shortly after Gojo appears
        setTimeout(() => {
          void this.sayDialogue({ trigger: 'greeting' });
        }, 900);
        break;
      }
      case 'requestIdleDialogue': {
        await this.sayDialogue({ trigger: 'idle' });
        break;
      }
      case 'clickedGojo': {
        await this.sayDialogue({ trigger: 'click' });
        break;
      }
    }
  }

  private async fetchDialogueWithThinkingIndicator(context: DialogueContext) {
    let showedThinking = false;
    const thinkingTimer = setTimeout(() => {
      showedThinking = true;
      this.postMessage({ type: 'thinking', active: true });
    }, 180);

    try {
      return await this.dialogueProvider.getResponse(context);
    } finally {
      clearTimeout(thinkingTimer);
      if (showedThinking) {
        this.postMessage({ type: 'thinking', active: false });
      }
    }
  }

  private readConfig(): WebviewConfig {
    const cfg = vscode.workspace.getConfiguration('gojoCompanion');
    return {
      idleChatterIntervalSeconds: cfg.get<number>('idleChatterIntervalSeconds', 22),
      enableBlueAura: cfg.get<boolean>('enableBlueAura', true),
      spriteScale: cfg.get<number>('spriteScale', 0.72),
      debugOverlay: cfg.get<boolean>('debugOverlay', true),
    };
  }

  private postMessage(message: HostToWebviewMessage): void {
    if (this.view && this.isWebviewReady) {
      void this.view.webview.postMessage(message);
    }
  }

  private getHtml(webview: vscode.Webview): string {
    const scriptUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this.extensionUri, 'media', 'webview.js')
    );
    const nonce = getNonce();

    return /* html */ `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${webview.cspSource}; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}';" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Gojo Satoru Companion</title>
  <style nonce="${nonce}">
    * {
      box-sizing: border-box;
      margin: 0;
      padding: 0;
    }
    html, body {
      width: 100%;
      height: 100%;
      overflow: hidden;
      background: transparent;
      user-select: none;
      font-family: var(--vscode-font-family, system-ui, sans-serif);
      color: var(--vscode-foreground, #e5e7eb);
    }
    #stage {
      position: relative;
      width: 100%;
      height: 100%;
      overflow: hidden;
    }
    canvas#gojoCanvas {
      display: block;
      width: 100%;
      height: 100%;
      cursor: pointer;
    }
    #speechBubble {
      position: absolute;
      left: 10px;
      right: 10px;
      max-width: 240px;
      margin: 0 auto;
      padding: 8px 11px;
      border-radius: 12px;
      background: var(--vscode-editorHoverWidget-background, #1e2430);
      border: 1px solid rgba(96, 185, 255, 0.55);
      box-shadow: 0 4px 16px rgba(0, 0, 0, 0.35), 0 0 12px rgba(56, 189, 248, 0.22);
      color: var(--vscode-editorHoverWidget-foreground, #f1f5f9);
      font-size: 12px;
      line-height: 1.38;
      text-align: center;
      pointer-events: none;
      opacity: 0;
      transform: translateY(6px) scale(0.96);
      transition: opacity 180ms ease, transform 180ms ease;
      word-wrap: break-word;
      z-index: 10;
    }
    #speechBubble.visible {
      opacity: 1;
      transform: translateY(0) scale(1);
    }
    #speechBubble::after {
      content: '';
      position: absolute;
      left: var(--tail-x, 50%);
      transform: translateX(-50%);
      width: 0;
      height: 0;
      border-left: 6px solid transparent;
      border-right: 6px solid transparent;
    }
    #speechBubble.tail-bottom::after {
      bottom: -7px;
      border-top: 7px solid rgba(96, 185, 255, 0.7);
    }
    #speechBubble.tail-top::after {
      top: -7px;
      border-bottom: 7px solid rgba(96, 185, 255, 0.7);
    }
    #lineTag {
      position: absolute;
      left: 6px;
      padding: 2px 6px;
      border-radius: 999px;
      font-size: 10px;
      font-weight: 600;
      letter-spacing: 0.02em;
      background: rgba(56, 189, 248, 0.16);
      border: 1px solid rgba(56, 189, 248, 0.45);
      color: #7dd3fc;
      pointer-events: none;
      opacity: 0;
      transition: opacity 220ms ease;
      z-index: 5;
    }
    #lineTag.visible {
      opacity: 1;
    }
    #debugHud {
      position: absolute;
      top: 6px;
      right: 6px;
      padding: 5px 8px;
      border-radius: 6px;
      background: rgba(15, 23, 42, 0.78);
      border: 1px solid rgba(148, 163, 184, 0.35);
      border-left: 3px solid var(--phase-color, #94a3b8);
      color: #e2e8f0;
      font-family: var(--vscode-editor-font-family, monospace);
      font-size: 10px;
      line-height: 1.4;
      pointer-events: none;
      white-space: pre;
      z-index: 20;
      display: none;
    }
    #debugHud.visible {
      display: block;
    }
  </style>
</head>
<body>
  <div id="stage">
    <canvas id="gojoCanvas"></canvas>
    <div id="speechBubble" class="tail-bottom"></div>
    <div id="lineTag"></div>
    <div id="debugHud"></div>
  </div>
  <script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
  }
}

function getNonce(): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let result = '';
  for (let i = 0; i < 32; i++) {
    result += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return result;
}
