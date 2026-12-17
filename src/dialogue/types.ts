export type DialogueTrigger = 'idle' | 'selection' | 'click' | 'greeting';

export interface DialogueContext {
  trigger: DialogueTrigger;
  selectedText?: string;
  languageId?: string;
  fileName?: string;
  /** 1-based line number in the active editor */
  lineNumber?: number;
  /** Number of lines highlighted */
  lineCount?: number;
}

export interface DialogueResponse {
  text: string;
  /** Triggers an extra Limitless blue aura burst while Gojo speaks */
  auraBurst?: boolean;
}

/**
 * Clean abstraction for Gojo's dialogue brain.
 * Currently backed by StaticDialogueProvider; swap in LlmDialogueProvider later!
 */
export interface DialogueProvider {
  getResponse(context: DialogueContext): Promise<DialogueResponse>;
}
