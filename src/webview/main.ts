interface VsCodeApi {
  postMessage(message: unknown): void;
}

declare function acquireVsCodeApi(): VsCodeApi;

interface AnimationDef {
  frames: [number, number][];
  fps: number;
}

interface SpriteSheetMeta {
  frameWidth: number;
  frameHeight: number;
  columns: number;
  rows: number;
  defaultFacing: 'right' | 'left';
  animations: Record<string, AnimationDef>;
}

interface WebviewConfig {
  idleChatterIntervalSeconds: number;
  enableBlueAura: boolean;
  spriteScale: number;
  debugOverlay: boolean;
}

type GojoState = 'idle' | 'walk' | 'floatWander' | 'floatToLine' | 'descend';

(function () {
  const vscode = acquireVsCodeApi();

  const stage = document.getElementById('stage') as HTMLDivElement;
  const canvas = document.getElementById('gojoCanvas') as HTMLCanvasElement;
  const ctx = canvas.getContext('2d')!;
  const speechBubble = document.getElementById('speechBubble') as HTMLDivElement;
  const lineTag = document.getElementById('lineTag') as HTMLDivElement;
  const debugHud = document.getElementById('debugHud') as HTMLDivElement;

  const PHASE_COLORS: Record<GojoState, string> = {
    idle: '#94a3b8',
    walk: '#4ade80',
    floatWander: '#38bdf8',
    floatToLine: '#e879f9',
    descend: '#fbbf24',
  };

  let width = window.innerWidth;
  let height = window.innerHeight;
  let dpr = Math.min(window.devicePixelRatio || 1, 2);

  let spriteImg: HTMLImageElement | null = null;
  let spriteMeta: SpriteSheetMeta | null = null;
  let config: WebviewConfig = {
    idleChatterIntervalSeconds: 22,
    enableBlueAura: true,
    spriteScale: 0.72,
    debugOverlay: true,
  };

  // Debug tracking for the exact editor line Y mapped onto this sidebar
  let debugTargetLineY: number | null = null;
  let debugTargetLineNum: number | null = null;
  let debugLastSelection: {
    lineNumber: number;
    endLineNumber: number;
    isEmpty: boolean;
    charCount: number;
    visibleTopLine: number;
    visibleBottomLine: number;
    normalizedY: number;
    status: string;
  } | null = null;

  // Offscreen canvas used to build a pixel-accurate tinted silhouette of the current frame
  const silhouetteCanvas = document.createElement('canvas');
  const silhouetteCtx = silhouetteCanvas.getContext('2d')!;
  let cachedSilRow = -1;
  let cachedSilCol = -1;
  let cachedSilColor = '';

  // Gojo position represents the center-bottom anchor (feet / lower center)
  const gojo = {
    x: 100,
    y: 260,
    targetX: 100,
    targetY: 260,
    facing: 'right' as 'left' | 'right',
    state: 'idle' as GojoState,
    stateTimer: 2.2,
    animName: 'idleFront',
    animTime: 0,
    bobPhase: 0,
    bobBlend: 0, // 0 = grounded, 1 = fully floating wobble
  };

  // Blue floating outline state (strictly active while floating off the floor)
  const outline = {
    intensity: 0, // current rendered intensity [0..1]
    boostTimer: 0, // extra brightness briefly when flying to a line or dramatic line while floating
  };

  // Speech bubble & chatter state
  let speechTimer: number | undefined;
  let isThinking = false;
  let nextIdleChatterIn = 14;
  let lineTagTimer: number | undefined;

  function clampBounds(): void {
    const minX = getMinX();
    const maxX = getMaxX();
    const floorY = getFloorY();
    const minFloatY = getMinFloatY();

    gojo.x = clamp(gojo.x, minX, maxX);
    gojo.targetX = clamp(gojo.targetX, minX, maxX);

    if (gojo.state === 'idle' || gojo.state === 'walk') {
      gojo.y = floorY;
      gojo.targetY = floorY;
    } else {
      gojo.y = clamp(gojo.y, minFloatY, floorY);
      gojo.targetY = clamp(gojo.targetY, minFloatY, floorY);
    }
  }

  function resize(): void {
    width = Math.max(1, stage.clientWidth || window.innerWidth);
    height = Math.max(1, stage.clientHeight || window.innerHeight);
    dpr = Math.min(window.devicePixelRatio || 1, 2);

    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;

    clampBounds();
  }

  function getSpriteDrawSize(): { w: number; h: number } {
    if (!spriteMeta) {
      return { w: 72, h: 132 };
    }
    const maxAllowedScale = Math.min(config.spriteScale, (width * 0.72) / spriteMeta.frameWidth);
    const scale = Math.max(0.35, maxAllowedScale);
    return {
      w: Math.round(spriteMeta.frameWidth * scale),
      h: Math.round(spriteMeta.frameHeight * scale),
    };
  }

  function getFloorY(): number {
    return height - 14;
  }

  function getMinX(): number {
    const { w } = getSpriteDrawSize();
    return Math.min(width / 2, Math.max(24, w * 0.42));
  }

  function getMaxX(): number {
    const { w } = getSpriteDrawSize();
    return Math.max(width / 2, width - Math.max(24, w * 0.42));
  }

  function getMinFloatY(): number {
    const { h } = getSpriteDrawSize();
    return Math.min(getFloorY() - 20, h + 16);
  }

  function clamp(val: number, min: number, max: number): number {
    return Math.max(min, Math.min(max, val));
  }

  function randRange(min: number, max: number): number {
    return min + Math.random() * (max - min);
  }

  function setAnimation(name: string): void {
    if (gojo.animName !== name) {
      gojo.animName = name;
      gojo.animTime = 0;
    }
  }

  function triggerOutlineBoost(durationSec = 2.0): void {
    if (!config.enableBlueAura) {
      return;
    }
    outline.boostTimer = Math.max(outline.boostTimer, durationSec);
  }

  function showSpeech(text: string, durationMs?: number): void {
    isThinking = false;
    speechBubble.textContent = text;
    speechBubble.classList.add('visible');
    if (speechTimer !== undefined) {
      window.clearTimeout(speechTimer);
    }
    const ms = durationMs ?? clamp(2600 + text.length * 48, 3600, 7200);
    speechTimer = window.setTimeout(() => {
      if (!isThinking) {
        speechBubble.classList.remove('visible');
      }
    }, ms);
  }

  function showThinking(active: boolean): void {
    isThinking = active;
    if (active) {
      speechBubble.textContent = '...';
      speechBubble.classList.add('visible');
    } else if (speechBubble.textContent === '...') {
      speechBubble.classList.remove('visible');
    }
  }

  function showLineTag(lineNumber: number, yPx: number): void {
    lineTag.textContent = `← L${lineNumber}`;
    lineTag.style.top = `${clamp(yPx - 10, 6, height - 24)}px`;
    lineTag.classList.add('visible');
    if (lineTagTimer !== undefined) {
      window.clearTimeout(lineTagTimer);
    }
    lineTagTimer = window.setTimeout(() => {
      lineTag.classList.remove('visible');
    }, 5200);
  }

  function pickNextAutonomousAction(): void {
    const floorY = getFloorY();
    const minX = getMinX();
    const maxX = getMaxX();
    const roll = Math.random();

    if (gojo.state === 'floatWander' || gojo.state === 'floatToLine') {
      // While floating, either float somewhere else or descend to walk
      if (roll < 0.58) {
        gojo.state = 'floatWander';
        gojo.targetX = randRange(minX, maxX);
        gojo.targetY = randRange(getMinFloatY(), Math.max(getMinFloatY() + 10, floorY - 45));
        gojo.stateTimer = randRange(3.5, 7.0);
        setAnimation('float');
      } else {
        gojo.state = 'descend';
        gojo.targetX = randRange(minX, maxX);
        gojo.targetY = floorY;
        gojo.stateTimer = 4.0;
        setAnimation('float');
      }
      return;
    }

    // Currently grounded (idle / walk)
    if (roll < 0.42 && maxX - minX > 20) {
      // Walk to a new X on the floor
      gojo.state = 'walk';
      gojo.targetX = randRange(minX, maxX);
      gojo.targetY = floorY;
      gojo.stateTimer = randRange(2.5, 5.0);
      setAnimation('walk');
    } else if (roll < 0.76) {
      // Levitate into a chill float!
      gojo.state = 'floatWander';
      gojo.targetX = randRange(minX, maxX);
      gojo.targetY = randRange(getMinFloatY(), Math.max(getMinFloatY() + 10, floorY - 50));
      gojo.stateTimer = randRange(4.0, 7.5);
      setAnimation('float');
    } else {
      // Stand idle for a bit
      gojo.state = 'idle';
      gojo.targetX = gojo.x;
      gojo.targetY = floorY;
      gojo.stateTimer = randRange(2.0, 4.5);
      setAnimation(Math.random() < 0.55 ? 'idleFront' : 'idleSide');
      if (Math.random() < 0.4) {
        gojo.facing = gojo.facing === 'left' ? 'right' : 'left';
      }
    }
  }

  function updateGojo(dt: number): void {
    clampBounds();
    const floorY = getFloorY();
    const isFloating =
      gojo.state === 'floatWander' ||
      gojo.state === 'floatToLine' ||
      gojo.state === 'descend';

    // Smoothly blend bobbing amplitude in/out
    const targetBobBlend = isFloating ? 1 : 0;
    gojo.bobBlend += (targetBobBlend - gojo.bobBlend) * Math.min(1, dt * 4.5);
    gojo.bobPhase += dt * 2.75;

    gojo.stateTimer -= dt;

    if (gojo.state === 'walk') {
      const dx = gojo.targetX - gojo.x;
      const walkSpeed = 62; // px/sec
      if (Math.abs(dx) < 3) {
        gojo.x = gojo.targetX;
        gojo.state = 'idle';
        gojo.stateTimer = randRange(1.6, 3.6);
        setAnimation(Math.random() < 0.5 ? 'idleFront' : 'idleSide');
      } else {
        gojo.facing = dx < 0 ? 'left' : 'right';
        gojo.x += Math.sign(dx) * Math.min(Math.abs(dx), walkSpeed * dt);
        gojo.y = floorY;
        setAnimation('walk');
      }
    } else if (gojo.state === 'idle') {
      gojo.y = floorY;
      if (gojo.stateTimer <= 0) {
        pickNextAutonomousAction();
      }
    } else if (gojo.state === 'floatWander') {
      const dx = gojo.targetX - gojo.x;
      const dy = gojo.targetY - gojo.y;
      const dist = Math.hypot(dx, dy);
      if (dist > 4) {
        const speed = Math.min(120, Math.max(38, dist * 1.6));
        gojo.x += (dx / dist) * Math.min(dist, speed * dt);
        gojo.y += (dy / dist) * Math.min(dist, speed * dt);
        if (Math.abs(dx) > 6) {
          gojo.facing = dx < 0 ? 'left' : 'right';
        }
      }
      setAnimation('float');
      if (gojo.stateTimer <= 0) {
        pickNextAutonomousAction();
      }
    } else if (gojo.state === 'floatToLine') {
      const dx = gojo.targetX - gojo.x;
      const dy = gojo.targetY - gojo.y;
      const dist = Math.hypot(dx, dy);
      if (dist > 3) {
        const speed = Math.min(240, Math.max(75, dist * 3.2));
        gojo.x += (dx / dist) * Math.min(dist, speed * dt);
        gojo.y += (dy / dist) * Math.min(dist, speed * dt);
      }
      // Always look left toward the user's code!
      gojo.facing = 'left';
      setAnimation('float');
      if (gojo.stateTimer <= 0) {
        pickNextAutonomousAction();
      }
    } else if (gojo.state === 'descend') {
      const dx = gojo.targetX - gojo.x;
      const dy = floorY - gojo.y;
      const dist = Math.hypot(dx, dy);
      if (dist < 4) {
        gojo.x = gojo.targetX;
        gojo.y = floorY;
        gojo.state = 'idle';
        gojo.stateTimer = randRange(1.4, 3.0);
        setAnimation('idleFront');
      } else {
        const speed = Math.min(150, Math.max(55, dist * 2.1));
        gojo.x += (dx / dist) * Math.min(dist, speed * dt);
        gojo.y += (dy / dist) * Math.min(dist, speed * dt);
        if (Math.abs(dx) > 6) {
          gojo.facing = dx < 0 ? 'left' : 'right';
        }
        setAnimation('float');
      }
    }

    // Advance sprite animation clock
    gojo.animTime += dt;

    // Periodic random idle chatter
    nextIdleChatterIn -= dt;
    if (nextIdleChatterIn <= 0) {
      const base = Math.max(6, config.idleChatterIntervalSeconds);
      nextIdleChatterIn = randRange(base * 0.75, base * 1.35);
      // Only request idle chatter if bubble isn't already showing
      if (!speechBubble.classList.contains('visible')) {
        vscode.postMessage({ type: 'requestIdleDialogue' });
      }
    }
  }

  function updateOutline(dt: number, heightAboveFloor: number): void {
    const isFloating =
      gojo.state === 'floatWander' ||
      gojo.state === 'floatToLine' ||
      gojo.state === 'descend';

    if (outline.boostTimer > 0) {
      outline.boostTimer = Math.max(0, outline.boostTimer - dt);
    }

    if (!config.enableBlueAura || !isFloating || heightAboveFloor <= 1) {
      // Immediately fade out when grounded so it never lingers after landing
      outline.intensity = Math.max(0, outline.intensity - dt * 8.0);
      return;
    }

    // Smoothly scale by altitude near the floor so landing fades the outline cleanly to 0
    const altitudeFactor = clamp(heightAboveFloor / 22, 0, 1);
    const boosted = outline.boostTimer > 0 || gojo.state === 'floatToLine';
    const target = (boosted ? 1.0 : 0.78) * altitudeFactor;
    const speed = target > outline.intensity ? 5.5 : 8.0;
    outline.intensity += (target - outline.intensity) * Math.min(1, dt * speed);
  }

  function lerp(a: number, b: number, t: number): number {
    return a + (b - a) * t;
  }

  function prepareSilhouetteFrame(
    row: number,
    col: number,
    sx: number,
    sy: number,
    color: string
  ): void {
    if (!spriteImg || !spriteMeta) {
      return;
    }
    if (cachedSilRow === row && cachedSilCol === col && cachedSilColor === color) {
      return;
    }
    cachedSilRow = row;
    cachedSilCol = col;
    cachedSilColor = color;

    const fw = spriteMeta.frameWidth;
    const fh = spriteMeta.frameHeight;
    if (silhouetteCanvas.width !== fw || silhouetteCanvas.height !== fh) {
      silhouetteCanvas.width = fw;
      silhouetteCanvas.height = fh;
    }

    silhouetteCtx.clearRect(0, 0, fw, fh);
    silhouetteCtx.globalCompositeOperation = 'source-over';
    silhouetteCtx.imageSmoothingEnabled = false;
    silhouetteCtx.drawImage(spriteImg, sx, sy, fw, fh, 0, 0, fw, fh);
    silhouetteCtx.globalCompositeOperation = 'source-in';
    silhouetteCtx.fillStyle = color;
    silhouetteCtx.fillRect(0, 0, fw, fh);
    silhouetteCtx.globalCompositeOperation = 'source-over';
  }

  function drawSpriteOutline(
    row: number,
    col: number,
    sx: number,
    sy: number,
    drawW: number,
    drawH: number,
    timeSec: number
  ): void {
    // t = 0 -> grounded cool silver outline (contrasts softly with his white hair);
    // t = 1 -> floating glowing Limitless blue outline
    const t = clamp(outline.intensity, 0, 1);

    const r = Math.round(lerp(174, 56, t));
    const g = Math.round(lerp(186, 189, t));
    const b = Math.round(lerp(204, 248, t));
    const color = `rgb(${r}, ${g}, ${b})`;

    prepareSilhouetteFrame(row, col, sx, sy, color);

    const floatPulse = 0.88 + Math.sin(timeSec * 5.2) * 0.12;
    const pulse = lerp(1.0, floatPulse, t);
    const radius = lerp(1.45, 1.7 + Math.sin(timeSec * 4.0) * 0.35, t);
    const diag = radius * 0.72;
    const baseX = Math.round(-drawW / 2);
    const baseY = Math.round(-drawH);

    // Soft outer glow (subtle cool silver on ground -> stronger cyan-blue while floating)
    ctx.save();
    ctx.globalAlpha = lerp(0.24, 0.48, t) * pulse;
    ctx.shadowColor = `rgba(${r}, ${g}, ${b}, ${lerp(0.55, 0.95, t)})`;
    ctx.shadowBlur = lerp(4, 10, t) * pulse;
    ctx.drawImage(silhouetteCanvas, baseX, baseY, drawW, drawH);
    ctx.restore();

    // Crisp 8-direction silhouette outline hugging Gojo's contour at all times
    ctx.save();
    ctx.globalAlpha = lerp(0.64, 0.9, t) * pulse;
    const offsets: [number, number][] = [
      [-radius, 0],
      [radius, 0],
      [0, -radius],
      [0, radius],
      [-diag, -diag],
      [diag, -diag],
      [-diag, diag],
      [diag, diag],
    ];
    for (const [ox, oy] of offsets) {
      ctx.drawImage(silhouetteCanvas, baseX + ox, baseY + oy, drawW, drawH);
    }
    ctx.restore();
  }

  function updateSpeechBubblePosition(drawX: number, topOfHeadY: number, bottomOfFeetY: number): void {
    const bubbleHeight = speechBubble.offsetHeight || 42;
    const preferAbove = topOfHeadY - bubbleHeight - 14 >= 6;

    if (preferAbove) {
      speechBubble.classList.remove('tail-top');
      speechBubble.classList.add('tail-bottom');
      speechBubble.style.top = `${Math.max(6, Math.round(topOfHeadY - bubbleHeight - 10))}px`;
    } else {
      speechBubble.classList.remove('tail-bottom');
      speechBubble.classList.add('tail-top');
      speechBubble.style.top = `${Math.min(height - bubbleHeight - 6, Math.round(bottomOfFeetY + 10))}px`;
    }

    const bubbleRect = speechBubble.getBoundingClientRect();
    if (bubbleRect.width > 0) {
      const relX = clamp(drawX - bubbleRect.left, 16, bubbleRect.width - 16);
      speechBubble.style.setProperty('--tail-x', `${Math.round(relX)}px`);
    }
  }

  function drawDebugOverlay(floorY: number): void {
    if (!config.debugOverlay) {
      debugHud.classList.remove('visible');
      return;
    }

    const phaseColor = PHASE_COLORS[gojo.state];
    const minFloatY = getMinFloatY();

    if (gojo.state !== 'floatToLine') {
      debugTargetLineY = null;
      debugTargetLineNum = null;
    }

    ctx.save();

    // 1. Subtle ceiling & floor boundary lines
    ctx.setLineDash([2, 4]);
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
    ctx.font = '10px monospace';
    ctx.fillStyle = 'rgba(148, 163, 184, 0.7)';

    ctx.beginPath();
    ctx.moveTo(0, minFloatY);
    ctx.lineTo(width, minFloatY);
    ctx.moveTo(0, floorY);
    ctx.lineTo(width, floorY);
    ctx.stroke();

    ctx.fillText(`ceil y=${Math.round(minFloatY)}`, 6, Math.max(11, minFloatY - 3));
    ctx.fillText(`floor y=${Math.round(floorY)}`, 6, floorY - 3);

    // 2. Color-coded target height line (Gojo's feet targetY)
    ctx.setLineDash([6, 4]);
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = phaseColor;
    ctx.beginPath();
    ctx.moveTo(0, gojo.targetY);
    ctx.lineTo(width, gojo.targetY);
    ctx.stroke();

    ctx.fillStyle = phaseColor;
    ctx.fillText(
      `target (${gojo.state}) y=${Math.round(gojo.targetY)}`,
      6,
      clamp(gojo.targetY - 4, 12, height - 4)
    );

    // 3. Path line & crosshair at (targetX, targetY)
    ctx.setLineDash([3, 3]);
    ctx.globalAlpha = 0.6;
    ctx.beginPath();
    ctx.moveTo(gojo.x, gojo.y);
    ctx.lineTo(gojo.targetX, gojo.targetY);
    ctx.stroke();

    ctx.globalAlpha = 1;
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.arc(gojo.targetX, gojo.targetY, 4.5, 0, Math.PI * 2);
    ctx.fill();

    // 4. Live cursor / selection line marker (always shown in debug so you can see what line VS Code sees)
    if (debugLastSelection) {
      const selY = debugLastSelection.normalizedY * height;
      ctx.setLineDash([2, 3]);
      ctx.lineWidth = 1.2;
      ctx.strokeStyle = 'rgba(250, 204, 21, 0.75)';
      ctx.beginPath();
      ctx.moveTo(0, selY);
      ctx.lineTo(width, selY);
      ctx.stroke();

      ctx.fillStyle = '#fde047';
      const rangeLabel =
        debugLastSelection.endLineNumber > debugLastSelection.lineNumber
          ? `L${debugLastSelection.lineNumber}-${debugLastSelection.endLineNumber}`
          : `L${debugLastSelection.lineNumber}`;
      ctx.fillText(
        `sel ${rangeLabel} (${Math.round(debugLastSelection.normalizedY * 100)}%)`,
        6,
        clamp(selY - 3, 12, height - 4)
      );
    }

    // 5. Exact highlighted editor line Y Gojo is actively flying to (when in floatToLine)
    if (debugTargetLineY !== null && debugTargetLineNum !== null) {
      ctx.setLineDash([4, 3]);
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = '#f472b6';
      ctx.beginPath();
      ctx.moveTo(0, debugTargetLineY);
      ctx.lineTo(width, debugTargetLineY);
      ctx.stroke();

      ctx.fillStyle = '#f472b6';
      ctx.fillText(
        `gojo->L${debugTargetLineNum} y=${Math.round(debugTargetLineY)}`,
        6,
        clamp(debugTargetLineY + 11, 12, height - 4)
      );
    }

    ctx.restore();

    // 6. Phase & Selection HUD badge in top-right corner
    const lines = [
      `phase: ${gojo.state} (${Math.max(0, gojo.stateTimer).toFixed(1)}s)`,
      `anim:  ${gojo.animName} (${gojo.facing})`,
      `pos:   ${Math.round(gojo.x)}, ${Math.round(gojo.y)}`,
      `tgt:   ${Math.round(gojo.targetX)}, ${Math.round(gojo.targetY)}`,
    ];
    if (debugTargetLineY !== null && debugTargetLineNum !== null) {
      lines.push(`gojo-> L${debugTargetLineNum} (y=${Math.round(debugTargetLineY)})`);
    }
    if (debugLastSelection) {
      const selSpan =
        debugLastSelection.endLineNumber > debugLastSelection.lineNumber
          ? `L${debugLastSelection.lineNumber}-${debugLastSelection.endLineNumber}`
          : `L${debugLastSelection.lineNumber}`;
      const selKind = debugLastSelection.isEmpty
        ? 'empty'
        : `${debugLastSelection.charCount}ch`;
      lines.push(
        `sel:   ${selSpan} (${selKind}) vis:${debugLastSelection.visibleTopLine}-${debugLastSelection.visibleBottomLine}`
      );
      lines.push(`why:   ${debugLastSelection.status}`);
    } else {
      lines.push('sel:   (no editor selection yet)');
    }
    debugHud.style.setProperty('--phase-color', phaseColor);
    debugHud.textContent = lines.join('\n');
    debugHud.classList.add('visible');
  }

  function render(timeSec: number, dt: number): void {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    if (!spriteImg || !spriteMeta) {
      return;
    }

    const { w: drawW, h: drawH } = getSpriteDrawSize();
    const bobY = Math.sin(gojo.bobPhase) * 7.0 * gojo.bobBlend;
    const bobX = Math.cos(gojo.bobPhase * 0.65) * 2.2 * gojo.bobBlend;

    const drawX = gojo.x + bobX;
    const drawBottomY = gojo.y + bobY;
    const drawTopY = drawBottomY - drawH;

    // Subtle ground shadow (fades & shrinks as he levitates higher)
    const floorY = getFloorY();
    drawDebugOverlay(floorY);
    const heightAboveFloor = Math.max(0, floorY - gojo.y);
    updateOutline(dt, heightAboveFloor);

    const visualHeightAboveFloor = Math.max(0, floorY - drawBottomY);
    const shadowScale = clamp(1 - visualHeightAboveFloor / 260, 0.25, 1);
    const shadowAlpha = clamp(0.28 - visualHeightAboveFloor / 500, 0.05, 0.28);
    ctx.save();
    ctx.fillStyle = `rgba(0, 0, 0, ${shadowAlpha})`;
    ctx.beginPath();
    ctx.ellipse(drawX, floorY + 2, drawW * 0.28 * shadowScale, 5 * shadowScale, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Pick current sprite frame
    const anim = spriteMeta.animations[gojo.animName] || spriteMeta.animations.idleFront;
    const frameIdx = Math.floor(gojo.animTime * anim.fps) % anim.frames.length;
    const [row, col] = anim.frames[frameIdx];
    const sx = col * spriteMeta.frameWidth;
    const sy = row * spriteMeta.frameHeight;

    ctx.save();
    ctx.imageSmoothingEnabled = false;
    ctx.translate(Math.round(drawX), Math.round(drawBottomY));
    const shouldFlip = gojo.facing !== spriteMeta.defaultFacing && gojo.animName !== 'idleFront';
    if (shouldFlip) {
      ctx.scale(-1, 1);
    }

    // Crisp silhouette outline (soft white while grounded, glowing blue while floating)
    drawSpriteOutline(row, col, sx, sy, drawW, drawH, timeSec);

    ctx.drawImage(
      spriteImg,
      sx,
      sy,
      spriteMeta.frameWidth,
      spriteMeta.frameHeight,
      Math.round(-drawW / 2),
      Math.round(-drawH),
      drawW,
      drawH
    );
    ctx.restore();

    // Keep speech bubble anchored neatly to Gojo
    updateSpeechBubblePosition(drawX, drawTopY, drawBottomY);
  }

  // Click Gojo for a cheeky reaction + mini blue aura burst
  canvas.addEventListener('click', (e: MouseEvent) => {
    const rect = canvas.getBoundingClientRect();
    const cx = e.clientX - rect.left;
    const cy = e.clientY - rect.top;
    const { w: drawW, h: drawH } = getSpriteDrawSize();
    const bobY = Math.sin(gojo.bobPhase) * 7.0 * gojo.bobBlend;
    const hitX = Math.abs(cx - gojo.x) <= drawW * 0.55;
    const hitY = cy >= gojo.y + bobY - drawH && cy <= gojo.y + bobY + 12;

    if (hitX && hitY) {
      triggerOutlineBoost(1.8);
      vscode.postMessage({ type: 'clickedGojo' });
    }
  });

  // Messages from Extension Host
  window.addEventListener('message', (event: MessageEvent) => {
    const msg = event.data;
    if (!msg || typeof msg !== 'object') {
      return;
    }

    switch (msg.type) {
      case 'init': {
        spriteMeta = msg.spriteMeta;
        config = msg.config;
        nextIdleChatterIn = randRange(
          Math.max(8, config.idleChatterIntervalSeconds * 0.6),
          Math.max(12, config.idleChatterIntervalSeconds)
        );
        const img = new Image();
        img.onload = () => {
          spriteImg = img;
          cachedSilRow = -1;
          cachedSilCol = -1;
          cachedSilColor = '';
          resize();
          gojo.x = width * 0.5;
          gojo.y = getFloorY();
          gojo.targetX = gojo.x;
          gojo.targetY = gojo.y;
        };
        img.src = msg.spriteUrl;
        break;
      }
      case 'configUpdate': {
        config = msg.config;
        if (!config.enableBlueAura) {
          outline.intensity = 0;
          outline.boostTimer = 0;
        }
        break;
      }
      case 'speak': {
        showSpeech(msg.text, msg.durationMs);
        if (msg.auraBurst) {
          triggerOutlineBoost(2.4);
        }
        break;
      }
      case 'thinking': {
        showThinking(Boolean(msg.active));
        break;
      }
      case 'debugSelection': {
        debugLastSelection = {
          lineNumber: msg.lineNumber,
          endLineNumber: msg.endLineNumber,
          isEmpty: msg.isEmpty,
          charCount: msg.charCount,
          visibleTopLine: msg.visibleTopLine,
          visibleBottomLine: msg.visibleBottomLine,
          normalizedY: msg.normalizedY,
          status: msg.status,
        };
        break;
      }
      case 'gotoLine': {
        const floorY = getFloorY();
        const minFloatY = getMinFloatY();
        const { h: drawH } = getSpriteDrawSize();
        // Align Gojo's eyes/chest roughly with the highlighted line's vertical position!
        const targetScreenY = msg.normalizedY * height;
        debugTargetLineY = targetScreenY;
        debugTargetLineNum = msg.lineNumber;
        gojo.state = 'floatToLine';
        gojo.targetX = getMinX() + 6;
        gojo.targetY = clamp(targetScreenY + drawH * 0.52, minFloatY, floorY - 8);
        gojo.facing = 'left';
        gojo.stateTimer = randRange(5.2, 7.2);
        setAnimation('float');
        showLineTag(msg.lineNumber, targetScreenY);
        if (msg.auraBurst) {
          triggerOutlineBoost(3.0);
        }
        if (msg.speech) {
          showSpeech(msg.speech);
        }
        break;
      }
    }
  });

  window.addEventListener('resize', resize);
  if (typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(() => resize()).observe(stage);
  }

  // Main requestAnimationFrame loop
  let lastTs = performance.now();
  function loop(ts: number): void {
    const dt = Math.min(0.05, Math.max(0.001, (ts - lastTs) / 1000));
    lastTs = ts;

    updateGojo(dt);
    render(ts / 1000, dt);

    window.requestAnimationFrame(loop);
  }

  resize();
  window.requestAnimationFrame(loop);
  vscode.postMessage({ type: 'ready' });
})();
