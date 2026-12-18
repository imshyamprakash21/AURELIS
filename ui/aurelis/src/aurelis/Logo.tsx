// AURELIS identity. The symbol: an open orbit (personal universe), a single body travelling through the opening
// (music in motion) and a vertical axis of light at its core (the listener). Pure geometry, legible at 16px.
type MarkProps = { size?: number; className?: string; title?: string };

export function AurelisMark({ size = 28, className = "", title = "AURELIS" }: MarkProps) {
  return <svg className={`aurelis-mark ${className}`} width={size} height={size} viewBox="0 0 32 32" role="img" aria-label={title} fill="none">
    <path className="mark-orbit" d="M24.2 7.4A12 12 0 1 0 28 16" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" />
    <ellipse className="mark-inner" cx="16" cy="16" rx="7.2" ry="2.6" transform="rotate(-24 16 16)" stroke="currentColor" strokeOpacity=".42" strokeWidth=".9" />
    <path className="mark-axis" d="M16 9.6v12.8" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" />
    <circle className="mark-body" cx="27.1" cy="10.4" r="1.9" fill="currentColor" />
  </svg>;
}

/** Full lockup: symbol + tracked wordmark. The second A-like letterform carries no crossbar; the orbit is the crossbar. */
export function AurelisLogo({ size = 44, className = "" }: { size?: number; className?: string }) {
  return <span className={`aurelis-logo ${className}`} style={{ "--logo-size": `${size}px` } as React.CSSProperties}>
    <AurelisMark size={size} />
    <span className="aurelis-word" aria-hidden="true">AURELIS</span>
  </span>;
}
