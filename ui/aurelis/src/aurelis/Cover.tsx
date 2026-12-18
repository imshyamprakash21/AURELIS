import type { Track } from "./library";

export function Cover({ track, large = false }: { track: Track; large?: boolean }) {
  if (track.native) return <div className={`cover cover-native ${large ? "cover-large" : ""}`} role="img" aria-label={track.native.image ? `${track.album} artwork` : "No artwork"}>
    {track.native.image ? <img alt="" src={track.native.image} /> : <span aria-hidden="true">♫</span>}
  </div>;
  return <div className={`cover cover-${track.art} ${large ? "cover-large" : ""}`} style={{ "--cover": track.color, "--deep": track.colorDeep } as React.CSSProperties} role="img" aria-label={`${track.album} artwork`}><span className="cover-grain" /><i /><b /></div>;
}
export function PlayGlyph({ playing }: { playing: boolean }) { return playing ? <span className="pause-glyph" aria-hidden="true" /> : <span className="play-glyph" aria-hidden="true" />; }
