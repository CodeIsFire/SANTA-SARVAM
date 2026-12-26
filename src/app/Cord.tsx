import { useEffect, useRef } from 'react';

const WIDTH = 340;
const HEIGHT = 30;
const LOOPS = 15;
const STEPS = 14;

/** A coiled phone cord. `stretch` 0 is slack and curled, 1 is pulled nearly straight. */
function coil(stretch: number, shake = 0, phase = 0): string {
  const s = Math.min(1, Math.max(0, stretch));
  const length = WIDTH * (0.34 + 0.62 * s);
  const r = 10.5 * (1 - s) + 1.6;
  let d = '';
  for (let i = 0; i <= LOOPS * STEPS; i++) {
    const t = (2 * Math.PI * i) / STEPS;
    const along = i / (LOOPS * STEPS);
    const x = 8 + along * length - r * 0.8 * Math.sin(t);
    const wave = shake * 9 * Math.sin(along * 21 + phase) * Math.sin(along * Math.PI);
    d += `${i ? 'L' : 'M'}${x.toFixed(1)} ${(HEIGHT / 2 - r * Math.cos(t) + wave).toFixed(1)}`;
  }
  return d;
}

export function Cord({ stretch }: { stretch: number }) {
  return (
    <svg className="cord" viewBox={`0 0 ${WIDTH} ${HEIGHT}`} aria-hidden="true">
      <path d={coil(stretch)} />
    </svg>
  );
}

/** The same cord, shaking with the speaker's voice. */
export function LiveCord({ level }: { level: () => number }) {
  const path = useRef<SVGPathElement>(null);
  useEffect(() => {
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    let frame = 0;
    let smooth = 0;
    const draw = (t: number) => {
      smooth += (level() - smooth) * 0.2;
      // With reduced motion the cord only tightens and loosens slowly.
      path.current?.setAttribute('d', still ? coil(0.75 - smooth * 0.3) : coil(0.6 - smooth * 0.35, smooth, t / 60));
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [level]);
  return (
    <svg className="cord live" viewBox={`0 -6 ${WIDTH} ${HEIGHT + 12}`} aria-hidden="true">
      <path ref={path} d={coil(0.6)} />
    </svg>
  );
}
