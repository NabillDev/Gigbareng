import type { InstrumentPart, SongMeta } from "./types.ts";

interface ActiveStemNode {
  source: AudioBufferSourceNode;
  gain: GainNode;
}

export class BandAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private buffers = new Map<InstrumentPart, AudioBuffer>();
  private loadedSongId: string | null = null;
  private activeStems = new Map<InstrumentPart, ActiveStemNode>();
  private backingNode: AudioBufferSourceNode | null = null;
  private backingBuffer: AudioBuffer | null = null;
  private vocalsNode: AudioBufferSourceNode | null = null;
  private vocalsGain: GainNode | null = null;
  private vocalsBuffer: AudioBuffer | null = null;
  private startAudioTimeSec = 0;
  private maxBufferDurationSec = 0;
  private playing = false;

  ensureContext(): AudioContext {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext })
          .webkitAudioContext;
      if (!AudioCtx) {
        throw new Error("Web Audio API is not supported in this browser.");
      }
      this.ctx = new AudioCtx({ latencyHint: "interactive" });
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = 0.85;
      this.masterGain.connect(this.ctx.destination);
    }
    return this.ctx;
  }

  async resume(): Promise<AudioContext> {
    const ctx = this.ensureContext();
    if (ctx.state === "suspended") {
      await ctx.resume();
    }
    return ctx;
  }

  async pause(): Promise<void> {
    if (this.ctx && this.playing && this.ctx.state === "running") {
      await this.ctx.suspend();
    }
  }

  async resumePlayback(): Promise<void> {
    if (this.ctx && this.playing && this.ctx.state === "suspended") {
      await this.ctx.resume();
    }
  }

  getCurrentTimeSec(): number {
    return this.ctx ? this.ctx.currentTime : 0;
  }

  async preloadSong(
    meta: SongMeta,
    basePath = "/songs/demo",
    onProgress?: (loaded: number, total: number) => void,
  ): Promise<void> {
    if (this.loadedSongId === meta.id && this.buffers.size === meta.parts.length) {
      onProgress?.(meta.parts.length, meta.parts.length);
      return;
    }

    const ctx = this.ensureContext();
    const total = meta.parts.length;
    let loaded = 0;
    const nextBuffers = new Map<InstrumentPart, AudioBuffer>();
    // Allow browser/edge caching for remote tunnel stems while keeping local dev uncached.
    const stemCache: RequestCache = /^https?:\/\//.test(basePath) ? "default" : "no-store";

    await Promise.all(
      meta.parts.map(async (part) => {
        const stemFile = meta.stemFiles?.[part] ?? `${part}.ogg`;
        const res = await fetch(`${basePath}/stems/${stemFile}`, {
          cache: stemCache,
        });
        if (!res.ok) {
          throw new Error(`Could not load ${part} audio stem (${res.status}).`);
        }
        const arrayBuf = await res.arrayBuffer();
        const audioBuf = await ctx.decodeAudioData(arrayBuf);
        nextBuffers.set(part, audioBuf);
        loaded += 1;
        onProgress?.(loaded, total);
      }),
    );

    // Optional backing stem per PRD song package schema; only fetched when declared.
    let nextBacking: AudioBuffer | null = null;
    if (meta.hasBacking) {
      const backingFile = meta.backingFile ?? "backing.ogg";
      const backingRes = await fetch(`${basePath}/stems/${backingFile}`, {
        cache: stemCache,
      });
      if (backingRes.ok) {
        nextBacking = await ctx.decodeAudioData(await backingRes.arrayBuffer());
      }
    }

    // Optional vocals stem toggled independently in Solo and Multiplayer.
    let nextVocals: AudioBuffer | null = null;
    if (meta.hasVocals) {
      const vocalsFile = meta.vocalsFile ?? "vocals.ogg";
      const vocalsRes = await fetch(`${basePath}/stems/${vocalsFile}`, {
        cache: stemCache,
      });
      if (vocalsRes.ok) {
        nextVocals = await ctx.decodeAudioData(await vocalsRes.arrayBuffer());
      }
    }

    this.buffers = nextBuffers;
    this.backingBuffer = nextBacking;
    this.vocalsBuffer = nextVocals;
    this.loadedSongId = meta.id;
    let maxDur = meta.durationMs / 1000;
    for (const buf of nextBuffers.values()) {
      maxDur = Math.max(maxDur, buf.duration);
    }
    if (nextBacking) {
      maxDur = Math.max(maxDur, nextBacking.duration);
    }
    if (nextVocals) {
      maxDur = Math.max(maxDur, nextVocals.duration);
    }
    this.maxBufferDurationSec = maxDur;
  }

  async startAll(
    startLeadSec = 0.35,
    initiallyMutedParts?: ReadonlySet<InstrumentPart>,
    includeVocals = true,
  ): Promise<number> {
    const ctx = await this.resume();
    return this.startAllAt(
      ctx.currentTime + Math.max(0.08, startLeadSec),
      0,
      initiallyMutedParts,
      includeVocals,
    );
  }

  /**
   * Schedule every stem at one exact AudioContext.currentTime timestamp.
   * When initialOffsetSec > 0, seeks forward so late arrivals stay in sync.
   */
  startAllAt(
    scheduledAudioTimeSec: number,
    initialOffsetSec = 0,
    initiallyMutedParts?: ReadonlySet<InstrumentPart>,
    includeVocals = true,
  ): number {
    this.stop();

    if (!this.ctx || !this.masterGain || this.buffers.size === 0) {
      throw new Error("Stems are not loaded yet.");
    }

    const safeStart = Math.max(this.ctx.currentTime + 0.02, scheduledAudioTimeSec);
    const safeOffset = Math.max(0, initialOffsetSec);
    this.startAudioTimeSec = safeStart - safeOffset;
    this.playing = true;

    for (const [part, buffer] of this.buffers.entries()) {
      const source = this.ctx.createBufferSource();
      const gain = this.ctx.createGain();
      source.buffer = buffer;
      gain.gain.setValueAtTime(initiallyMutedParts?.has(part) ? 0 : 1, safeStart);
      source.connect(gain);
      gain.connect(this.masterGain);
      if (safeOffset < buffer.duration) {
        source.start(safeStart, safeOffset);
      }
      this.activeStems.set(part, { source, gain });
    }

    if (this.backingBuffer && safeOffset < this.backingBuffer.duration) {
      const backingSource = this.ctx.createBufferSource();
      backingSource.buffer = this.backingBuffer;
      backingSource.connect(this.masterGain);
      backingSource.start(safeStart, safeOffset);
      this.backingNode = backingSource;
    }

    if (this.vocalsBuffer && safeOffset < this.vocalsBuffer.duration) {
      const vocalsSource = this.ctx.createBufferSource();
      const vocalsGain = this.ctx.createGain();
      const targetGain = includeVocals ? 1 : 0;
      vocalsSource.buffer = this.vocalsBuffer;
      vocalsGain.gain.value = targetGain;
      vocalsGain.gain.setValueAtTime(targetGain, this.ctx.currentTime);
      vocalsGain.gain.setValueAtTime(targetGain, safeStart);
      vocalsSource.connect(vocalsGain);
      vocalsGain.connect(this.masterGain);
      vocalsSource.start(safeStart, safeOffset);
      this.vocalsNode = vocalsSource;
      this.vocalsGain = vocalsGain;
    }

    return safeStart;
  }

  setVocalsEnabled(enabled: boolean): void {
    const ctx = this.ctx;
    if (!this.vocalsGain || !ctx) return;
    this.vocalsGain.gain.cancelScheduledValues(ctx.currentTime);
    this.vocalsGain.gain.setTargetAtTime(enabled ? 1 : 0, ctx.currentTime, 0.01);
  }

  setPartMuted(part: InstrumentPart, muted: boolean): void {
    const stem = this.activeStems.get(part);
    const ctx = this.ctx;
    if (!stem || !ctx) return;
    // Short ramp avoids audible clicks when muting/unmuting mid-waveform.
    stem.gain.gain.cancelScheduledValues(ctx.currentTime);
    stem.gain.gain.setTargetAtTime(muted ? 0 : 1, ctx.currentTime, 0.008);
  }

  getSongTimeMs(songOffsetMs: number, deviceOffsetMs: number): number {
    if (!this.ctx || !this.playing) return 0;
    return (
      (this.ctx.currentTime - this.startAudioTimeSec) * 1000 -
      songOffsetMs -
      deviceOffsetMs
    );
  }

  hasFinished(): boolean {
    if (!this.ctx || !this.playing) return false;
    return this.ctx.currentTime >= this.startAudioTimeSec + this.maxBufferDurationSec + 0.15;
  }

  stop(): void {
    for (const stem of this.activeStems.values()) {
      try {
        stem.source.stop();
      } catch {
        // Source may not have started or already ended.
      }
      stem.source.disconnect();
      stem.gain.disconnect();
    }
    this.activeStems.clear();

    if (this.backingNode) {
      try {
        this.backingNode.stop();
      } catch {
        // Already ended.
      }
      this.backingNode.disconnect();
      this.backingNode = null;
    }

    if (this.vocalsNode) {
      try {
        this.vocalsNode.stop();
      } catch {
        // Already ended.
      }
      this.vocalsNode.disconnect();
      this.vocalsNode = null;
    }
    if (this.vocalsGain) {
      this.vocalsGain.disconnect();
      this.vocalsGain = null;
    }

    this.playing = false;
  }

  playClick(whenSec: number, accent = false): void {
    const ctx = this.ensureContext();
    if (!this.masterGain) return;
    const osc = ctx.createOscillator();
    const env = ctx.createGain();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(accent ? 1174.66 : 783.99, whenSec);
    env.gain.setValueAtTime(0.0001, whenSec);
    env.gain.exponentialRampToValueAtTime(accent ? 0.45 : 0.28, whenSec + 0.003);
    env.gain.exponentialRampToValueAtTime(0.0001, whenSec + 0.06);
    osc.connect(env);
    env.connect(this.masterGain);
    osc.start(whenSec);
    osc.stop(whenSec + 0.075);
  }

  dispose(): void {
    this.stop();
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
      this.masterGain = null;
    }
    this.buffers.clear();
    this.backingBuffer = null;
    this.vocalsBuffer = null;
    this.loadedSongId = null;
  }
}
