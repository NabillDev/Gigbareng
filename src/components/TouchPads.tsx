"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { formatKeyLabel } from "@/lib/keybindings";
import type { ControlLayout } from "@/lib/types";

interface TouchPadsProps {
  layout: ControlLayout;
  bindings: string[];
  disabled?: boolean;
  onPressLane: (lane: number) => void;
  onReleaseLane: (lane: number) => void;
}

const MELODIC_CLASSES = ["lane-0", "lane-1", "lane-2", "lane-3", "lane-4"];
const DRUM_PAD_DEFS = [
  { lane: 1, name: "Snare", cls: "drum-1" },
  { lane: 2, name: "Hi-hat", cls: "drum-2" },
  { lane: 3, name: "Tom", cls: "drum-3" },
  { lane: 4, name: "Cymbal", cls: "drum-4" },
];

export function TouchPads({
  layout,
  bindings,
  disabled = false,
  onPressLane,
  onReleaseLane,
}: TouchPadsProps) {
  const activePointersRef = useRef<Map<number, number>>(new Map());
  const [pressedLanes, setPressedLanes] = useState<Set<number>>(new Set());

  const syncPressedState = useCallback(() => {
    setPressedLanes(new Set(activePointersRef.current.values()));
  }, []);

  const releaseAll = useCallback(() => {
    if (activePointersRef.current.size === 0) return;
    const heldLanes = new Set(activePointersRef.current.values());
    activePointersRef.current.clear();
    syncPressedState();
    for (const lane of heldLanes) {
      onReleaseLane(lane);
    }
  }, [onReleaseLane, syncPressedState]);

  useEffect(() => {
    if (disabled) {
      releaseAll();
    }
  }, [disabled, releaseAll]);

  useEffect(() => {
    return () => {
      releaseAll();
    };
  }, [releaseAll]);

  const handlePointerDown = (
    lane: number,
    e: React.PointerEvent<HTMLButtonElement>,
  ) => {
    if (disabled) return;
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic/unsupported pointer capture errors.
    }
    const prevLane = activePointersRef.current.get(e.pointerId);
    if (prevLane === lane) return;
    const wasLaneHeld = [...activePointersRef.current.values()].includes(lane);
    activePointersRef.current.set(e.pointerId, lane);
    syncPressedState();
    if (!wasLaneHeld) {
      onPressLane(lane);
    }
  };

  const handlePointerEnd = (e: React.PointerEvent<HTMLButtonElement>) => {
    const lane = activePointersRef.current.get(e.pointerId);
    if (lane === undefined) return;
    activePointersRef.current.delete(e.pointerId);
    const stillHeld = [...activePointersRef.current.values()].includes(lane);
    syncPressedState();
    if (!stillHeld) {
      onReleaseLane(lane);
    }
  };

  if (layout === "drums") {
    return (
      <div className="touch-pads-wrap" aria-label="Touch drum pads">
        <div className="touch-pad-grid touch-pad-grid-drums">
          {DRUM_PAD_DEFS.map((pad) => {
            const active = pressedLanes.has(pad.lane);
            const keyText = formatKeyLabel(bindings[pad.lane] ?? "");
            return (
              <button
                key={pad.lane}
                type="button"
                disabled={disabled}
                aria-pressed={active}
                className={`touch-pad ${pad.cls} ${active ? "touch-pad-active" : ""}`}
                onPointerDown={(e) => handlePointerDown(pad.lane, e)}
                onPointerUp={handlePointerEnd}
                onPointerCancel={handlePointerEnd}
                onContextMenu={(e) => e.preventDefault()}
              >
                <span className="touch-pad-key mono">{keyText}</span>
                <span className="touch-pad-sub">{pad.name}</span>
              </button>
            );
          })}
        </div>
        <button
          type="button"
          disabled={disabled}
          aria-pressed={pressedLanes.has(0)}
          className={`touch-pad touch-pad-kick lane-0 ${
            pressedLanes.has(0) ? "touch-pad-active" : ""
          }`}
          onPointerDown={(e) => handlePointerDown(0, e)}
          onPointerUp={handlePointerEnd}
          onPointerCancel={handlePointerEnd}
          onContextMenu={(e) => e.preventDefault()}
        >
          <span className="touch-pad-key mono">
            Kick ({formatKeyLabel(bindings[0] ?? "space")})
          </span>
        </button>
      </div>
    );
  }

  return (
    <div className="touch-pads-wrap" aria-label="Touch note pads">
      <div className="touch-pad-grid touch-pad-grid-melodic">
        {MELODIC_CLASSES.map((cls, lane) => {
          const active = pressedLanes.has(lane);
          const keyText = formatKeyLabel(bindings[lane] ?? "");
          return (
            <button
              key={lane}
              type="button"
              disabled={disabled}
              aria-pressed={active}
              className={`touch-pad ${cls} ${active ? "touch-pad-active" : ""}`}
              onPointerDown={(e) => handlePointerDown(lane, e)}
              onPointerUp={handlePointerEnd}
              onPointerCancel={handlePointerEnd}
              onContextMenu={(e) => e.preventDefault()}
            >
              <span className="touch-pad-key mono">{keyText}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
