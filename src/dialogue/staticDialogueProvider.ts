import { DialogueContext, DialogueProvider, DialogueResponse } from './types';

const GREETING_LINES: DialogueResponse[] = [
  { text: 'Yo! Missed me? Gojo Satoru is on duty.', auraBurst: true },
  { text: 'Relax. The strongest sorcerer is watching over your code.' },
  { text: 'Alright, show me what we are cooking today.' },
];

const IDLE_LINES: DialogueResponse[] = [
  { text: 'Nah, I’d refactor.', auraBurst: true },
  { text: 'Throughout heaven and earth, I alone am the bug-free one.', auraBurst: true },
  { text: 'Domain Expansion: Infinite Stack Overflow.', auraBurst: true },
  { text: 'Hey, hydrate. Even Six Eyes get dry staring at monitors.' },
  { text: 'You know, I could fix all your bugs in 0.2 seconds. Just saying.' },
  { text: 'Anyone up for Kikufuku mochi after this commit?' },
  { text: 'Are you sure you saved that file? Asking for a friend.' },
  { text: 'Floating beats walking. Gravity is such a drag.' },
  { text: 'Your code has strong cursed energy today. I kinda like it.' },
  { text: 'Remember: it’s not a bug, it’s an undocumented technique.' },
  { text: 'Don’t worry, I’m keeping an eye on your syntax. Well, six of them.' },
  { text: 'Ship it? Nah, let’s stare at it suspiciously for five more minutes.' },
  { text: 'Wait… did you just delete a semicolon and put it back?' },
  { text: 'Keep going, you’re actually doing great!' },
];

const SELECTION_LINES: DialogueResponse[] = [
  { text: 'Ooh, what’s going on right here?' },
  { text: 'Hmm… bold choice on that line. I respect the confidence.' },
  { text: 'Let me get a closer look at that snippet.' },
  { text: 'Wait a sec, that line is radiating serious cursed energy.', auraBurst: true },
  { text: 'You’re highlighting that because you’re about to rewrite it, right?' },
  { text: 'Clean! Or completely cursed. Honestly, hard to tell through the blindfold.' },
  { text: 'If that breaks in production, blame Geto.' },
  { text: 'Nice spot. Would I write it better? Obviously. Still pretty good though.' },
  { text: 'Copy-pasting that or admiring your own masterpiece?' },
  { text: 'Six Eyes analysis complete: yep, that is definitely code.', auraBurst: true },
];

const CLICK_LINES: DialogueResponse[] = [
  { text: 'Hey! Infinity is active, you can’t actually poke me.', auraBurst: true },
  { text: 'Whoa, personal space! My blindfold costs more than this IDE.' },
  { text: 'Click me again and I’m casting Hollow Purple on node_modules.', auraBurst: true },
  { text: 'Yes, yes, I know I look cool floating here.' },
  { text: 'Need help, or are you just procrastinating?' },
  { text: 'Hehe, nice try. Limitless keeps my hair spotless.' },
];

export class StaticDialogueProvider implements DialogueProvider {
  private lastLine = '';

  public async getResponse(context: DialogueContext): Promise<DialogueResponse> {
    if (context.trigger === 'greeting') {
      return this.pickRandom(GREETING_LINES);
    }

    if (context.trigger === 'click') {
      return this.pickRandom(CLICK_LINES);
    }

    if (context.trigger === 'selection') {
      const contextual = this.tryContextualSelectionQuip(context);
      if (contextual && Math.random() < 0.65) {
        return contextual;
      }
      return this.pickRandom(SELECTION_LINES);
    }

    return this.pickRandom(IDLE_LINES);
  }

  private tryContextualSelectionQuip(context: DialogueContext): DialogueResponse | undefined {
    const text = context.selectedText ?? '';
    const lower = text.toLowerCase();

    if (lower.includes('todo') || lower.includes('fixme')) {
      return { text: 'A TODO comment? We both know that’s staying forever.' };
    }
    if (lower.includes('console.log') || lower.includes('print(')) {
      return { text: 'Ah yes, the ancient print-debugging technique. Classic.' };
    }
    if (/\bany\b/.test(text) && (context.languageId === 'typescript' || context.languageId === 'typescriptreact')) {
      return { text: 'Using `any` in TypeScript? Living dangerously, huh?', auraBurst: true };
    }
    if (lower.includes('async') || lower.includes('await')) {
      return { text: 'Async code… just don’t forget to await it, alright?' };
    }
    if ((context.lineCount ?? 1) >= 12) {
      return { text: `Highlighting ${context.lineCount} lines? Big refactor incoming!`, auraBurst: true };
    }
    if (context.lineNumber && Math.random() < 0.3) {
      return { text: `Line ${context.lineNumber}? Yeah, I’d double-check that one too.` };
    }

    return undefined;
  }

  private pickRandom(pool: DialogueResponse[]): DialogueResponse {
    if (pool.length <= 1) {
      return pool[0] ?? { text: '...' };
    }
    let choice = pool[Math.floor(Math.random() * pool.length)];
    let attempts = 0;
    while (choice.text === this.lastLine && attempts < 6) {
      choice = pool[Math.floor(Math.random() * pool.length)];
      attempts++;
    }
    this.lastLine = choice.text;
    return choice;
  }
}
