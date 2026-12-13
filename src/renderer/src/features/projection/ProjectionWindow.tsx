import { useEffect, useState } from "react";
import ProjectionRenderer from "./ProjectionRenderer";

// The real Main Projection output. All rendering logic lives in
// ProjectionRenderer (shared with the Confidence Monitor's Mirror mode) — this
// component only adds the one thing unique to the real output: an independent
// "mainBlackout" overlay that blacks out the physical screen without touching
// whatever's actually live underneath, so Stage Presentation Mode can hide the
// audience-facing display while the Confidence Monitor keeps mirroring the
// real content (see src/main/lib/displayState.ts).
export default function ProjectionWindow() {
  const [mainBlackout, setMainBlackout] = useState(false);

  useEffect(() => {
    window.worshipsync.display?.getState?.().then((s) => setMainBlackout(s.mainBlackout)).catch(() => {});
    const cleanup = window.worshipsync.display?.onMainBlackoutChanged?.((blackout) => setMainBlackout(blackout));
    return () => cleanup?.();
  }, []);

  return (
    <div style={{ width: "100vw", height: "100vh", position: "relative" }}>
      <ProjectionRenderer primary muted={false} />
      {mainBlackout && (
        <div style={{ position: "absolute", inset: 0, zIndex: 1000, background: "#000" }} />
      )}
    </div>
  );
}
