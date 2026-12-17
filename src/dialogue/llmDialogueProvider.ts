import { DialogueContext, DialogueProvider, DialogueResponse } from './types';

/**
 * Starter template for plugging in an LLM (Gemini, OpenAI, Anthropic, local Ollama, etc.) later.
 *
 * To activate it in `src/extension.ts`, replace:
 *   const dialogueProvider = new StaticDialogueProvider();
 * with:
 *   const dialogueProvider = new LlmDialogueProvider(new StaticDialogueProvider());
 */
export class LlmDialogueProvider implements DialogueProvider {
  constructor(private readonly fallback: DialogueProvider) {}

  public async getResponse(context: DialogueContext): Promise<DialogueResponse> {
    // Example prompt payload you can send to your LLM endpoint:
    //
    // const prompt = [
    //   'You are Satoru Gojo from Jujutsu Kaisen hanging out in the user\'s VS Code sidebar.',
    //   'Reply in 1 short witty sentence (max ~110 characters).',
    //   `Event: ${context.trigger}`,
    //   context.languageId ? `Language: ${context.languageId}` : '',
    //   context.selectedText ? `Highlighted code:\n${context.selectedText.slice(0, 600)}` : '',
    // ].filter(Boolean).join('\n');
    //
    // Call your API with fetch(...) and return { text: reply, auraBurst: context.trigger === 'selection' }.

    return this.fallback.getResponse(context);
  }
}
