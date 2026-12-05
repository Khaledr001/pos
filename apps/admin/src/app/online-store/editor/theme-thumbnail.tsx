import React from "react";
import type { ThemeId, ThemePreset } from "@devsfleet/shared-types";

const RADIUS = { sharp: 2, soft: 6, round: 12 } as const;

/**
 * A drawn miniature of each theme's layout in its first style: enough to tell
 * them apart at a glance. The real thing is one click away in the editor, on
 * the shop's own products.
 */
export function ThemeThumbnail({ theme, preset, name }: { theme: ThemeId; preset: ThemePreset; name: string }) {
  const c = preset.colors;
  const r = RADIUS[preset.radius];
  const serif = preset.font === "serif";
  const box = (w: string, h: number, bg: string, extra: React.CSSProperties = {}) => (
    <span style={{ display: "block", width: w, height: h, background: bg, borderRadius: r, ...extra }} />
  );
  const cards = (n: number, ratio: number, framed: boolean) => (
    <div style={{ display: "grid", gridTemplateColumns: `repeat(${n}, 1fr)`, gap: theme === "bazaar" ? 5 : 10 }}>
      {Array.from({ length: n }, (_, i) => (
        <div key={i} style={{ background: framed ? c.surface : "transparent", border: framed ? `1px solid ${c.ink}22` : "none", borderRadius: r, padding: framed ? 3 : 0 }}>
          <span style={{ display: "block", aspectRatio: String(ratio), background: theme === "studio" ? `${c.ink}14` : `${c.ink}1a`, borderRadius: r }} />
          <span style={{ display: "block", height: 4, width: "70%", marginTop: 4, background: `${c.ink}55`, borderRadius: 2 }} />
          <span style={{ display: "block", height: 4, width: "35%", marginTop: 3, background: theme === "bazaar" ? c.accent : `${c.ink}99`, borderRadius: 2 }} />
        </div>
      ))}
    </div>
  );

  return (
    <div aria-hidden="true" style={{ background: c.background, color: c.ink, height: 210, overflow: "hidden", fontFamily: serif ? "Georgia, serif" : "Inter, system-ui, sans-serif" }}>
      {theme === "foundry" && (
        <>
          <div style={{ background: c.ink, height: 8 }} />
          <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "8px 12px", background: c.surface }}>
            <b style={{ fontSize: 12 }}>{name}</b>
            {box("50%", 14, c.background, { border: `1px solid ${c.ink}22` })}
            {box("34px", 14, c.ink, { marginLeft: "auto" })}
          </div>
          <div style={{ background: c.ink, color: "#fff", padding: "14px 12px" }}>
            <b style={{ fontSize: 14 }}>Everything for the trade</b>
            {box("55%", 12, "#fff", { marginTop: 8 })}
          </div>
          <div style={{ padding: 10 }}>{cards(4, 1, true)}</div>
        </>
      )}
      {theme === "atelier" && (
        <div style={{ position: "relative", height: "100%" }}>
          <div style={{ position: "absolute", inset: "0 0 auto 0", height: 128, background: `linear-gradient(160deg, ${c.highlight}, ${c.ink})` }} />
          <div style={{ position: "relative", display: "grid", gridTemplateColumns: "1fr auto 1fr", alignItems: "center", padding: "10px 14px", color: "#fff", fontSize: 8, letterSpacing: "0.18em" }}>
            <span>SHOP · BRANDS</span>
            <span style={{ fontSize: 13, letterSpacing: "0.03em" }}>{name}</span>
            <span style={{ textAlign: "right" }}>⌕ ◯</span>
          </div>
          <div style={{ position: "relative", padding: "38px 14px 0", color: "#fff", fontSize: 20, lineHeight: 1 }}>Light, made quietly.</div>
          <div style={{ position: "absolute", left: 14, right: 14, bottom: 8 }}>{cards(3, 0.8, false)}</div>
        </div>
      )}
      {theme === "bazaar" && (
        <>
          <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "9px 12px", background: c.accent, color: "#fff" }}>
            <b style={{ fontSize: 12 }}>{name}</b>
            {box("60%", 16, "#fff")}
            {box("30px", 16, c.ink, { marginLeft: "auto" })}
          </div>
          <div style={{ display: "flex", gap: 10, padding: "5px 12px", fontSize: 8, borderBottom: `1px solid ${c.ink}22`, background: c.surface }}>
            <span>☰ All departments</span><span>Electrical</span><span>Plumbing</span><span>Paint</span>
          </div>
          <div style={{ padding: 8 }}>{cards(5, 1, true)}</div>
          <div style={{ padding: "0 8px" }}>{cards(5, 1, true)}</div>
        </>
      )}
      {theme === "studio" && (
        <>
          <div style={{ display: "grid", gridTemplateColumns: "1fr auto 1fr", alignItems: "center", padding: "10px 14px", borderBottom: `1px solid ${c.ink}1a`, fontSize: 9 }}>
            <b style={{ fontSize: 12, letterSpacing: "-0.02em" }}>{name}</b>
            <span style={{ display: "flex", gap: 10 }}><span>Shop</span><span>About</span><span>Contact</span></span>
            <span style={{ textAlign: "right" }}>⌕ ◯ ⊡</span>
          </div>
          <div style={{ padding: "16px 14px 10px", fontSize: 20, fontWeight: 700, letterSpacing: "-0.03em" }}>New in.</div>
          <div style={{ padding: "0 14px" }}>{cards(3, 1, false)}</div>
        </>
      )}
      {theme === "rail" && (
        <>
          <div style={{ display: "grid", gridTemplateColumns: "1fr auto 1fr", alignItems: "center", padding: "9px 14px", borderBottom: `1px solid ${c.ink}1a`, fontSize: 7, letterSpacing: "0.16em" }}>
            <span>NEW · MEN · WOMEN</span>
            <b style={{ fontSize: 10, letterSpacing: "0.22em", textTransform: "uppercase" }}>{name}</b>
            <span style={{ textAlign: "right" }}>⌕ ◯ ⊡</span>
          </div>
          {/* The rail: a thin bar and a row of hanging garments in the style's colours. */}
          <div style={{ position: "relative", height: 104, margin: "10px 14px 0" }}>
            <span style={{ position: "absolute", top: 6, left: 0, right: 0, height: 3, borderRadius: 2, background: `${c.ink}55` }} />
            <div style={{ position: "absolute", top: 10, left: 6, right: 6, display: "flex", justifyContent: "space-between" }}>
              {[c.surface, c.ink, c.highlight, `${c.ink}66`, c.accent, `${c.highlight}aa`].map((fill, i) => (
                <span key={i} style={{ display: "flex", flexDirection: "column", alignItems: "center" }}>
                  <span style={{ width: 1, height: 6, background: `${c.ink}88` }} />
                  <span style={{ width: 28, height: i % 3 === 1 ? 74 : 60, background: fill, border: `1px solid ${c.ink}22`, borderRadius: "10px 10px 3px 3px", transform: `rotate(${(i % 2 ? 1 : -1) * 4}deg)` }} />
                </span>
              ))}
            </div>
          </div>
          {/* The shoe wall: a plank with a row of pairs. */}
          <div style={{ display: "flex", justifyContent: "space-around", padding: "14px 22px 0" }}>
            {[0, 1, 2, 3].map((i) => (
              <span key={i} style={{ width: 34, height: 14, background: `${c.ink}${i % 2 ? "cc" : "55"}`, borderRadius: "10px 14px 3px 3px" }} />
            ))}
          </div>
          <span style={{ display: "block", height: 5, margin: "0 14px", background: `${c.ink}26`, boxShadow: `0 4px 6px -3px ${c.ink}55` }} />
        </>
      )}
    </div>
  );
}
