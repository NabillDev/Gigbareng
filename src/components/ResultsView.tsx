"use client";

import { PART_LABELS, type PartResult } from "@/lib/types";

type ResultDisplayRow = PartResult & {
  nickname?: string;
};

interface ResultsViewProps {
  songTitle: string;
  results: ResultDisplayRow[];
  onPlayAgain: () => void;
  onChangePart: () => void;
  primaryLabel?: string;
  secondaryLabel?: string;
  footnote?: string;
  hidePrimary?: boolean;
}

export function ResultsView({
  songTitle,
  results,
  onPlayAgain,
  onChangePart,
  primaryLabel = "Play Again",
  secondaryLabel = "Back to Song Setup",
  footnote = "BOT rows reflect a 100% Perfect simulated run on each unclaimed chart.",
  hidePrimary = false,
}: ResultsViewProps) {
  const bandTotal = results.reduce((sum, r) => sum + r.score, 0);
  const myResult = results.find((r) => r.role === "you");

  return (
    <section className="results-card" aria-labelledby="results-heading">
      <div className="results-head">
        <div>
          <h2 id="results-heading">{songTitle} finished</h2>
          <p className="song-meta">
            {myResult
              ? `Your part: ${PART_LABELS[myResult.part]} (${myResult.accuracy.toFixed(1)}% accuracy)`
              : "Full band results"}
          </p>
        </div>
        <div className="results-total">
          <span className="hud-label">Band total (with bots)</span>
          <span className="results-total-val tabular">
            {bandTotal.toLocaleString()}
          </span>
        </div>
      </div>

      <div className="results-table-wrap">
        <table className="results-table">
          <thead>
            <tr>
              <th scope="col">Part</th>
              <th scope="col">Player</th>
              <th scope="col" className="num">Score</th>
              <th scope="col" className="num">Accuracy</th>
              <th scope="col" className="num">Max combo</th>
              <th scope="col" className="num">P / G / M</th>
            </tr>
          </thead>
          <tbody>
            {results.map((r) => (
              <tr
                key={r.part}
                className={r.role === "you" ? "results-row-you" : undefined}
              >
                <td className="part-cell">{PART_LABELS[r.part]}</td>
                <td>
                  <span
                    className={`role-tag mono ${
                      r.role === "you" ? "role-tag-you" : "role-tag-bot"
                    }`}
                  >
                    {r.nickname ?? (r.role === "you" ? "YOU" : "BOT")}
                  </span>
                </td>
                <td className="num tabular">{r.score.toLocaleString()}</td>
                <td className="num tabular">{r.accuracy.toFixed(1)}%</td>
                <td className="num tabular">{r.maxCombo}</td>
                <td className="num mono tabular">
                  {r.perfect} / {r.good} / {r.miss}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <p className="part-note">{footnote}</p>

      <div className="results-actions">
        {!hidePrimary && (
          <button type="button" className="btn btn-primary" onClick={onPlayAgain}>
            {primaryLabel}
          </button>
        )}
        <button type="button" className="btn btn-secondary" onClick={onChangePart}>
          {secondaryLabel}
        </button>
      </div>
    </section>
  );
}
