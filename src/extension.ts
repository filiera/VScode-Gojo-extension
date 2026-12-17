import * as path from 'path';
import * as vscode from 'vscode';
import { StaticDialogueProvider } from './dialogue/staticDialogueProvider';
import { DialogueContext } from './dialogue/types';
import { GojoViewProvider } from './gojoViewProvider';

export function activate(context: vscode.ExtensionContext): void {
  const dialogueProvider = new StaticDialogueProvider();
  const viewProvider = new GojoViewProvider(context.extensionUri, dialogueProvider);

  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(GojoViewProvider.viewType, viewProvider, {
      webviewOptions: {
        retainContextWhenHidden: true,
      },
    })
  );

  // Commands
  context.subscriptions.push(
    vscode.commands.registerCommand('gojoCompanion.focus', async () => {
      await vscode.commands.executeCommand('gojoCompanion.view.focus');
    }),
    vscode.commands.registerCommand('gojoCompanion.saySomething', async () => {
      await viewProvider.sayDialogue({ trigger: 'idle' });
    }),
    vscode.commands.registerCommand('gojoCompanion.summonToSelection', async () => {
      const editor = vscode.window.activeTextEditor;
      if (!editor) {
        await viewProvider.sayDialogue({ trigger: 'idle' });
        return;
      }
      const { normalizedY, lineNumber, dialogueContext } = buildSelectionPayload(editor);
      await viewProvider.floatToLineAndReact(normalizedY, lineNumber, dialogueContext);
    }),
    vscode.commands.registerCommand('gojoCompanion.toggleDebug', async () => {
      const cfg = vscode.workspace.getConfiguration('gojoCompanion');
      const current = cfg.get<boolean>('debugOverlay', true);
      await cfg.update('debugOverlay', !current, vscode.ConfigurationTarget.Global);
    })
  );

  // Live settings sync
  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('gojoCompanion')) {
        viewProvider.pushConfigUpdate();
      }
    })
  );

  // Occasionally float over to highlighted code
  let selectionDebounce: ReturnType<typeof setTimeout> | undefined;
  let lastReactionTime = 0;

  const sendSelectionDebug = (editor: vscode.TextEditor, status: string): void => {
    const info = buildSelectionPayload(editor);
    const sel = editor.selection;
    const text = editor.document.getText(sel).trim();
    viewProvider.pushDebugSelection({
      type: 'debugSelection',
      lineNumber: info.lineNumber,
      endLineNumber: sel.end.line + 1,
      isEmpty: sel.isEmpty,
      charCount: text.length,
      visibleTopLine: info.visibleTopLine,
      visibleBottomLine: info.visibleBottomLine,
      normalizedY: info.normalizedY,
      status,
    });
  };

  context.subscriptions.push(
    vscode.window.onDidChangeTextEditorSelection((event) => {
      const editor = event.textEditor;
      const selection = event.selections[0];

      // Only react when the user actually highlights something (not plain cursor movement)
      if (!selection || selection.isEmpty) {
        sendSelectionDebug(editor, 'skip: cursor only (select text)');
        return;
      }

      sendSelectionDebug(editor, 'debouncing (450ms)...');

      if (selectionDebounce) {
        clearTimeout(selectionDebounce);
      }

      selectionDebounce = setTimeout(() => {
        const activeEditor = vscode.window.activeTextEditor;
        if (!activeEditor || activeEditor !== editor) {
          sendSelectionDebug(editor, 'skip: editor lost focus');
          return;
        }
        const currentSelection = activeEditor.selection;
        if (currentSelection.isEmpty) {
          sendSelectionDebug(activeEditor, 'skip: selection cleared');
          return;
        }

        const selectedText = activeEditor.document.getText(currentSelection).trim();
        if (selectedText.length < 2) {
          sendSelectionDebug(activeEditor, 'skip: < 2 chars');
          return;
        }

        const cfg = vscode.workspace.getConfiguration('gojoCompanion');
        const cooldownMs = cfg.get<number>('selectionCooldownSeconds', 8) * 1000;
        const chance = cfg.get<number>('selectionReactionChance', 0.45);

        const now = Date.now();
        const remainingMs = cooldownMs - (now - lastReactionTime);
        if (remainingMs > 0) {
          sendSelectionDebug(
            activeEditor,
            `skip: cooldown (${(remainingMs / 1000).toFixed(1)}s left)`
          );
          return;
        }
        const roll = Math.random();
        if (roll > chance) {
          sendSelectionDebug(
            activeEditor,
            `skip: rng (${roll.toFixed(2)} > ${chance.toFixed(2)})`
          );
          return;
        }

        lastReactionTime = now;
        const { normalizedY, lineNumber, dialogueContext } = buildSelectionPayload(activeEditor);
        sendSelectionDebug(activeEditor, `TRIGGERED! (rng ${roll.toFixed(2)} <= ${chance.toFixed(2)})`);
        void viewProvider.floatToLineAndReact(normalizedY, lineNumber, dialogueContext);
      }, 450);
    })
  );

  context.subscriptions.push({
    dispose: () => {
      if (selectionDebounce) {
        clearTimeout(selectionDebounce);
      }
    },
  });
}

function buildSelectionPayload(editor: vscode.TextEditor): {
  normalizedY: number;
  lineNumber: number;
  visibleTopLine: number;
  visibleBottomLine: number;
  dialogueContext: DialogueContext;
} {
  const selection = editor.selection;
  const visible = editor.visibleRanges[0];
  const topLine = visible ? visible.start.line : Math.max(0, selection.start.line - 10);
  const bottomLine = visible
    ? Math.max(visible.end.line, topLine + 1)
    : topLine + 30;

  const midLine = Math.floor((selection.start.line + selection.end.line) / 2);
  const rawY = (midLine - topLine) / Math.max(1, bottomLine - topLine);
  const normalizedY = Math.max(0.1, Math.min(0.9, rawY));

  const selectedText = editor.document.getText(selection).trim();
  const lineCount = selection.end.line - selection.start.line + 1;

  const dialogueContext: DialogueContext = {
    trigger: 'selection',
    selectedText: selectedText.slice(0, 1000),
    languageId: editor.document.languageId,
    fileName: path.basename(editor.document.fileName),
    lineNumber: selection.start.line + 1,
    lineCount,
  };

  return {
    normalizedY,
    lineNumber: selection.start.line + 1,
    visibleTopLine: topLine + 1,
    visibleBottomLine: bottomLine + 1,
    dialogueContext,
  };
}

export function deactivate(): void {
  // Nothing to clean up manually; all disposables are registered on context.subscriptions.
}
