"use client";

import { useEffect, useRef } from "react";

/** A small seeded random, so the core is the same core every time it is drawn. */
function seeded(seed: number) {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The rings of levels 10, 30 and 60: tilted orbits around the core, dotted until earned. */
const ORBITS = [
  { tilt: -0.95, lean: 0.3, radius: 1.2 },
  { tilt: 0.55, lean: 0.24, radius: 1.3 },
  { tilt: 1.32, lean: 0.19, radius: 1.4 },
];

const BURST = 1100;
const RING_FILL = 1700;

/**
 * The core, alive (17 Dec, "I want this animation to move constantly"): the stage pictures' particle sphere drawn in
 * 3D, turning slowly and breathing, its dust twinkling, with the rings of 10, 30 and 60 around it (dotted until
 * earned, their dots running). It answers the game (idea, 17 Dec): `pulse` going up (a task done) sends its dust out
 * and back with a wave of light; `energy` (−1 a bad day, 1 a strong one) makes it dimmer or brighter and quicker; a
 * new ring fills itself in. `breath` sets the breathing in seconds (focus mode breathes slow and deep). A day in the
 * red dims it. It rests off screen; with Reduce Motion on it still turns, slower, without breathing or bursts.
 */
export function CoreOrb({ stage, rings, dim = false, size, pulse = 0, energy = 0, breath = 5.5, className = "" }: { stage: number; rings: number; dim?: boolean; size: number; pulse?: number; energy?: number; breath?: number; className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const live = useRef({ rings, energy, breath, burstAt: -1e9, ringAt: -1e9, ringFrom: rings, pulse });

  useEffect(() => {
    const state = live.current;
    if (pulse > state.pulse) state.burstAt = performance.now();
    state.pulse = pulse;
  }, [pulse]);
  useEffect(() => {
    const state = live.current;
    if (rings > state.rings) Object.assign(state, { ringFrom: state.rings, ringAt: performance.now() });
    state.rings = rings;
  }, [rings]);
  useEffect(() => {
    Object.assign(live.current, { energy, breath });
  }, [energy, breath]);

  useEffect(() => {
    const canvas = ref.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return;
    const ratio = Math.min(3, window.devicePixelRatio || 1);
    canvas.width = Math.round(size * ratio);
    canvas.height = Math.round(size * ratio);
    const random = seeded(17);
    // Denser with each stage; fewer for a small core, so it stays dust rather than a blot.
    const base = stage >= 100 ? 2600 : stage >= 60 ? 2200 : stage >= 30 ? 1900 : stage >= 10 ? 1600 : 1300;
    const count = Math.max(260, Math.round(base * Math.min(1, (size / 220) ** 1.3)));
    // Points over a sphere on the golden-angle spiral; some gathered in bands, like the pictures' streaks.
    const points = Array.from({ length: count }, (_, index) => {
      const y = 1 - ((index + 0.5) / count) * 2;
      const band = Math.sin(y * 9 + random() * 0.7) > 0.8;
      const ring = Math.sqrt(1 - y * y);
      const angle = index * 2.399963 + random() * 0.5;
      const lift = 1 + (random() - 0.5) * 0.07;
      return {
        x: Math.cos(angle) * ring * lift,
        y: y * lift,
        z: Math.sin(angle) * ring * lift,
        size: band ? 1.1 + random() * 1.3 : 0.5 + random() ** 3 * 1.5,
        alpha: band ? 0.65 + random() * 0.35 : 0.22 + random() * 0.6,
        phase: random() * Math.PI * 2,
        reach: 0.4 + random() * 0.9,
      };
    });
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const begin = performance.now();
    let frame = 0;
    let shown = true;
    let turn = 0;
    let last = begin;
    const paint = (now: number) => {
      const state = live.current;
      const t = (now - begin) / 1000;
      const energy = Math.max(-1, Math.min(1, state.energy));
      turn += ((now - last) / 1000) * (calm ? 0.06 : 0.17 * (1 + 0.45 * energy));
      last = now;
      const b = calm ? 1 : (now - state.burstAt) / BURST;
      const burst = b >= 0 && b < 1 ? Math.sin(Math.PI * b) * (1 - b) : 0;
      const deep = state.breath > 6 ? 0.055 : 0.024;
      const c = context;
      c.setTransform(ratio, 0, 0, ratio, 0, 0);
      c.clearRect(0, 0, size, size);
      const mid = size / 2;
      const radius = size * 0.33 * (calm ? 1 : 1 + deep * Math.sin((t * Math.PI * 2) / state.breath));
      const light = (dim ? 0.5 : 1) * (1 + 0.22 * energy) * (1 + 0.7 * burst);
      const glow = c.createRadialGradient(mid, mid, radius * 0.1, mid, mid, radius * 1.6);
      glow.addColorStop(0, `rgba(122, 150, 255, ${Math.min(0.5, 0.2 * light)})`);
      glow.addColorStop(0.6, `rgba(122, 150, 255, ${Math.min(0.2, 0.08 * light)})`);
      glow.addColorStop(1, "rgba(122, 150, 255, 0)");
      c.fillStyle = glow;
      c.fillRect(0, 0, size, size);
      const cosY = Math.cos(turn);
      const sinY = Math.sin(turn);
      const cosX = Math.cos(-0.32);
      const sinX = Math.sin(-0.32);
      for (const point of points) {
        const x = point.x * cosY + point.z * sinY;
        const z1 = -point.x * sinY + point.z * cosY;
        const y = point.y * cosX - z1 * sinX;
        const z = point.y * sinX + z1 * cosX;
        const near = (z + 1) / 2;
        const twinkle = calm ? 1 : 0.7 + 0.3 * Math.sin(t * 1.6 + point.phase);
        const alpha = Math.min(1, point.alpha * (0.16 + 0.84 * near) * twinkle * light);
        const out = 1 + burst * 0.55 * point.reach;
        const depth = (1 + z * 0.1) * out;
        const dot = point.size * (0.55 + 0.6 * near) * Math.max(0.7, size / 220);
        c.fillStyle = dim ? `rgba(118, 126, 168, ${alpha.toFixed(3)})` : `rgba(${Math.round(80 - 36 * near)}, ${Math.round(112 - 38 * near)}, ${Math.round(240 - 20 * near)}, ${alpha.toFixed(3)})`;
        c.fillRect(mid + x * radius * depth - dot / 2, mid + y * radius * depth - dot / 2, dot, dot);
      }
      // The wave of light a finished task sends out.
      if (burst > 0) {
        c.beginPath();
        c.arc(mid, mid, radius * (1.05 + b * 0.85), 0, Math.PI * 2);
        c.strokeStyle = `rgba(90, 125, 245, ${(0.55 * (1 - b)).toFixed(3)})`;
        c.lineWidth = 2.2 * (1 - b) + 0.4;
        c.stroke();
      }
      ORBITS.forEach((orbit, index) => {
        const earned = index < state.rings;
        const filling = earned && index >= state.ringFrom ? Math.min(1, (now - state.ringAt) / RING_FILL) : 1;
        c.save();
        c.translate(mid, mid);
        c.rotate(orbit.tilt + (calm ? 0 : Math.sin(t * 0.22 + index * 2) * 0.05));
        const rx = radius * orbit.radius;
        const ry = rx * orbit.lean;
        if (!earned || filling < 1) {
          c.beginPath();
          c.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
          c.setLineDash([1.4, 4.2]);
          c.lineDashOffset = calm ? 0 : -t * 5;
          c.strokeStyle = `rgba(80, 112, 236, ${dim ? 0.18 : 0.36})`;
          c.lineWidth = 1;
          c.stroke();
        }
        if (earned) {
          const eased = 1 - (1 - filling) ** 3;
          c.beginPath();
          c.ellipse(0, 0, rx, ry, 0, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * eased);
          c.setLineDash([]);
          c.strokeStyle = `rgba(80, 112, 236, ${dim ? 0.35 : filling < 1 ? 0.95 : 0.7})`;
          c.lineWidth = filling < 1 ? 1.8 : 1.15;
          c.stroke();
        }
        c.restore();
      });
      if (shown) frame = requestAnimationFrame(paint);
    };
    frame = requestAnimationFrame(paint);
    const watch = new IntersectionObserver(([entry]) => {
      shown = entry.isIntersecting;
      cancelAnimationFrame(frame);
      if (shown) {
        last = performance.now();
        frame = requestAnimationFrame(paint);
      }
    });
    watch.observe(canvas);
    return () => {
      shown = false;
      cancelAnimationFrame(frame);
      watch.disconnect();
    };
  }, [stage, dim, size]);
  return <canvas ref={ref} aria-hidden className={`pointer-events-none ${className}`} style={{ width: size, height: size }} />;
}
