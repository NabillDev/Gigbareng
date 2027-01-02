"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  analyzePerformance,
  expandWireBreakdown,
  filterRealPlayerResults,
  getTierForAccuracy,
  type JudgmentEvent,
  type PerformanceSummary,
} from "@/lib/performance";
import type { RoomResultRow } from "@/lib/roomTypes";
import { type InstrumentPart, PART_LABELS } from "@/lib/types";

export interface SoloTierSummary {
  part: InstrumentPart;
  score: number;
  accuracy: number;
  maxCombo: number;
  perfect: number;
  good: number;
  miss: number;
}

interface MultiplayerTierModalProps {
  open: boolean;
  mode?: "multiplayer" | "solo";
  songTitle: string;
  durationMs: number;
  myId?: string | null;
  results: RoomResultRow[];
  soloSummary?: SoloTierSummary | null;
  judgmentLog: JudgmentEvent[];
  isHost?: boolean;
  onClose: () => void;
  onBackToLobby?: () => void;
  onPlayAgain?: () => void;
}

function formatClock(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

function formatTimingBias(avgDeltaMs: number | null): string {
  if (avgDeltaMs === null) return "No hit timing recorded";
  if (Math.abs(avgDeltaMs) <= 10) {
    return `Centered (${avgDeltaMs >= 0 ? "+" : ""}${avgDeltaMs} ms)`;
  }
  return avgDeltaMs < 0
    ? `Tends early (${avgDeltaMs} ms)`
    : `Tends late (+${avgDeltaMs} ms)`;
}

export function MultiplayerTierModal({
  open,
  mode = "multiplayer",
  songTitle,
  durationMs,
  myId = null,
  results,
  soloSummary = null,
  judgmentLog,
  isHost = false,
  onClose,
  onBackToLobby,
  onPlayAgain,
}: MultiplayerTierModalProps) {
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const [selectedPlayerId, setSelectedPlayerId] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setSelectedPlayerId(null);
      return;
    }
    closeBtnRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  const realPlayers = useMemo(
    () => (mode === "multiplayer" ? filterRealPlayerResults(results) : []),
    [mode, results],
  );

  const myRow = useMemo(
    () => realPlayers.find((r) => r.playerId === myId) ?? null,
    [realPlayers, myId],
  );

  const inspectedPlayer = useMemo(() => {
    if (mode === "solo") return null;
    if (selectedPlayerId) {
      const match = realPlayers.find((r) => r.playerId === selectedPlayerId);
      if (match) return match;
    }
    return myRow ?? realPlayers[0] ?? null;
  }, [mode, selectedPlayerId, realPlayers, myRow]);

  const { summary, hasChartData } = useMemo((): {
    summary: PerformanceSummary;
    hasChartData: boolean;
  } => {
    const localSummary = analyzePerformance(judgmentLog, durationMs, 10);
    if (mode === "solo") {
      return { summary: localSummary, hasChartData: judgmentLog.length > 0 };
    }
    if (!inspectedPlayer) {
      return { summary: localSummary, hasChartData: judgmentLog.length > 0 };
    }
    if (inspectedPlayer.playerId === myId && judgmentLog.length > 0) {
      return { summary: localSummary, hasChartData: true };
    }
    if (inspectedPlayer.breakdown) {
      return {
        summary: expandWireBreakdown(inspectedPlayer.breakdown, durationMs),
        hasChartData: true,
      };
    }
    return { summary: localSummary, hasChartData: false };
  }, [mode, inspectedPlayer, myId, judgmentLog, durationMs]);

  if (!open) return null;

  const isSolo = mode === "solo";
  const heroSource = isSolo ? soloSummary : myRow;
  const chartSubject =
    isSolo || !inspectedPlayer || inspectedPlayer.playerId === myId
      ? "you"
      : `${inspectedPlayer.nickname} (${PART_LABELS[inspectedPlayer.part]})`;
  const myTier = heroSource
    ? getTierForAccuracy(heroSource.accuracy)
    : { tier: summary.tier, label: summary.tierLabel };
  const maxBucketTotal = Math.max(1, ...summary.buckets.map((b) => b.total));
  const chartW = 560;
  const chartH = 148;
  const padTop = 14;
  const padBottom = 26;
  const plotH = chartH - padTop - padBottom;
  const slotW = chartW / summary.buckets.length;
  const barW = Math.max(14, slotW - 12);

  return (
    <div
      className="tier-modal-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="tier-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="tier-modal-title"
      >
        <div className="tier-modal-head">
          <div className="tier-hero">
            <span className={`tier-badge tier-badge-lg tier-${myTier.tier}`} aria-label={`Tier ${myTier.tier}`}>
              {myTier.tier}
            </span>
            <div>
              <h2 id="tier-modal-title">{myTier.label}</h2>
              <p className="song-meta">
                {songTitle}
                {heroSource
                  ? ` · ${PART_LABELS[heroSource.part]} · ${heroSource.accuracy.toFixed(1)}% · ${heroSource.score.toLocaleString()} pts`
                  : ""}
              </p>
            </div>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            className="btn btn-secondary btn-compact"
            onClick={onClose}
          >
            Close
          </button>
        </div>

        {isSolo && soloSummary ? (
          <section className="tier-section" aria-labelledby="solo-run-heading">
            <h3 id="solo-run-heading" className="sr-only">
              Solo run summary
            </h3>
            <div className="tier-solo-stats tabular">
              <div className="tier-solo-stat">
                <span className="hud-label">Score</span>
                <strong>{soloSummary.score.toLocaleString()}</strong>
              </div>
              <div className="tier-solo-stat">
                <span className="hud-label">Accuracy</span>
                <strong>{soloSummary.accuracy.toFixed(1)}%</strong>
              </div>
              <div className="tier-solo-stat">
                <span className="hud-label">Max combo</span>
                <strong>{soloSummary.maxCombo}</strong>
              </div>
              <div className="tier-solo-stat">
                <span className="hud-label">P / G / M</span>
                <strong className="mono">
                  {soloSummary.perfect} / {soloSummary.good} / {soloSummary.miss}
                </strong>
              </div>
            </div>
          </section>
        ) : (
          <section className="tier-section" aria-labelledby="real-players-heading">
            <div className="tier-section-head">
              <h3 id="real-players-heading">Player standings</h3>
              <span className="song-meta mono">
                {realPlayers.length} real {realPlayers.length === 1 ? "player" : "players"} (bots excluded)
                {realPlayers.length > 1 ? " · Click a player to inspect graph" : ""}
              </span>
            </div>

            {realPlayers.length === 0 ? (
              <p className="part-note">No real player scores were recorded for this run.</p>
            ) : (
              <div className="results-table-wrap">
                <table className="results-table">
                  <thead>
                    <tr>
                      <th scope="col">#</th>
                      <th scope="col">Player</th>
                      <th scope="col">Part</th>
                      <th scope="col">Tier</th>
                      <th scope="col" className="num">Score</th>
                      <th scope="col" className="num">Accuracy</th>
                      <th scope="col" className="num">P / G / M</th>
                    </tr>
                  </thead>
                  <tbody>
                    {realPlayers.map((player, index) => {
                      const rowTier = getTierForAccuracy(player.accuracy).tier;
                      const isMe = player.playerId === myId;
                      const isSelected =
                        inspectedPlayer?.playerId !== null &&
                        inspectedPlayer?.playerId === player.playerId;
                      const rowClass = isSelected
                        ? "results-row-selected"
                        : isMe
                          ? "results-row-you"
                          : undefined;
                      return (
                        <tr
                          key={player.playerId ?? `${player.part}-${index}`}
                          className={rowClass}
                        >
                          <td className="mono tabular">{index + 1}</td>
                          <td>
                            {player.playerId ? (
                              <button
                                type="button"
                                className="tier-player-pick"
                                aria-pressed={isSelected}
                                onClick={() => setSelectedPlayerId(player.playerId)}
                              >
                                <strong>{player.nickname}</strong>
                              </button>
                            ) : (
                              <strong>{player.nickname}</strong>
                            )}{" "}
                            {isMe && <span className="role-tag role-tag-you mono">YOU</span>}
                          </td>
                          <td className="part-cell">{PART_LABELS[player.part]}</td>
                          <td>
                            <span className={`tier-badge tier-badge-sm tier-${rowTier}`}>
                              {rowTier}
                            </span>
                          </td>
                          <td className="num tabular">{player.score.toLocaleString()}</td>
                          <td className="num tabular">{player.accuracy.toFixed(1)}%</td>
                          <td className="num mono tabular">
                            {player.perfect} / {player.good} / {player.miss}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}

        <section className="tier-section" aria-labelledby="perf-graph-heading">
          <div className="tier-section-head">
            <h3 id="perf-graph-heading">Where {chartSubject} hit or missed across the song</h3>
            <div className="tier-legend mono" aria-hidden="true">
              <span>
                <i className="tier-dot tier-dot-p" /> Perfect
              </span>
              <span>
                <i className="tier-dot tier-dot-g" /> Good
              </span>
              <span>
                <i className="tier-dot tier-dot-m" /> Miss
              </span>
            </div>
          </div>

          {!hasChartData ? (
            <p className="part-note">
              {!isSolo && inspectedPlayer && inspectedPlayer.playerId !== myId
                ? `${inspectedPlayer.nickname} has no detailed timing breakdown for this run.`
                : "Detailed timing graph is only available right after you finish playing the song in this tab."}
            </p>
          ) : (
            <div className="tier-chart-wrap">
              <svg
                viewBox={`0 0 ${chartW} ${chartH}`}
                className="tier-chart-svg"
                role="img"
                aria-label={`Stacked judgment graph across ${formatClock(durationMs)}: ${summary.buckets.length} time segments`}
              >
                <title>Notes hit or missed across the song</title>
                <line
                  x1={0}
                  y1={padTop + plotH}
                  x2={chartW}
                  y2={padTop + plotH}
                  stroke="#3a342e"
                  strokeWidth={1}
                />
                {summary.buckets.map((bucket) => {
                  const x = bucket.index * slotW + (slotW - barW) / 2;
                  const baseBottom = padTop + plotH;
                  if (bucket.total === 0) {
                    return (
                      <rect
                        key={bucket.index}
                        x={x}
                        y={baseBottom - 2}
                        width={barW}
                        height={2}
                        fill="#3a342e"
                      >
                        <title>
                          {`${formatClock(bucket.startMs)}-${formatClock(bucket.endMs)}: rest (no notes)`}
                        </title>
                      </rect>
                    );
                  }
                  const pH = (bucket.perfect / maxBucketTotal) * plotH;
                  const gH = (bucket.good / maxBucketTotal) * plotH;
                  const mH = (bucket.miss / maxBucketTotal) * plotH;
                  const pY = baseBottom - pH;
                  const gY = pY - gH;
                  const mY = gY - mH;

                  return (
                    <g key={bucket.index}>
                      <title>
                        {`${formatClock(bucket.startMs)}-${formatClock(bucket.endMs)}: ${bucket.perfect} Perfect, ${bucket.good} Good, ${bucket.miss} Miss (${bucket.accuracy.toFixed(1)}%)`}
                      </title>
                      {pH > 0 && (
                        <rect x={x} y={pY} width={barW} height={pH} fill="#5bbd8e" rx={1} />
                      )}
                      {gH > 0 && (
                        <rect x={x} y={gY} width={barW} height={gH} fill="#e6a82e" rx={1} />
                      )}
                      {mH > 0 && (
                        <rect x={x} y={mY} width={barW} height={mH} fill="#e45e4f" rx={1} />
                      )}
                    </g>
                  );
                })}
                <text x={0} y={chartH - 6} fill="#c2b8aa" fontSize="11" fontFamily="Overpass Mono, monospace">
                  0:00
                </text>
                <text
                  x={chartW / 2}
                  y={chartH - 6}
                  textAnchor="middle"
                  fill="#c2b8aa"
                  fontSize="11"
                  fontFamily="Overpass Mono, monospace"
                >
                  {formatClock(durationMs / 2)}
                </text>
                <text
                  x={chartW}
                  y={chartH - 6}
                  textAnchor="end"
                  fill="#c2b8aa"
                  fontSize="11"
                  fontFamily="Overpass Mono, monospace"
                >
                  {formatClock(durationMs)}
                </text>
              </svg>
            </div>
          )}

          {hasChartData && (
            <div className="tier-insights">
              <div className="tier-insight">
                <span className="tier-insight-label tier-ok-text mono">Strongest</span>
                {summary.bestBucket ? (
                  <>
                    <strong className="tabular">
                      {formatClock(summary.bestBucket.startMs)} to {formatClock(summary.bestBucket.endMs)}
                    </strong>
                    <span className="song-meta">
                      {summary.bestBucket.accuracy.toFixed(1)}% ({summary.bestBucket.perfect}P / {summary.bestBucket.good}G / {summary.bestBucket.miss}M)
                    </span>
                  </>
                ) : (
                  <span className="song-meta">No notes played</span>
                )}
              </div>

              <div className="tier-insight">
                <span className="tier-insight-label tier-warn-text mono">Timing drift</span>
                <strong className="tabular">{formatTimingBias(summary.avgDeltaMs)}</strong>
                <span className="song-meta">
                  {summary.weakTimingBucket
                    ? `Most Good hits: ${formatClock(summary.weakTimingBucket.startMs)} to ${formatClock(summary.weakTimingBucket.endMs)} (${summary.weakTimingBucket.good})`
                    : `Early ${summary.earlyCount} / On time ${summary.onTimeCount} / Late ${summary.lateCount}`}
                </span>
              </div>

              <div className="tier-insight">
                <span className="tier-insight-label tier-danger-text mono">Most missed</span>
                {summary.worstMissBucket ? (
                  <>
                    <strong className="tabular">
                      {formatClock(summary.worstMissBucket.startMs)} to {formatClock(summary.worstMissBucket.endMs)}
                    </strong>
                    <span className="song-meta">
                      {summary.worstMissBucket.miss} {summary.worstMissBucket.miss === 1 ? "miss" : "misses"} in this section
                    </span>
                  </>
                ) : (
                  <>
                    <strong>0 misses</strong>
                    <span className="song-meta">Full streak with no dropped notes</span>
                  </>
                )}
              </div>
            </div>
          )}
        </section>

        <div className="results-actions">
          {isSolo && onPlayAgain && (
            <button type="button" className="btn btn-primary" onClick={onPlayAgain}>
              Play Again
            </button>
          )}
          {!isSolo && isHost && onBackToLobby && (
            <button type="button" className="btn btn-primary" onClick={onBackToLobby}>
              Back to Lobby
            </button>
          )}
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            View Full Band Table
          </button>
        </div>
      </div>
    </div>
  );
}
