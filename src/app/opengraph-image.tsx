import { ImageResponse } from "next/og";

export const alt = "Gigbareng: play songs together in synchronized multi-stem rooms";
export const size = {
  width: 1200,
  height: 630,
};
export const contentType = "image/png";

const LANE_COLORS = ["#E85D2A", "#E6A82E", "#4EA87E", "#4C92D4", "#C968A2"];
const LANE_NOTES: Array<{ lane: number; top: number; height: number }> = [
  { lane: 0, top: 82, height: 28 },
  { lane: 2, top: 138, height: 84 },
  { lane: 4, top: 182, height: 28 },
  { lane: 1, top: 266, height: 28 },
  { lane: 3, top: 300, height: 96 },
  { lane: 0, top: 368, height: 28 },
  { lane: 2, top: 432, height: 28 },
  { lane: 4, top: 468, height: 58 },
];

export default function OpenGraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          backgroundColor: "#141210",
          color: "#f4efe6",
          fontFamily: "system-ui, -apple-system, sans-serif",
          position: "relative",
        }}
      >
        {/* Left copy block */}
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            justifyContent: "space-between",
            width: "700px",
            height: "100%",
            padding: "72px 64px",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "16px" }}>
            <div
              style={{
                width: "26px",
                height: "26px",
                borderRadius: "5px",
                backgroundColor: "#e85d2a",
              }}
            />
            <div
              style={{
                display: "flex",
                fontSize: "34px",
                fontWeight: 800,
                letterSpacing: "-0.02em",
                color: "#f4efe6",
              }}
            >
              Gigbareng
            </div>
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: "22px" }}>
            <div
              style={{
                display: "flex",
                fontSize: "68px",
                fontWeight: 800,
                lineHeight: 1.05,
                letterSpacing: "-0.03em",
                color: "#f4efe6",
              }}
            >
              Play songs together in sync.
            </div>
            <div
              style={{
                display: "flex",
                fontSize: "26px",
                lineHeight: 1.4,
                color: "#c2b8aa",
              }}
            >
              Browser band rhythm game with multi-stem tracks for up to 5 players.
            </div>
          </div>

          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: "18px",
              fontSize: "20px",
              fontWeight: 600,
              color: "#c2b8aa",
            }}
          >
            <div style={{ display: "flex", color: "#E85D2A" }}>Drums</div>
            <div style={{ display: "flex" }}>Bass</div>
            <div style={{ display: "flex" }}>Rhythm</div>
            <div style={{ display: "flex" }}>Keys</div>
            <div style={{ display: "flex" }}>Lead</div>
          </div>
        </div>

        {/* Right stylized 5-lane note highway */}
        <div
          style={{
            display: "flex",
            width: "500px",
            height: "100%",
            padding: "0 48px",
            alignItems: "stretch",
            justifyContent: "center",
          }}
        >
          <div
            style={{
              display: "flex",
              width: "100%",
              height: "100%",
              backgroundColor: "#1e1b18",
              borderLeft: "2px solid #3a342e",
              borderRight: "2px solid #3a342e",
              position: "relative",
            }}
          >
            {LANE_COLORS.map((color, idx) => (
              <div
                key={color}
                style={{
                  display: "flex",
                  width: "80px",
                  height: "100%",
                  borderRight: idx < 4 ? "1px solid #3a342e" : "none",
                }}
              />
            ))}

            {LANE_NOTES.map((note, idx) => (
              <div
                key={idx}
                style={{
                  position: "absolute",
                  left: `${note.lane * 80 + 10}px`,
                  top: `${note.top}px`,
                  width: "60px",
                  height: `${note.height}px`,
                  borderRadius: "6px",
                  backgroundColor: LANE_COLORS[note.lane],
                }}
              />
            ))}

            {/* Hit line */}
            <div
              style={{
                position: "absolute",
                left: "0px",
                bottom: "74px",
                width: "400px",
                height: "4px",
                backgroundColor: "#f4efe6",
              }}
            />
          </div>
        </div>
      </div>
    ),
    {
      ...size,
    },
  );
}
