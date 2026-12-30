"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  assignLaneKey,
  cloneDefaultKeyBindings,
  formatKeyLabel,
  loadKeyBindings,
  resetKeyBindings,
  saveKeyBindings,
} from "@/lib/keybindings";
import {
  type ControlLayout,
  DRUM_LANE_NAMES,
  type KeyBindings,
} from "@/lib/types";

const MELODIC_LANE_NAMES = ["Lane 1", "Lane 2", "Lane 3", "Lane 4", "Lane 5"] as const;

interface ListeningTarget {
  layout: ControlLayout;
  lane: number;
}

export default function ControlsPage() {
  const [bindings, setBindings] = useState<KeyBindings>(() =>
    cloneDefaultKeyBindings(),
  );
  const [listening, setListening] = useState<ListeningTarget | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  useEffect(() => {
    setBindings(loadKeyBindings());
  }, []);

  useEffect(() => {
    if (!listening) return;

    const onKeyDown = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopPropagation();

      if (event.key === "Escape") {
        setListening(null);
        setStatusMsg("Rebinding cancelled.");
        return;
      }

      if (
        event.key === "Shift" ||
        event.key === "Control" ||
        event.key === "Alt" ||
        event.key === "Meta"
      ) {
        return;
      }

      const previousKey = bindings[listening.layout][listening.lane];
      const nextLayoutKeys = assignLaneKey(
        bindings[listening.layout],
        listening.lane,
        event.key,
        event.code,
      );
      const swappedIndex = bindings[listening.layout].indexOf(
        nextLayoutKeys[listening.lane],
      );
      const next: KeyBindings = {
        ...bindings,
        [listening.layout]: nextLayoutKeys,
      };
      setBindings(next);
      saveKeyBindings(next);

      const laneNames =
        listening.layout === "drums" ? DRUM_LANE_NAMES : MELODIC_LANE_NAMES;
      const assignedLabel = formatKeyLabel(nextLayoutKeys[listening.lane]);
      if (swappedIndex !== -1 && swappedIndex !== listening.lane) {
        setStatusMsg(
          `Bound ${laneNames[listening.lane]} to ${assignedLabel} and swapped ${formatKeyLabel(previousKey)} to ${laneNames[swappedIndex]}.`,
        );
      } else {
        setStatusMsg(`Bound ${laneNames[listening.lane]} to ${assignedLabel}.`);
      }
      setListening(null);
    };

    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [listening, bindings]);

  const handleReset = (layout?: ControlLayout) => {
    setListening(null);
    const next = resetKeyBindings(layout);
    setBindings(next);
    setStatusMsg(
      layout === "drums"
        ? "Reset drum keys to defaults."
        : layout === "melodic"
          ? "Reset melodic keys to defaults."
          : "Reset all keys to defaults.",
    );
  };

  return (
    <div className="shell">
      <header className="topbar">
        <div className="topbar-inner">
          <Link href="/" className="brand">
            <span className="brand-mark" aria-hidden="true" />
            <span>BandRoom</span>
          </Link>
          <nav className="nav" aria-label="Main navigation">
            <Link href="/" className="nav-link">
              Solo Play
            </Link>
            <Link href="/multiplayer" className="nav-link">
              Multiplayer
            </Link>
            <Link href="/upload" className="nav-link">
              Upload
            </Link>
            <Link href="/controls" className="nav-link" aria-current="page">
              Controls
            </Link>
            <Link href="/calibration" className="nav-link">
              Calibration
            </Link>
          </nav>
        </div>
      </header>

      <main className="cal-main">
        <section className="cal-head">
          <h1>Keyboard controls</h1>
          <p>
            Select any lane and press a new key to rebind it. Press Escape to
            cancel. Assigning a key already used in the same layout swaps the two
            lanes so nothing ends up unbound. Changes save automatically in this
            browser.
          </p>
        </section>

        {statusMsg && (
          <div className="save-note" role="status" aria-live="polite">
            {statusMsg}
          </div>
        )}

        <section className="cal-panel" aria-labelledby="melodic-heading">
          <div className="panel-head-row">
            <div>
              <h2 id="melodic-heading">Lead, rhythm, bass, keys</h2>
              <p className="part-note">5-lane highway with hold notes</p>
            </div>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => handleReset("melodic")}
            >
              Reset Melodic
            </button>
          </div>

          <div className="bind-list">
            {MELODIC_LANE_NAMES.map((name, lane) => {
              const isListening =
                listening?.layout === "melodic" && listening.lane === lane;
              return (
                <div key={name} className="bind-row">
                  <span className="bind-name">{name}</span>
                  <button
                    type="button"
                    className={`btn bind-key mono ${
                      isListening ? "btn-primary" : "btn-secondary"
                    }`}
                    aria-pressed={isListening}
                    onClick={() => {
                      setStatusMsg(null);
                      setListening({ layout: "melodic", lane });
                    }}
                  >
                    {isListening
                      ? "Press a key..."
                      : formatKeyLabel(bindings.melodic[lane])}
                  </button>
                </div>
              );
            })}
          </div>
        </section>

        <section className="cal-panel" aria-labelledby="drums-heading">
          <div className="panel-head-row">
            <div>
              <h2 id="drums-heading">Drums</h2>
              <p className="part-note">Full-width kick bar plus 4 pad lanes</p>
            </div>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => handleReset("drums")}
            >
              Reset Drums
            </button>
          </div>

          <div className="bind-list">
            {DRUM_LANE_NAMES.map((name, lane) => {
              const isListening =
                listening?.layout === "drums" && listening.lane === lane;
              return (
                <div key={name} className="bind-row">
                  <span className="bind-name">{name}</span>
                  <button
                    type="button"
                    className={`btn bind-key mono ${
                      isListening ? "btn-primary" : "btn-secondary"
                    }`}
                    aria-pressed={isListening}
                    onClick={() => {
                      setStatusMsg(null);
                      setListening({ layout: "drums", lane });
                    }}
                  >
                    {isListening
                      ? "Press a key..."
                      : formatKeyLabel(bindings.drums[lane])}
                  </button>
                </div>
              );
            })}
          </div>
        </section>

        <div className="cal-actions">
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => handleReset()}
          >
            Reset All Defaults
          </button>
          <Link href="/" className="btn btn-primary">
            Back to Solo Play
          </Link>
        </div>
      </main>
    </div>
  );
}
