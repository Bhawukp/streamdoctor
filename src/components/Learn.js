"use client";

import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { linkTerms, termById } from "@/lib/glossary.js";

// ---------- Beginner mode (persisted, hydration-safe) ----------
const KEY = "streamdoctor:beginner";
const EVENT = "streamdoctor:beginner-change";
const subscribe = (cb) => {
  window.addEventListener(EVENT, cb);
  window.addEventListener("storage", cb);
  return () => {
    window.removeEventListener(EVENT, cb);
    window.removeEventListener("storage", cb);
  };
};
const read = () => {
  try {
    return window.localStorage.getItem(KEY) !== "off";
  } catch {
    return true;
  }
};

export function useBeginnerMode() {
  const on = useSyncExternalStore(subscribe, read, () => true);
  const set = (value) => {
    try {
      window.localStorage.setItem(KEY, value ? "on" : "off");
    } catch {
      // Storage unavailable: the toggle just won't persist.
    }
    window.dispatchEvent(new Event(EVENT));
  };
  return [on, set];
}

export function BeginnerToggle() {
  const [on, set] = useBeginnerMode();
  return (
    <label className="beginner-toggle" title="Show plain-English primers and explanations for new players">
      <input type="checkbox" role="switch" checked={on} onChange={(e) => set(e.target.checked)} />
      <span className="switch" aria-hidden="true" />
      Beginner mode
    </label>
  );
}

// ---------- Term tooltip ----------
const POP_W = 300;

/** A glossary term with a dotted underline; hover, focus or tap shows a plain-English card. */
export function Term({ id, children }) {
  const entry = termById(id);
  const ref = useRef(null);
  const popId = useId();
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState(null);
  const closeTimer = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const close = () => setOpen(false);
    const onKey = (e) => e.key === "Escape" && close();
    window.addEventListener("scroll", close, { passive: true, capture: true });
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("scroll", close, { capture: true });
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  if (!entry) return children;
  const place = () => {
    const r = ref.current.getBoundingClientRect();
    const left = Math.min(Math.max(8, r.left + r.width / 2 - POP_W / 2), window.innerWidth - POP_W - 8);
    const below = r.bottom + 230 < window.innerHeight;
    setPos({ left, top: below ? r.bottom + 8 : undefined, bottom: below ? undefined : window.innerHeight - r.top + 8 });
  };
  const show = () => {
    clearTimeout(closeTimer.current);
    if (!open) place();
    setOpen(true);
  };
  const hide = () => {
    closeTimer.current = setTimeout(() => setOpen(false), 120);
  };

  return (
    <span className="term-wrap" onMouseEnter={show} onMouseLeave={hide}>
      <span
        ref={ref}
        className="term"
        tabIndex={0}
        role="button"
        aria-expanded={open}
        aria-describedby={open ? popId : undefined}
        onFocus={show}
        onBlur={hide}
        onClick={(e) => {
          e.stopPropagation();
          if (!open) place();
          setOpen(!open);
        }}
      >
        {children ?? entry.term}
      </span>
      {open &&
        pos &&
        createPortal(
        <span id={popId} role="tooltip" className="term-pop" style={{ left: pos.left, top: pos.top, bottom: pos.bottom, width: POP_W }} onMouseEnter={show} onMouseLeave={hide}>
          <span className="term-pop-title">{entry.term}</span>
          <span className="term-pop-short">{entry.short}</span>
          <span className="term-pop-analogy">
            <b>Think of it as</b> {entry.analogy.replace(/^Like /, "like ")}
          </span>
          <Link href={`/learn#${entry.id}`} className="term-pop-more" onClick={() => setOpen(false)}>
            Learn more →
          </Link>
        </span>,
          document.body,
        )}
    </span>
  );
}

/** Renders text with every known streaming term turned into a tooltip (each term once). */
export function Explain({ children }) {
  if (typeof children !== "string") return children;
  return linkTerms(children).map((part, i) =>
    typeof part === "string" ? (
      part
    ) : (
      <Term key={i} id={part.id}>
        {part.text}
      </Term>
    ),
  );
}
