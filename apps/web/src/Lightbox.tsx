import React, { useEffect, useRef, useState } from "react";

interface LightboxProps {
  src: string;
  title?: string;
  subtitle?: string;
  onClose: () => void;
}

/**
 * Touch-friendly photo lightbox supporting pinch-to-zoom, double-tap zoom, wheel zoom, and pan.
 */
export function Lightbox({ src, title, subtitle, onClose }: LightboxProps) {
  const [scale, setScale] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const dragRef = useRef<{ active: boolean; sx: number; sy: number; ox: number; oy: number }>({
    active: false, sx: 0, sy: 0, ox: 0, oy: 0,
  });
  const pinchRef = useRef<{ dist: number; startScale: number } | null>(null);
  const lastTapRef = useRef(0);

  const clampScale = (s: number) => Math.max(1, Math.min(5, s));
  const reset = () => {
    setScale(1);
    setOffset({ x: 0, y: 0 });
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "+" || e.key === "=") setScale((s) => clampScale(s + 0.5));
      if (e.key === "-") setScale((s) => {
        const next = clampScale(s - 0.5);
        if (next === 1) setOffset({ x: 0, y: 0 });
        return next;
      });
      if (e.key === "0") reset();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const touchDist = (touches: React.TouchList) => {
    const dx = touches[0].clientX - touches[1].clientX;
    const dy = touches[0].clientY - touches[1].clientY;
    return Math.hypot(dx, dy);
  };

  const onTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length === 2) {
      pinchRef.current = { dist: touchDist(e.touches), startScale: scale };
      dragRef.current.active = false;
      return;
    }
    if (e.touches.length === 1) {
      const now = Date.now();
      if (now - lastTapRef.current < 280) {
        if (scale > 1.2) reset();
        else setScale(2.5);
        lastTapRef.current = 0;
        return;
      }
      lastTapRef.current = now;
      if (scale > 1) {
        dragRef.current = {
          active: true,
          sx: e.touches[0].clientX,
          sy: e.touches[0].clientY,
          ox: offset.x,
          oy: offset.y,
        };
      }
    }
  };

  const onTouchMove = (e: React.TouchEvent) => {
    if (e.touches.length === 2 && pinchRef.current) {
      const ratio = touchDist(e.touches) / Math.max(1, pinchRef.current.dist);
      const next = clampScale(pinchRef.current.startScale * ratio);
      setScale(next);
      if (next === 1) setOffset({ x: 0, y: 0 });
      return;
    }
    if (e.touches.length === 1 && dragRef.current.active && scale > 1) {
      setOffset({
        x: dragRef.current.ox + (e.touches[0].clientX - dragRef.current.sx),
        y: dragRef.current.oy + (e.touches[0].clientY - dragRef.current.sy),
      });
    }
  };

  const onTouchEnd = (e: React.TouchEvent) => {
    if (e.touches.length < 2) pinchRef.current = null;
    if (e.touches.length === 0) dragRef.current.active = false;
  };

  const onWheel = (e: React.WheelEvent) => {
    e.preventDefault();
    setScale((s) => {
      const next = clampScale(s + (e.deltaY < 0 ? 0.35 : -0.35));
      if (next === 1) setOffset({ x: 0, y: 0 });
      return next;
    });
  };

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.pointerType !== "mouse" || scale <= 1) return;
    dragRef.current = { active: true, sx: e.clientX, sy: e.clientY, ox: offset.x, oy: offset.y };
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (e.pointerType !== "mouse" || !dragRef.current.active || scale <= 1) return;
    setOffset({
      x: dragRef.current.ox + (e.clientX - dragRef.current.sx),
      y: dragRef.current.oy + (e.clientY - dragRef.current.sy),
    });
  };
  const onPointerUp = () => {
    dragRef.current.active = false;
  };

  return (
    <div className="lightbox-backdrop" role="dialog" aria-modal="true" onClick={onClose}>
      <div className="lightbox-bar" onClick={(e) => e.stopPropagation()}>
        <div style={{ minWidth: 0 }}>
          {title && <div className="lightbox-title">{title}</div>}
          {subtitle && <div className="lightbox-sub">{subtitle}</div>}
        </div>
        <div className="row" style={{ gap: 6, flexShrink: 0 }}>
          <button type="button" className="btn btn-sm b-glass" onClick={() => setScale((s) => { const n = clampScale(s - 0.5); if (n === 1) setOffset({ x: 0, y: 0 }); return n; })}>−</button>
          <span className="badge b-glass mono">{Math.round(scale * 100)}%</span>
          <button type="button" className="btn btn-sm b-glass" onClick={() => setScale((s) => clampScale(s + 0.5))}>+</button>
          {scale > 1 && <button type="button" className="btn btn-sm b-glass" onClick={reset}>Reset</button>}
          <button type="button" className="btn btn-sm b-glass" onClick={onClose} aria-label="Close">✕</button>
        </div>
      </div>

      <div
        className="lightbox-stage"
        onClick={(e) => e.stopPropagation()}
        onWheel={onWheel}
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={onTouchEnd}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerLeave={onPointerUp}
      >
        <img
          src={src}
          alt={title || "Sighting photo"}
          draggable={false}
          style={{
            transform: `translate3d(${offset.x}px, ${offset.y}px, 0) scale(${scale})`,
            cursor: scale > 1 ? "grab" : "zoom-in",
          }}
          onDoubleClick={() => (scale > 1.2 ? reset() : setScale(2.5))}
        />
      </div>
      <div className="lightbox-hint">Pinch, scroll, or double-tap to inspect markings · Esc to close</div>
    </div>
  );
}
