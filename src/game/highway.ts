import type { BandAudioEngine } from "../lib/audioEngine.ts";
import {
  applyHoldTicks,
  applyJudgment,
  computeHoldTicksElapsed,
  createInitialScoreState,
  EARLY_MISS_WINDOW_MS,
  GOOD_WINDOW_MS,
  judgeTimingDelta,
  LANE_COUNT,
  LANE_KEYS,
  LANE_LABELS,
} from "../lib/scoring.ts";
import type {
  ChartNote,
  GameStatus,
  HudSnapshot,
  InstrumentPart,
  Judgment,
  ScoreState,
} from "../lib/types.ts";

interface RuntimeNote extends ChartNote {
  judged: boolean;
  judgment: Judgment | null;
  holdTicksAwarded: number;
  holding: boolean;
  holdFinished: boolean;
}

interface HitBurst {
  lane: number;
  judgment: Judgment;
  bornTimeMs: number;
}

interface HighwayOptions {
  canvas: HTMLCanvasElement;
  audioEngine: BandAudioEngine;
  onHudUpdate: (snapshot: HudSnapshot) => void;
  onSongEnd: (snapshot: HudSnapshot) => void;
}

const LANE_COLORS = ["#E85D2A", "#E6A82E", "#4EA87E", "#4C92D4", "#C968A2"];
const LANE_BG_TINTS = [
  "rgba(232, 93, 42, 0.14)",
  "rgba(230, 168, 46, 0.13)",
  "rgba(78, 168, 126, 0.13)",
  "rgba(76, 146, 212, 0.13)",
  "rgba(201, 104, 162, 0.13)",
];

const LOOKAHEAD_MS = 1850;
const PAST_VISIBLE_MS = 220;
const HUD_PUSH_INTERVAL_MS = 50;
const BEAT_MS = 500; // 120 BPM guide grid for visual pulse clarity.

export class NoteHighwayController {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private audioEngine: BandAudioEngine;
  private onHudUpdate: (snapshot: HudSnapshot) => void;
  private onSongEnd: (snapshot: HudSnapshot) => void;

  private notes: RuntimeNote[] = [];
  private activePart: InstrumentPart = "lead";
  private songOffsetMs = 0;
  private deviceOffsetMs = 0;
  private durationMs = 48000;
  private status: GameStatus = "idle";

  private scoreState: ScoreState = createInitialScoreState();
  private isPartMuted = false;
  private lastJudgment: Judgment | null = null;
  private lastJudgmentDeltaMs: number | null = null;
  private lastJudgmentSeq = 0;
  private lastJudgmentTimeMs = -9999;

  private pressedLanes = new Set<number>();
  private activeHolds = new Map<number, RuntimeNote>();
  private bursts: HitBurst[] = [];

  private rafId: number | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private width = 760;
  private height = 560;
  private lastHudPushPerfMs = 0;

  constructor(options: HighwayOptions) {
    this.canvas = options.canvas;
    const context = this.canvas.getContext("2d");
    if (!context) {
      throw new Error("Could not initialize 2D canvas context.");
    }
    this.ctx = context;
    this.audioEngine = options.audioEngine;
    this.onHudUpdate = options.onHudUpdate;
    this.onSongEnd = options.onSongEnd;

    this.handleKeyDown = this.handleKeyDown.bind(this);
    this.handleKeyUp = this.handleKeyUp.bind(this);
    this.handleBlur = this.handleBlur.bind(this);
    this.loop = this.loop.bind(this);

    this.updateSize();
    this.resizeObserver = new ResizeObserver(() => this.updateSize());
    if (this.canvas.parentElement) {
      this.resizeObserver.observe(this.canvas.parentElement);
    }
    this.renderFrame(0);
  }

  configure(params: {
    part: InstrumentPart;
    notes: ChartNote[];
    durationMs: number;
    songOffsetMs: number;
    deviceOffsetMs: number;
    status?: GameStatus;
  }): void {
    this.activePart = params.part;
    this.durationMs = params.durationMs;
    this.songOffsetMs = params.songOffsetMs;
    this.deviceOffsetMs = params.deviceOffsetMs;
    this.notes = params.notes.map((n) => ({
      ...n,
      judged: false,
      judgment: null,
      holdTicksAwarded: 0,
      holding: false,
      holdFinished: false,
    }));
    this.scoreState = createInitialScoreState();
    this.isPartMuted = false;
    this.lastJudgment = null;
    this.lastJudgmentDeltaMs = null;
    this.lastJudgmentSeq = 0;
    this.lastJudgmentTimeMs = -9999;
    this.pressedLanes.clear();
    this.activeHolds.clear();
    this.bursts = [];
    if (params.status) {
      this.status = params.status;
    }
    this.renderFrame(0);
    this.pushHud(0, true);
  }

  start(): void {
    this.status = "playing";
    this.attachInput();
    if (this.rafId === null) {
      this.rafId = window.requestAnimationFrame(this.loop);
    }
    this.pushHud(this.getSongTimeMs(), true);
  }

  stop(nextStatus: GameStatus = "ready"): void {
    this.detachInput();
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.pressedLanes.clear();
    this.activeHolds.clear();
    this.status = nextStatus;
    this.renderFrame(0);
    this.pushHud(0, true);
  }

  destroy(): void {
    this.detachInput();
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
  }

  private getSongTimeMs(): number {
    if (this.status !== "playing") return 0;
    return this.audioEngine.getSongTimeMs(this.songOffsetMs, this.deviceOffsetMs);
  }

  private attachInput(): void {
    window.addEventListener("keydown", this.handleKeyDown);
    window.addEventListener("keyup", this.handleKeyUp);
    window.addEventListener("blur", this.handleBlur);
  }

  private detachInput(): void {
    window.removeEventListener("keydown", this.handleKeyDown);
    window.removeEventListener("keyup", this.handleKeyUp);
    window.removeEventListener("blur", this.handleBlur);
  }

  private handleBlur(): void {
    this.pressedLanes.clear();
    for (const note of this.activeHolds.values()) {
      note.holding = false;
      note.holdFinished = true;
    }
    this.activeHolds.clear();
  }

  private handleKeyDown(event: KeyboardEvent): void {
    if (this.status !== "playing") return;
    if (event.repeat || event.metaKey || event.ctrlKey || event.altKey) return;

    const target = event.target as HTMLElement | null;
    if (target && (target.tagName === "INPUT" || target.tagName === "SELECT" || target.tagName === "TEXTAREA")) {
      return;
    }

    const key = event.key.toLowerCase();
    const lane = (LANE_KEYS as readonly string[]).indexOf(key);
    if (lane === -1) return;

    event.preventDefault();
    this.pressedLanes.add(lane);

    const songTimeMs = this.getSongTimeMs();
    this.processPassedNotes(songTimeMs);
    this.evaluateKeyPress(lane, songTimeMs);
  }

  private handleKeyUp(event: KeyboardEvent): void {
    const key = event.key.toLowerCase();
    const lane = (LANE_KEYS as readonly string[]).indexOf(key);
    if (lane === -1) return;

    this.pressedLanes.delete(lane);
    const heldNote = this.activeHolds.get(lane);
    if (heldNote) {
      heldNote.holding = false;
      heldNote.holdFinished = true;
      this.activeHolds.delete(lane);
    }
  }

  private evaluateKeyPress(lane: number, songTimeMs: number): void {
    let bestNote: RuntimeNote | null = null;
    let bestAbsDelta = Number.POSITIVE_INFINITY;

    for (const note of this.notes) {
      if (note.judged || note.lane !== lane) continue;
      const delta = songTimeMs - note.timeMs;
      const absDelta = Math.abs(delta);
      if (absDelta < bestAbsDelta) {
        bestAbsDelta = absDelta;
        bestNote = note;
      }
      if (note.timeMs - songTimeMs > EARLY_MISS_WINDOW_MS) {
        break;
      }
    }

    if (!bestNote) return;

    const deltaMs = songTimeMs - bestNote.timeMs;
    const absDelta = Math.abs(deltaMs);

    if (absDelta <= GOOD_WINDOW_MS) {
      const judgment = judgeTimingDelta(deltaMs);
      bestNote.judged = true;
      bestNote.judgment = judgment;
      this.recordJudgment(judgment, deltaMs, lane, songTimeMs);
      if (this.isPartMuted) {
        this.isPartMuted = false;
        this.audioEngine.setPartMuted(this.activePart, false);
      }
      if (bestNote.durationMs > 0) {
        bestNote.holding = true;
        this.activeHolds.set(lane, bestNote);
      }
      return;
    }

    // Punish clearly early presses on an approaching note without penalizing idle taps in rests.
    if (deltaMs < 0 && absDelta <= EARLY_MISS_WINDOW_MS) {
      bestNote.judged = true;
      bestNote.judgment = "miss";
      bestNote.holdFinished = true;
      this.triggerMiss(deltaMs, lane, songTimeMs);
    }
  }

  private triggerMiss(deltaMs: number | null, lane: number, songTimeMs: number): void {
    this.recordJudgment("miss", deltaMs, lane, songTimeMs);
    if (!this.isPartMuted) {
      this.isPartMuted = true;
      this.audioEngine.setPartMuted(this.activePart, true);
    }
  }

  private recordJudgment(
    judgment: Judgment,
    deltaMs: number | null,
    lane: number,
    songTimeMs: number,
  ): void {
    this.scoreState = applyJudgment(this.scoreState, judgment);
    this.lastJudgment = judgment;
    this.lastJudgmentDeltaMs = deltaMs === null ? null : Math.round(deltaMs);
    this.lastJudgmentSeq += 1;
    this.lastJudgmentTimeMs = songTimeMs;
    this.bursts.push({ lane, judgment, bornTimeMs: songTimeMs });
    this.pushHud(songTimeMs, true);
  }

  private loop(): void {
    if (this.status !== "playing") {
      this.rafId = null;
      return;
    }

    const songTimeMs = this.getSongTimeMs();
    this.processPassedNotes(songTimeMs);
    this.processActiveHolds(songTimeMs);
    this.renderFrame(songTimeMs);
    this.pushHud(songTimeMs, false);

    if (this.audioEngine.hasFinished()) {
      this.detachInput();
      this.rafId = null;
      this.status = "ended";
      const finalSnapshot = this.buildSnapshot(this.durationMs);
      this.onHudUpdate(finalSnapshot);
      this.onSongEnd(finalSnapshot);
      this.renderFrame(this.durationMs);
      return;
    }

    this.rafId = window.requestAnimationFrame(this.loop);
  }

  private processPassedNotes(songTimeMs: number): void {
    for (const note of this.notes) {
      if (note.judged) continue;
      if (songTimeMs - note.timeMs > GOOD_WINDOW_MS) {
        note.judged = true;
        note.judgment = "miss";
        note.holdFinished = true;
        this.triggerMiss(null, note.lane, songTimeMs);
      } else if (note.timeMs > songTimeMs) {
        break;
      }
    }
  }

  private processActiveHolds(songTimeMs: number): void {
    for (const [lane, note] of this.activeHolds.entries()) {
      if (!this.pressedLanes.has(lane)) {
        note.holding = false;
        note.holdFinished = true;
        this.activeHolds.delete(lane);
        continue;
      }
      const totalTicks = computeHoldTicksElapsed(
        note.timeMs,
        note.durationMs,
        songTimeMs,
      );
      const deltaTicks = totalTicks - note.holdTicksAwarded;
      if (deltaTicks > 0) {
        note.holdTicksAwarded = totalTicks;
        this.scoreState = applyHoldTicks(this.scoreState, deltaTicks);
      }
      if (songTimeMs >= note.timeMs + note.durationMs) {
        note.holding = false;
        note.holdFinished = true;
        this.activeHolds.delete(lane);
      }
    }
  }

  private buildSnapshot(songTimeMs: number): HudSnapshot {
    const clampedTime = Math.max(0, Math.min(this.durationMs, songTimeMs));
    return {
      status: this.status,
      ...this.scoreState,
      lastJudgment: this.lastJudgment,
      lastJudgmentDeltaMs: this.lastJudgmentDeltaMs,
      lastJudgmentSeq: this.lastJudgmentSeq,
      isPartMuted: this.isPartMuted,
      songTimeMs: clampedTime,
      durationMs: this.durationMs,
      progress: this.durationMs > 0 ? clampedTime / this.durationMs : 0,
    };
  }

  private pushHud(songTimeMs: number, force: boolean): void {
    const now = performance.now();
    if (!force && now - this.lastHudPushPerfMs < HUD_PUSH_INTERVAL_MS) return;
    this.lastHudPushPerfMs = now;
    this.onHudUpdate(this.buildSnapshot(songTimeMs));
  }

  private updateSize(): void {
    const parent = this.canvas.parentElement;
    const w = parent ? parent.clientWidth : 760;
    const h = parent ? parent.clientHeight : 560;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.width = Math.max(320, w);
    this.height = Math.max(360, h);
    this.canvas.width = Math.round(this.width * dpr);
    this.canvas.height = Math.round(this.height * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.renderFrame(this.getSongTimeMs());
  }

  private timeToY(targetTimeMs: number, songTimeMs: number, hitY: number): number {
    const delta = targetTimeMs - songTimeMs;
    const travelHeight = hitY - 24;
    return hitY - (delta / LOOKAHEAD_MS) * travelHeight;
  }

  private renderFrame(songTimeMs: number): void {
    const ctx = this.ctx;
    const w = this.width;
    const h = this.height;

    ctx.clearRect(0, 0, w, h);

    // Stage floor backdrop
    ctx.fillStyle = "#12100E";
    ctx.fillRect(0, 0, w, h);

    const trackW = Math.min(w - 48, 560);
    const trackX = Math.round((w - trackW) / 2);
    const laneW = trackW / LANE_COUNT;
    const hitY = h - 92;

    // Slight top recess shadow border for highway bed
    ctx.fillStyle = "#1A1714";
    ctx.fillRect(trackX, 0, trackW, h);

    // Active lane highlight strips on key press
    for (let lane = 0; lane < LANE_COUNT; lane += 1) {
      if (this.pressedLanes.has(lane)) {
        ctx.fillStyle = LANE_BG_TINTS[lane];
        ctx.fillRect(trackX + lane * laneW, 0, laneW, hitY);
      }
    }

    // Muted stem visual tint across the highway when a Miss silences the player's part
    if (this.isPartMuted && this.status === "playing") {
      ctx.fillStyle = "rgba(180, 52, 42, 0.14)";
      ctx.fillRect(trackX, 0, trackW, h);
    }

    // Subtle beat guide lines synced strictly to songTimeMs
    const firstBeat = Math.floor((songTimeMs - PAST_VISIBLE_MS) / BEAT_MS) * BEAT_MS;
    for (let beatMs = firstBeat; beatMs <= songTimeMs + LOOKAHEAD_MS; beatMs += BEAT_MS) {
      if (beatMs < 0) continue;
      const y = this.timeToY(beatMs, songTimeMs, hitY);
      if (y < 0 || y > hitY + 12) continue;
      const isBarLine = Math.round(beatMs / BEAT_MS) % 4 === 0;
      ctx.strokeStyle = isBarLine ? "rgba(244, 239, 230, 0.18)" : "rgba(244, 239, 230, 0.06)";
      ctx.lineWidth = isBarLine ? 1.5 : 1;
      ctx.beginPath();
      ctx.moveTo(trackX, y);
      ctx.lineTo(trackX + trackW, y);
      ctx.stroke();
    }

    // Vertical lane dividers
    ctx.strokeStyle = "rgba(244, 239, 230, 0.10)";
    ctx.lineWidth = 1;
    for (let i = 0; i <= LANE_COUNT; i += 1) {
      const x = trackX + i * laneW;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
    }

    // Outer rail accents
    ctx.strokeStyle = this.isPartMuted ? "#B4342A" : "#4A433C";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(trackX, 0);
    ctx.lineTo(trackX, h);
    ctx.moveTo(trackX + trackW, 0);
    ctx.lineTo(trackX + trackW, h);
    ctx.stroke();

    // Hit line
    ctx.fillStyle = "#F4EFE6";
    ctx.fillRect(trackX, hitY - 2, trackW, 4);

    // Receptor pads and keycap labels below hit line
    const padInset = Math.max(8, laneW * 0.11);
    const padH = 44;
    const padY = hitY + 16;
    for (let lane = 0; lane < LANE_COUNT; lane += 1) {
      const x = trackX + lane * laneW;
      const pressed = this.pressedLanes.has(lane);
      const color = LANE_COLORS[lane];

      // Receptor strike slot right on the hit line
      ctx.fillStyle = pressed ? color : "rgba(244, 239, 230, 0.08)";
      ctx.fillRect(x + padInset, hitY - 11, laneW - padInset * 2, 22);
      ctx.strokeStyle = pressed ? "#F4EFE6" : color;
      ctx.lineWidth = pressed ? 2 : 1.5;
      ctx.strokeRect(x + padInset, hitY - 11, laneW - padInset * 2, 22);

      // Keycap block
      ctx.fillStyle = pressed ? color : "#25211D";
      ctx.strokeStyle = pressed ? color : "#5C544C";
      ctx.lineWidth = 1.5;
      roundRect(ctx, x + padInset, padY + (pressed ? 2 : 0), laneW - padInset * 2, padH, 6);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = pressed ? "#141210" : "#F4EFE6";
      ctx.font = '700 18px "Overpass Mono", ui-monospace, monospace';
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(LANE_LABELS[lane], x + laneW / 2, padY + padH / 2 + (pressed ? 2 : 0));
    }

    // Notes and hold sustain bars
    const noteH = 20;
    const tailInset = Math.max(20, laneW * 0.34);
    for (const note of this.notes) {
      const noteEndMs = note.timeMs + note.durationMs;
      if (noteEndMs < songTimeMs - PAST_VISIBLE_MS) continue;
      if (note.timeMs > songTimeMs + LOOKAHEAD_MS) break;
      if (note.judged && note.judgment !== "miss" && !note.holding && note.holdFinished) {
        continue;
      }
      if (note.judged && note.judgment !== "miss" && note.durationMs === 0) {
        continue;
      }

      const laneX = trackX + note.lane * laneW;
      const headY = this.timeToY(note.timeMs, songTimeMs, hitY);
      const color = LANE_COLORS[note.lane];
      const missed = note.judgment === "miss";

      if (note.durationMs > 0) {
        const tailTopY = Math.max(0, this.timeToY(noteEndMs, songTimeMs, hitY));
        const tailBottomY = note.holding ? hitY : Math.min(hitY + 18, headY);
        if (tailBottomY > tailTopY) {
          ctx.fillStyle = missed
            ? "rgba(180, 52, 42, 0.30)"
            : note.holding
              ? color
              : hexWithAlpha(color, 0.58);
          roundRect(
            ctx,
            laneX + tailInset,
            tailTopY,
            laneW - tailInset * 2,
            tailBottomY - tailTopY,
            5,
          );
          ctx.fill();

          if (note.holding) {
            ctx.strokeStyle = "#F4EFE6";
            ctx.lineWidth = 1.5;
            ctx.stroke();
          }
        }
      }

      // Draw head gem unless it is already being held past the hit line
      if (!note.holding && headY >= -noteH && headY <= h) {
        ctx.fillStyle = missed ? "#6E302B" : color;
        roundRect(
          ctx,
          laneX + padInset,
          headY - noteH / 2,
          laneW - padInset * 2,
          noteH,
          5,
        );
        ctx.fill();

        // Crisp top highlight bar for fast peripheral reading
        ctx.fillStyle = missed ? "rgba(244,239,230,0.22)" : "rgba(255,250,242,0.72)";
        ctx.fillRect(laneX + padInset + 6, headY - noteH / 2 + 3, laneW - padInset * 2 - 12, 4);
      }
    }

    // Active hit bursts
    this.bursts = this.bursts.filter((b) => songTimeMs - b.bornTimeMs < 240);
    for (const burst of this.bursts) {
      const age = (songTimeMs - burst.bornTimeMs) / 240;
      const cx = trackX + burst.lane * laneW + laneW / 2;
      const radius = 16 + age * 28;
      ctx.strokeStyle =
        burst.judgment === "perfect"
          ? `rgba(244, 239, 230, ${1 - age})`
          : burst.judgment === "good"
            ? `rgba(230, 168, 46, ${1 - age})`
            : `rgba(216, 76, 62, ${1 - age})`;
      ctx.lineWidth = 3 * (1 - age * 0.6);
      ctx.beginPath();
      ctx.arc(cx, hitY, radius, 0, Math.PI * 2);
      ctx.stroke();
    }

    // On-canvas judgment readout right above the hit line
    const jAge = songTimeMs - this.lastJudgmentTimeMs;
    if (this.lastJudgment && this.status === "playing" && jAge >= 0 && jAge < 650) {
      const alpha = jAge > 450 ? 1 - (jAge - 450) / 200 : 1;
      const label =
        this.lastJudgment === "perfect"
          ? "PERFECT"
          : this.lastJudgment === "good"
            ? "GOOD"
            : "MISS";
      ctx.save();
      ctx.globalAlpha = Math.max(0, alpha);
      ctx.font = '800 24px "Archivo", system-ui, sans-serif';
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillStyle =
        this.lastJudgment === "perfect"
          ? "#F4EFE6"
          : this.lastJudgment === "good"
            ? "#E6A82E"
            : "#EF6A5B";
      ctx.fillText(label, w / 2, hitY - 126);

      if (this.lastJudgmentDeltaMs !== null) {
        const sign = this.lastJudgmentDeltaMs > 0 ? "+" : "";
        ctx.font = '600 13px "Overpass Mono", ui-monospace, monospace';
        ctx.fillStyle = "#D4CBC0";
        ctx.fillText(`${sign}${this.lastJudgmentDeltaMs} ms`, w / 2, hitY - 101);
      }
      ctx.restore();
    }

    // Explicit muted indicator on the canvas edge
    if (this.isPartMuted && this.status === "playing") {
      ctx.fillStyle = "#B4342A";
      roundRect(ctx, w / 2 - 86, 18, 172, 30, 4);
      ctx.fill();
      ctx.fillStyle = "#F4EFE6";
      ctx.font = '700 12px "Overpass Mono", ui-monospace, monospace';
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(`${this.activePart.toUpperCase()} STEM MUTED`, w / 2, 33);
    }

    // Idle / ready cue inside canvas before pressing Play
    if (this.status === "ready" || this.status === "idle") {
      ctx.fillStyle = "rgba(18, 16, 14, 0.72)";
      ctx.fillRect(trackX, hitY - 168, trackW, 74);
      ctx.fillStyle = "#F4EFE6";
      ctx.font = '600 16px "Archivo", system-ui, sans-serif';
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("Press Start Song to begin", w / 2, hitY - 139);
      ctx.fillStyle = "#C7BEB2";
      ctx.font = '500 13px "Overpass Mono", ui-monospace, monospace';
      ctx.fillText("Keys: A  S  D  J  K", w / 2, hitY - 114);
    }

    // End overlay message (full results screen lands in Stage 2)
    if (this.status === "ended") {
      ctx.fillStyle = "rgba(18, 16, 14, 0.80)";
      ctx.fillRect(trackX, hitY - 180, trackW, 92);
      ctx.fillStyle = "#F4EFE6";
      ctx.font = '700 20px "Archivo", system-ui, sans-serif';
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("Song finished", w / 2, hitY - 148);
      ctx.fillStyle = "#C7BEB2";
      ctx.font = '500 14px "Overpass Mono", ui-monospace, monospace';
      ctx.fillText(
        `Score ${this.scoreState.score.toLocaleString()}  |  Max combo ${this.scoreState.maxCombo}`,
        w / 2,
        hitY - 118,
      );
    }
  }
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function hexWithAlpha(hex: string, alpha: number): string {
  const clean = hex.replace("#", "");
  const r = Number.parseInt(clean.slice(0, 2), 16);
  const g = Number.parseInt(clean.slice(2, 4), 16);
  const b = Number.parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}
