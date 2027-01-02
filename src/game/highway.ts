import type { BandAudioEngine } from "../lib/audioEngine.ts";
import { clampOverlappingHolds } from "../lib/difficulty.ts";
import {
  DEFAULT_KEY_BINDINGS,
  formatKeyLabel,
  normalizeKeyToken,
} from "../lib/keybindings.ts";
import { computeLookaheadMs } from "../lib/preferences.ts";
import {
  applyHoldTicks,
  applyJudgment,
  buildInstrumentBreaks,
  calculateAccuracy,
  computeHoldTicksElapsed,
  createInitialScoreState,
  EARLY_MISS_WINDOW_MS,
  getActiveBreak,
  GOOD_WINDOW_MS,
  type InstrumentBreak,
  judgeTimingDelta,
  LANE_COUNT,
} from "../lib/scoring.ts";
import type { JudgmentEvent } from "../lib/performance.ts";
import type {
  ChartNote,
  ControlLayout,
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
  onLiveUpdate?: (snapshot: HudSnapshot) => void;
}

const MELODIC_COLORS = ["#E85D2A", "#E6A82E", "#4EA87E", "#4C92D4", "#C968A2"];
const MELODIC_TINTS = [
  "rgba(232, 93, 42, 0.14)",
  "rgba(230, 168, 46, 0.13)",
  "rgba(78, 168, 126, 0.13)",
  "rgba(76, 146, 212, 0.13)",
  "rgba(201, 104, 162, 0.13)",
];

// Drums: lane 0 = full-width kick bar, lanes 1..4 = snare, hi-hat, tom, cymbal columns.
const DRUM_COLORS = ["#E85D2A", "#E45E4F", "#E6A82E", "#4C92D4", "#4EA87E"];
const DRUM_TINTS = [
  "rgba(232, 93, 42, 0.14)",
  "rgba(228, 94, 79, 0.14)",
  "rgba(230, 168, 46, 0.13)",
  "rgba(76, 146, 212, 0.13)",
  "rgba(78, 168, 126, 0.13)",
];
const DRUM_PAD_NAMES = ["Snare", "Hi-hat", "Tom", "Cymbal"];

const DEFAULT_LOOKAHEAD_MS = computeLookaheadMs(1);
const PAST_VISIBLE_MS = 220;
const HUD_PUSH_INTERVAL_MS = 50;

export class NoteHighwayController {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private audioEngine: BandAudioEngine;
  private onHudUpdate: (snapshot: HudSnapshot) => void;
  private onSongEnd: (snapshot: HudSnapshot) => void;
  private onLiveUpdate?: (snapshot: HudSnapshot) => void;

  private notes: RuntimeNote[] = [];
  private breaks: InstrumentBreak[] = [];
  private activePart: InstrumentPart = "lead";
  private layout: ControlLayout = "melodic";
  private bindings: string[] = [...DEFAULT_KEY_BINDINGS.melodic];
  private songOffsetMs = 0;
  private deviceOffsetMs = 0;
  private durationMs = 48000;
  private beatMs = 500;
  private lookaheadMs = DEFAULT_LOOKAHEAD_MS;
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
  private judgmentLog: JudgmentEvent[] = [];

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
    this.onLiveUpdate = options.onLiveUpdate;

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
    layout: ControlLayout;
    bindings: string[];
    notes: ChartNote[];
    durationMs: number;
    songOffsetMs: number;
    deviceOffsetMs: number;
    bpm?: number;
    scrollSpeed?: number;
    status?: GameStatus;
  }): void {
    this.activePart = params.part;
    this.layout = params.layout;
    this.bindings = [...params.bindings];
    this.durationMs = params.durationMs;
    this.songOffsetMs = params.songOffsetMs;
    this.deviceOffsetMs = params.deviceOffsetMs;
    this.beatMs = params.bpm && params.bpm > 0 ? 60000 / params.bpm : 500;
    if (params.scrollSpeed !== undefined) {
      this.lookaheadMs = computeLookaheadMs(params.scrollSpeed);
    }
    const sanitized =
      params.layout === "drums"
        ? params.notes.map((n) => ({ ...n, durationMs: 0 }))
        : clampOverlappingHolds(params.notes);
    this.notes = sanitized.map((n) => ({
      ...n,
      judged: false,
      judgment: null,
      holdTicksAwarded: 0,
      holding: false,
      holdFinished: false,
    }));
    this.breaks = buildInstrumentBreaks(sanitized);
    this.scoreState = createInitialScoreState();
    this.isPartMuted = false;
    this.lastJudgment = null;
    this.lastJudgmentDeltaMs = null;
    this.lastJudgmentSeq = 0;
    this.lastJudgmentTimeMs = -9999;
    this.pressedLanes.clear();
    this.activeHolds.clear();
    this.bursts = [];
    this.judgmentLog = [];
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

  pause(): void {
    if (this.status !== "playing") return;
    this.detachInput();
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.pressedLanes.clear();
    for (const note of this.activeHolds.values()) {
      note.holding = false;
    }
    this.activeHolds.clear();
    this.renderFrame(this.getSongTimeMs());
  }

  resume(): void {
    if (this.status !== "playing") return;
    this.attachInput();
    if (this.rafId === null) {
      this.rafId = window.requestAnimationFrame(this.loop);
    }
  }

  stop(nextStatus: GameStatus = "ready"): void {
    this.detachInput();
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.pressedLanes.clear();
    this.activeHolds.clear();
    this.bursts = [];
    this.judgmentLog = [];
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

  getJudgmentLog(): JudgmentEvent[] {
    return [...this.judgmentLog];
  }

  setScrollSpeed(scrollSpeed: number): void {
    const next = computeLookaheadMs(scrollSpeed);
    if (next === this.lookaheadMs) return;
    this.lookaheadMs = next;
    this.renderFrame(this.getSongTimeMs());
  }

  pressLane(lane: number): boolean {
    if (this.status !== "playing") return false;
    if (lane < 0 || lane >= LANE_COUNT) return false;
    if (this.pressedLanes.has(lane)) return false;
    this.pressedLanes.add(lane);
    const songTimeMs = this.getSongTimeMs();
    this.processPassedNotes(songTimeMs);
    this.evaluateKeyPress(lane, songTimeMs);
    return true;
  }

  releaseLane(lane: number): void {
    if (lane < 0 || lane >= LANE_COUNT) return;
    this.pressedLanes.delete(lane);
    const heldNote = this.activeHolds.get(lane);
    if (heldNote) {
      heldNote.holding = false;
      heldNote.holdFinished = true;
      this.activeHolds.delete(lane);
    }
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

  private findLaneForEvent(event: KeyboardEvent): number {
    const token = normalizeKeyToken(event.key, event.code);
    return this.bindings.indexOf(token);
  }

  private handleKeyDown(event: KeyboardEvent): void {
    if (this.status !== "playing") return;
    if (event.repeat || event.metaKey || event.ctrlKey || event.altKey) return;

    const target = event.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === "INPUT" ||
        target.tagName === "SELECT" ||
        target.tagName === "TEXTAREA")
    ) {
      return;
    }

    const lane = this.findLaneForEvent(event);
    if (lane === -1) return;

    event.preventDefault();
    this.pressLane(lane);
  }

  private handleKeyUp(event: KeyboardEvent): void {
    const lane = this.findLaneForEvent(event);
    if (lane === -1) return;

    this.releaseLane(lane);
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
    const roundedDelta = deltaMs === null ? null : Math.round(deltaMs);
    this.scoreState = applyJudgment(this.scoreState, judgment);
    this.lastJudgment = judgment;
    this.lastJudgmentDeltaMs = roundedDelta;
    this.lastJudgmentSeq += 1;
    this.lastJudgmentTimeMs = songTimeMs;
    this.judgmentLog.push({
      timeMs: Math.max(0, Math.round(songTimeMs)),
      judgment,
      deltaMs: roundedDelta,
    });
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
      accuracy: calculateAccuracy(
        this.scoreState.perfect,
        this.scoreState.good,
        this.scoreState.miss,
      ),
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
    const snap = this.buildSnapshot(songTimeMs);
    this.onHudUpdate(snap);
    if (this.status === "playing") {
      this.onLiveUpdate?.(snap);
    }
  }

  private updateSize(): void {
    const parent = this.canvas.parentElement;
    const w = parent ? parent.clientWidth : 760;
    const h = parent ? parent.clientHeight : 560;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.width = Math.max(240, w);
    this.height = Math.max(200, h);
    this.canvas.width = Math.round(this.width * dpr);
    this.canvas.height = Math.round(this.height * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.renderFrame(this.getSongTimeMs());
  }

  private timeToY(targetTimeMs: number, songTimeMs: number, hitY: number): number {
    const delta = targetTimeMs - songTimeMs;
    const travelHeight = hitY - 24;
    return hitY - (delta / this.lookaheadMs) * travelHeight;
  }

  private renderFrame(songTimeMs: number): void {
    const ctx = this.ctx;
    const w = this.width;
    const h = this.height;
    const isDrums = this.layout === "drums";
    const columnCount = isDrums ? 4 : LANE_COUNT;
    const colors = isDrums ? DRUM_COLORS : MELODIC_COLORS;
    const tints = isDrums ? DRUM_TINTS : MELODIC_TINTS;

    ctx.clearRect(0, 0, w, h);

    ctx.fillStyle = "#12100E";
    ctx.fillRect(0, 0, w, h);

    const compact = h < 420 || w < 480;
    const sidePad = w < 480 ? 10 : w < 640 ? 20 : 48;
    const trackW = Math.min(w - sidePad * 2, 560);
    const trackX = Math.round((w - trackW) / 2);
    const colW = trackW / columnCount;
    const hitY = isDrums ? h - (compact ? 86 : 122) : h - (compact ? 64 : 92);

    ctx.fillStyle = "#1A1714";
    ctx.fillRect(trackX, 0, trackW, h);

    // Highlight pressed lanes
    if (isDrums) {
      if (this.pressedLanes.has(0)) {
        ctx.fillStyle = DRUM_TINTS[0];
        ctx.fillRect(trackX, hitY - 16, trackW, 32);
      }
      for (let col = 0; col < 4; col += 1) {
        if (this.pressedLanes.has(col + 1)) {
          ctx.fillStyle = tints[col + 1];
          ctx.fillRect(trackX + col * colW, 0, colW, hitY);
        }
      }
    } else {
      for (let lane = 0; lane < LANE_COUNT; lane += 1) {
        if (this.pressedLanes.has(lane)) {
          ctx.fillStyle = tints[lane];
          ctx.fillRect(trackX + lane * colW, 0, colW, hitY);
        }
      }
    }

    if (this.isPartMuted && this.status === "playing") {
      ctx.fillStyle = "rgba(180, 52, 42, 0.14)";
      ctx.fillRect(trackX, 0, trackW, h);
    }

    // Beat guide lines
    const firstBeat = Math.floor((songTimeMs - PAST_VISIBLE_MS) / this.beatMs) * this.beatMs;
    for (let beatMs = firstBeat; beatMs <= songTimeMs + this.lookaheadMs; beatMs += this.beatMs) {
      if (beatMs < 0) continue;
      const y = this.timeToY(beatMs, songTimeMs, hitY);
      if (y < 0 || y > hitY + 12) continue;
      const isBarLine = Math.round(beatMs / this.beatMs) % 4 === 0;
      ctx.strokeStyle = isBarLine
        ? "rgba(244, 239, 230, 0.18)"
        : "rgba(244, 239, 230, 0.06)";
      ctx.lineWidth = isBarLine ? 1.5 : 1;
      ctx.beginPath();
      ctx.moveTo(trackX, y);
      ctx.lineTo(trackX + trackW, y);
      ctx.stroke();
    }

    // Vertical lane dividers
    ctx.strokeStyle = "rgba(244, 239, 230, 0.10)";
    ctx.lineWidth = 1;
    for (let i = 0; i <= columnCount; i += 1) {
      const x = trackX + i * colW;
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

    // Instrument rest countdown drawn behind incoming notes so entries stay unobstructed.
    if (this.status === "playing" && songTimeMs >= 0) {
      const activeBreak = getActiveBreak(this.breaks, songTimeMs);
      if (activeBreak) {
        const remainingMs = Math.max(0, activeBreak.endMs - songTimeMs);
        const totalMs = Math.max(1, activeBreak.endMs - activeBreak.startMs);
        const ratio = Math.min(1, remainingMs / totalMs);
        const countdownSec = Math.ceil(remainingMs / 1000);
        const isFinalLeadIn = remainingMs <= 3000;
        const boxW = Math.min(trackW - 20, 240);
        const boxH = 82;
        const boxX = Math.round((w - boxW) / 2);
        const boxY = this.isPartMuted ? 58 : 20;

        ctx.fillStyle = "rgba(18, 16, 14, 0.90)";
        roundRect(ctx, boxX, boxY, boxW, boxH, 8);
        ctx.fill();
        ctx.strokeStyle = isFinalLeadIn ? "#E85D2A" : "#7B7065";
        ctx.lineWidth = 1.5;
        ctx.stroke();

        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillStyle = "#C7BEB2";
        ctx.font = '600 11px "Overpass Mono", ui-monospace, monospace';
        const label = activeBreak.isIntro
          ? `${this.activePart.toUpperCase()} STARTS IN`
          : `${this.activePart.toUpperCase()} BACK IN`;
        ctx.fillText(label, w / 2, boxY + 20);

        ctx.fillStyle = isFinalLeadIn ? "#E85D2A" : "#F4EFE6";
        ctx.font = '800 32px "Archivo", system-ui, sans-serif';
        ctx.fillText(`${countdownSec}`, w / 2, boxY + 48);

        const barPad = 18;
        const barW = boxW - barPad * 2;
        const barY = boxY + boxH - 12;
        ctx.fillStyle = "rgba(244, 239, 230, 0.16)";
        roundRect(ctx, boxX + barPad, barY, barW, 4, 2);
        ctx.fill();
        ctx.fillStyle = isFinalLeadIn ? "#E85D2A" : "#C7BEB2";
        roundRect(ctx, boxX + barPad, barY, Math.max(4, barW * ratio), 4, 2);
        ctx.fill();
      }
    }

    // Draw drum kick bars behind pad notes so simultaneous kick+snare hits stay clear.
    const padInset = Math.max(4, colW * 0.1);
    const noteH = 16;
    if (isDrums) {
      for (const note of this.notes) {
        if (note.lane !== 0) continue;
        if (note.timeMs < songTimeMs - PAST_VISIBLE_MS) continue;
        if (note.timeMs > songTimeMs + this.lookaheadMs) break;
        if (note.judged && note.judgment !== "miss") continue;

        const y = this.timeToY(note.timeMs, songTimeMs, hitY);
        const missed = note.judgment === "miss";
        ctx.fillStyle = missed ? "#6E302B" : DRUM_COLORS[0];
        ctx.fillRect(trackX + 6, y - 5, trackW - 12, 10);
        ctx.fillStyle = missed ? "rgba(244,239,230,0.22)" : "rgba(255,250,242,0.72)";
        ctx.fillRect(trackX + 18, y - 2, trackW - 36, 2);
      }
    }

    // Receptors and keycaps
    const padH = compact ? 30 : 44;
    const padY = hitY + (compact ? 10 : 16);
    for (let col = 0; col < columnCount; col += 1) {
      const laneIdx = isDrums ? col + 1 : col;
      const x = trackX + col * colW;
      const pressed = this.pressedLanes.has(laneIdx);
      const color = colors[laneIdx];
      const keyText = formatKeyLabel(this.bindings[laneIdx] ?? "");

      ctx.fillStyle = pressed ? color : "rgba(244, 239, 230, 0.08)";
      ctx.fillRect(x + padInset, hitY - 11, colW - padInset * 2, 22);
      ctx.strokeStyle = pressed ? "#F4EFE6" : color;
      ctx.lineWidth = pressed ? 2 : 1.5;
      ctx.strokeRect(x + padInset, hitY - 11, colW - padInset * 2, 22);

      ctx.fillStyle = pressed ? color : "#25211D";
      ctx.strokeStyle = pressed ? color : "#5C544C";
      ctx.lineWidth = 1.5;
      roundRect(ctx, x + padInset, padY + (pressed ? 2 : 0), colW - padInset * 2, padH, 6);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = pressed ? "#141210" : "#F4EFE6";
      ctx.font =
        keyText.length > 2
          ? `700 ${compact ? 11 : 13}px "Overpass Mono", ui-monospace, monospace`
          : `700 ${compact ? 14 : 17}px "Overpass Mono", ui-monospace, monospace`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(
        keyText,
        x + colW / 2,
        padY + (isDrums ? (compact ? 11 : 18) : padH / 2) + (pressed ? 2 : 0),
      );

      if (isDrums) {
        ctx.fillStyle = pressed ? "#141210" : "#C2B8AA";
        ctx.font = `600 ${compact ? 9 : 10}px "Archivo", system-ui, sans-serif`;
        ctx.fillText(
          DRUM_PAD_NAMES[col],
          x + colW / 2,
          padY + (compact ? 23 : 34) + (pressed ? 2 : 0),
        );
      }
    }

    // Full-width kick pedal keycap below drum pads
    if (isDrums) {
      const kickPressed = this.pressedLanes.has(0);
      const kickKey = formatKeyLabel(this.bindings[0] ?? "space");
      const kickY = padY + padH + (compact ? 6 : 10);
      const kickH = compact ? 24 : 34;
      ctx.fillStyle = kickPressed ? DRUM_COLORS[0] : "#25211D";
      ctx.strokeStyle = kickPressed ? DRUM_COLORS[0] : "#7B7065";
      ctx.lineWidth = 1.5;
      roundRect(
        ctx,
        trackX + padInset,
        kickY + (kickPressed ? 2 : 0),
        trackW - padInset * 2,
        kickH,
        6,
      );
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = kickPressed ? "#141210" : "#F4EFE6";
      ctx.font = `700 ${compact ? 11 : 13}px "Overpass Mono", ui-monospace, monospace`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(
        `Kick: ${kickKey}`,
        w / 2,
        kickY + kickH / 2 + (kickPressed ? 2 : 0),
      );
    }

    // Notes and hold sustain bars
    const tailInset = Math.max(10, colW * 0.34);
    for (const note of this.notes) {
      if (isDrums && note.lane === 0) continue;
      const noteEndMs = note.timeMs + note.durationMs;
      if (noteEndMs < songTimeMs - PAST_VISIBLE_MS) continue;
      if (note.timeMs > songTimeMs + this.lookaheadMs) break;
      if (note.judged && note.judgment !== "miss" && !note.holding && note.holdFinished) {
        continue;
      }
      if (note.judged && note.judgment !== "miss" && note.durationMs === 0) {
        continue;
      }

      const col = isDrums ? note.lane - 1 : note.lane;
      if (col < 0 || col >= columnCount) continue;

      const laneX = trackX + col * colW;
      const headY = this.timeToY(note.timeMs, songTimeMs, hitY);
      const color = colors[note.lane] ?? colors[0];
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
            colW - tailInset * 2,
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

      if (!note.holding && headY >= -noteH && headY <= h) {
        ctx.fillStyle = missed ? "#6E302B" : color;
        roundRect(
          ctx,
          laneX + padInset,
          headY - noteH / 2,
          colW - padInset * 2,
          noteH,
          5,
        );
        ctx.fill();

        ctx.fillStyle = missed ? "rgba(244,239,230,0.22)" : "rgba(255,250,242,0.72)";
        ctx.fillRect(laneX + padInset + 6, headY - noteH / 2 + 3, colW - padInset * 2 - 12, 4);
      }
    }

    // Active hit bursts
    this.bursts = this.bursts.filter((b) => {
      const elapsed = songTimeMs - b.bornTimeMs;
      return elapsed >= 0 && elapsed < 240;
    });
    for (const burst of this.bursts) {
      const age = Math.min(1, Math.max(0, (songTimeMs - burst.bornTimeMs) / 240));
      const stroke =
        burst.judgment === "perfect"
          ? `rgba(244, 239, 230, ${1 - age})`
          : burst.judgment === "good"
            ? `rgba(230, 168, 46, ${1 - age})`
            : `rgba(216, 76, 62, ${1 - age})`;
      ctx.strokeStyle = stroke;
      ctx.lineWidth = Math.max(0.5, 3 * (1 - age * 0.6));

      if (isDrums && burst.lane === 0) {
        const inset = age * 12;
        ctx.strokeRect(
          trackX + 6 + inset,
          hitY - 8 - age * 6,
          Math.max(4, trackW - 12 - inset * 2),
          Math.max(4, 16 + age * 12),
        );
      } else {
        const col = isDrums ? burst.lane - 1 : burst.lane;
        const cx = trackX + col * colW + colW / 2;
        const radius = Math.max(1, 16 + age * 28);
        ctx.beginPath();
        ctx.arc(cx, hitY, radius, 0, Math.PI * 2);
        ctx.stroke();
      }
    }

    // On-canvas judgment readout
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

    if (this.status === "playing" && songTimeMs < 0) {
      const countdownSec = Math.ceil(-songTimeMs / 1000);
      const hintKeys = isDrums
        ? `Kick: ${formatKeyLabel(this.bindings[0])}  |  ${this.bindings
            .slice(1)
            .map(formatKeyLabel)
            .join("  ")}`
        : `Keys: ${this.bindings.map(formatKeyLabel).join("  ")}`;
      ctx.fillStyle = "rgba(18, 16, 14, 0.84)";
      ctx.fillRect(trackX, hitY - 210, trackW, 114);
      ctx.fillStyle = "#E85D2A";
      ctx.font = '800 52px "Archivo", system-ui, sans-serif';
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(`${countdownSec}`, w / 2, hitY - 168);
      ctx.fillStyle = "#F4EFE6";
      ctx.font = '600 13px "Archivo", system-ui, sans-serif';
      ctx.fillText("Get ready", w / 2, hitY - 130);
      ctx.fillStyle = "#C7BEB2";
      ctx.font = '500 12px "Overpass Mono", ui-monospace, monospace';
      ctx.fillText(hintKeys, w / 2, hitY - 110);
    }

    if (this.status === "ready" || this.status === "idle") {
      const hintKeys = isDrums
        ? `Kick: ${formatKeyLabel(this.bindings[0])}  |  ${this.bindings
            .slice(1)
            .map(formatKeyLabel)
            .join("  ")}`
        : `Keys: ${this.bindings.map(formatKeyLabel).join("  ")}`;
      ctx.fillStyle = "rgba(18, 16, 14, 0.78)";
      ctx.fillRect(trackX, hitY - 168, trackW, 74);
      ctx.fillStyle = "#F4EFE6";
      ctx.font = '600 16px "Archivo", system-ui, sans-serif';
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("Press Start Song to begin", w / 2, hitY - 139);
      ctx.fillStyle = "#C7BEB2";
      ctx.font = '500 13px "Overpass Mono", ui-monospace, monospace';
      ctx.fillText(hintKeys, w / 2, hitY - 114);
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
