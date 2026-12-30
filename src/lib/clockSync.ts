export interface ClockSample {
  t0Ms: number;
  t1Ms: number;
  serverNowMs: number;
}

export interface ClockEstimate {
  /** Add to local monotonic clock (performance.now()) to estimate server epoch ms. */
  offsetMs: number;
  minRttMs: number;
  sampleCount: number;
}

/**
 * Estimate clock offset from ping/pong samples using NTP midpoint math.
 * Keeps the lowest-RTT half to reject network spikes.
 */
export function estimateClockOffset(samples: ClockSample[]): ClockEstimate | null {
  const valid = samples
    .filter(
      (s) =>
        Number.isFinite(s.t0Ms) &&
        Number.isFinite(s.t1Ms) &&
        Number.isFinite(s.serverNowMs) &&
        s.t1Ms >= s.t0Ms,
    )
    .map((s) => ({
      rttMs: s.t1Ms - s.t0Ms,
      offsetMs: s.serverNowMs - (s.t0Ms + s.t1Ms) / 2,
    }))
    .sort((a, b) => a.rttMs - b.rttMs);

  if (valid.length === 0) return null;

  const keepCount = Math.max(1, Math.ceil(valid.length / 2));
  const best = valid.slice(0, keepCount);
  const offsets = best.map((b) => b.offsetMs).sort((a, b) => a - b);
  const mid = Math.floor(offsets.length / 2);
  const medianOffset =
    offsets.length % 2 === 0
      ? (offsets[mid - 1] + offsets[mid]) / 2
      : offsets[mid];

  return {
    offsetMs: medianOffset,
    minRttMs: Math.round(valid[0].rttMs * 10) / 10,
    sampleCount: valid.length,
  };
}
