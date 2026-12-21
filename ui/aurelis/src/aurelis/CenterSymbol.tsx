import { useLayoutEffect, useRef } from "react";
import { AurelisMark } from "./Logo";
import { environment } from "./audio";
import { CORE_MARK, universeCenter } from "../Universe";

/**
 * The one AURELIS center symbol. It exists once, for the whole app lifetime of the opening + Universe.
 * During the opening it rides on the logo's mark slot (position, scale, opacity, blur);
 * at the hand-off it eases to the Universe center, where it stays. Nothing else draws a center mark.
 */
export const centerLink = { slot: null as Element | null, fade: null as HTMLElement | null, handoff: false };
const OPENING_MARK = 46;

export default function CenterSymbol({ visible, interactive, playing, onOpen }: { visible: boolean; interactive: boolean; playing: boolean; onOpen: () => void }) {
  const el = useRef<HTMLButtonElement>(null), live = useRef({ playing, visible });
  live.current = { playing, visible };
  useLayoutEffect(() => {
    if (!visible) { el.current!.style.opacity = "0"; return; }
    let raf = 0, last = performance.now(), p = centerLink.slot ? 0 : 1, t = 0, vis = 0;
    let lastSlot: Element | null = null;
    const from = { x: 0, y: 0, s: OPENING_MARK / CORE_MARK, o: 1, blur: 0 };
    const frame = (now: number) => {
      const dt = Math.min(.05, (now - last) / 1000); last = now; t += dt * (environment.reduced ? 0 : 1);
      const node = el.current, c = import.meta.env.MODE === "native" ? {x:innerWidth/2, y:innerHeight/2} : universeCenter(); vis += ((live.current.visible ? 1 : 0) - vis) * (1 - Math.exp(-dt * 4)); // screen changes fade, never cut // single source of truth for the center
      if (node) {
        const slot = centerLink.slot;
        if (slot && centerLink.slot !== lastSlot) { p = 0; from.o = 0; }
        lastSlot = slot;
        if (slot && !centerLink.handoff) { // opening: follow the mark slot exactly, including its reveal
          const r = slot.getBoundingClientRect(), cs = centerLink.fade ? getComputedStyle(centerLink.fade) : null;
          from.x = r.left + r.width / 2; from.y = r.top + r.height / 2; from.s = r.width / CORE_MARK;
          from.o = cs ? Number(cs.opacity) : 1; from.blur = cs ? Number(cs.filter.match(/blur\(([\d.]+)px\)/)?.[1] ?? 0) : 0; p = 0;
        } else if (p < 1) p = Math.min(1, p + dt / (environment.reduced ? .001 : 2.2));
        const e = p < .5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2; // easeInOutCubic
        const breath = Math.sin(t * .35) * .012 ;
        const x = from.x + (c.x - from.x) * e, y = from.y + (c.y - from.y) * e, s = (from.s + (1 - from.s) * e) * (1 + breath * e);
        const o = (from.o + (1 - from.o) * e) * vis, blur = from.blur * (1 - e);
        node.style.transform = `translate3d(${x}px, ${y}px, 0) translate(-50%, -50%) scale(${s.toFixed(4)})`;
        node.style.opacity = o.toFixed(3); node.style.filter = blur > .05 ? `blur(${blur.toFixed(2)}px)` : "";
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame); return () => cancelAnimationFrame(raf);
  }, [visible]);
  return <button ref={el} className={`center-symbol ${interactive ? "is-interactive" : ""}`} tabIndex={interactive ? 0 : -1} aria-hidden={!interactive} aria-label="AURELIS — open Now Playing" onClick={() => { if (interactive) onOpen(); }}>
    <AurelisMark size={CORE_MARK} />
  </button>;
}
