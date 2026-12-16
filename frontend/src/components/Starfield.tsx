import { useEffect, useRef } from 'react';

interface Star {
  x: number;
  y: number;
  r: number;
  a: number;
  tw: number;
  ph: number;
  layer: number;
}

interface Shooter {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
}

/** Лёгкий звёздный фон: один canvas, 3 слоя параллакса, мерцание и падающие звёзды. */
export default function Starfield() {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current!;
    const ctx = canvas.getContext('2d')!;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let w = 0;
    let h = 0;
    let stars: Star[] = [];
    let shooters: Shooter[] = [];
    let raf = 0;
    let mx = 0;
    let my = 0;
    let tx = 0;
    let ty = 0;
    let nextShooter = 600;
    let last = performance.now();

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      w = window.innerWidth;
      h = window.innerHeight;
      canvas.width = w * dpr;
      canvas.height = h * dpr;
      canvas.style.width = w + 'px';
      canvas.style.height = h + 'px';
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const count = Math.min(750, Math.floor((w * h) / 2600));
      const gauss = () => (Math.random() + Math.random() + Math.random() - 1.5) / 1.5;
      stars = Array.from({ length: count }, (_, i) => {
        const layer = Math.random() < 0.6 ? 0 : Math.random() < 0.7 ? 1 : 2;
        // ~30% звёзд собраны в диагональную полосу, как Млечный Путь
        const band = i % 10 < 3;
        const along = Math.random();
        const off = gauss() * Math.min(w, h) * 0.12;
        return {
          x: band ? along * w - off * 0.6 : Math.random() * w,
          y: band ? h * (0.15 + along * 0.7) + off : Math.random() * h,
          r: 0.3 + layer * 0.45 + Math.random() * 0.4,
          a: 0.35 + Math.random() * 0.65,
          tw: 0.6 + Math.random() * 1.8,
          ph: Math.random() * Math.PI * 2,
          layer,
        };
      });
      if (reduce) draw(0);
    };

    const draw = (time: number) => {
      ctx.clearRect(0, 0, w, h);
      mx += (tx - mx) * 0.04;
      my += (ty - my) * 0.04;
      const t = time / 1000;
      for (const s of stars) {
        const k = (s.layer + 1) * 6;
        const px = s.x + mx * k;
        const py = s.y + my * k + (reduce ? 0 : (t * (s.layer + 1) * 1.2) % h);
        const y = ((py % h) + h) % h;
        const x = ((px % w) + w) % w;
        const tw = reduce ? 1 : 0.55 + 0.45 * Math.sin(t * s.tw + s.ph);
        ctx.globalAlpha = s.a * tw;
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(x, y, s.r, 0, 6.2832);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
      for (const sh of shooters) {
        const g = ctx.createLinearGradient(sh.x, sh.y, sh.x - sh.vx * 18, sh.y - sh.vy * 18);
        g.addColorStop(0, `rgba(255,255,255,${sh.life})`);
        g.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.strokeStyle = g;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(sh.x, sh.y);
        ctx.lineTo(sh.x - sh.vx * 18, sh.y - sh.vy * 18);
        ctx.stroke();
      }
    };

    const loop = (now: number) => {
      const dt = now - last;
      last = now;
      nextShooter -= dt;
      if (nextShooter <= 0) {
        nextShooter = 700 + Math.random() * 1600;
        const n = Math.random() < 0.25 ? 2 : 1;
        for (let k = 0; k < n; k++) {
          shooters.push({ x: Math.random() * w * 0.9 + w * 0.1, y: Math.random() * h * 0.6, vx: -10 - Math.random() * 6, vy: 4 + Math.random() * 4, life: 1 });
        }
      }
      shooters = shooters.filter((s) => {
        s.x += s.vx;
        s.y += s.vy;
        s.life -= 0.014;
        return s.life > 0;
      });
      draw(now);
      raf = requestAnimationFrame(loop);
    };

    const onMove = (e: PointerEvent) => {
      tx = e.clientX / w - 0.5;
      ty = e.clientY / h - 0.5;
    };
    const onVis = () => {
      cancelAnimationFrame(raf);
      if (!document.hidden && !reduce) {
        last = performance.now();
        raf = requestAnimationFrame(loop);
      }
    };

    resize();
    window.addEventListener('resize', resize);
    if (!reduce) {
      window.addEventListener('pointermove', onMove, { passive: true });
      document.addEventListener('visibilitychange', onVis);
      raf = requestAnimationFrame(loop);
    }
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', resize);
      window.removeEventListener('pointermove', onMove);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, []);

  return (
    <div className="space" aria-hidden>
      <canvas ref={ref} />
    </div>
  );
}
