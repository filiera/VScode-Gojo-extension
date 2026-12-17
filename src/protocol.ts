export interface AnimationDef {
  frames: [number, number][];
  fps: number;
}

export interface SpriteSheetMeta {
  frameWidth: number;
  frameHeight: number;
  columns: number;
  rows: number;
  defaultFacing: 'right' | 'left';
  animations: Record<string, AnimationDef>;
}

export interface WebviewConfig {
  idleChatterIntervalSeconds: number;
  enableBlueAura: boolean;
  spriteScale: number;
}

export type HostToWebviewMessage =
  | {
      type: 'init';
      spriteUrl: string;
      spriteMeta: SpriteSheetMeta;
      config: WebviewConfig;
    }
  | {
      type: 'configUpdate';
      config: WebviewConfig;
    }
  | {
      type: 'speak';
      text: string;
      durationMs?: number;
      auraBurst?: boolean;
    }
  | {
      type: 'thinking';
      active: boolean;
    }
  | {
      type: 'gotoLine';
      /** 0 = top of visible editor, 1 = bottom of visible editor */
      normalizedY: number;
      lineNumber: number;
      speech?: string;
      auraBurst?: boolean;
    };

export type WebviewToHostMessage =
  | { type: 'ready' }
  | { type: 'requestIdleDialogue' }
  | { type: 'clickedGojo' };
