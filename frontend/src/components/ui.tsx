import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Status } from '../data';

const LABELS: Record<Status, string> = {
  success: 'Успешно',
  running: 'Выполняется',
  failed: 'Ошибка',
  queued: 'В очереди',
  pending: 'Ожидает',
};

export function Badge({ status, label }: { status: Status; label?: string }) {
  return (
    <span className={`badge b-${status}`}>
      <i />
      {label ?? LABELS[status]}
    </span>
  );
}

export function Card({ title, action, children, className = '', delay = 0 }: { title?: string; action?: ReactNode; children: ReactNode; className?: string; delay?: number }) {
  return (
    <section className={`card rise ${className}`} style={{ animationDelay: `${delay}ms` }}>
      {title && (
        <header className="card-h">
          <h3>{title}</h3>
          {action}
        </header>
      )}
      {children}
    </section>
  );
}

/** Плавный счётчик от 0 до значения. */
export function CountUp({ to, decimals = 0, suffix = '' }: { to: number; decimals?: number; suffix?: string }) {
  const [v, setV] = useState(0);
  useEffect(() => {
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduce) {
      setV(to);
      return;
    }
    let raf = 0;
    const start = performance.now();
    const step = (n: number) => {
      const p = Math.min((n - start) / 900, 1);
      setV(to * (1 - Math.pow(1 - p, 3)));
      if (p < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [to]);
  return (
    <>
      {v.toFixed(decimals)}
      {suffix}
    </>
  );
}

/** Живая серия данных для графиков (демо). */
export function useSeries(len: number, base: number, amp: number, interval = 1500) {
  const [d, setD] = useState(() => Array.from({ length: len }, (_, i) => base + Math.sin(i / 3) * amp * 0.5 + Math.random() * amp * 0.5));
  const ref = useRef(d);
  ref.current = d;
  useEffect(() => {
    const id = setInterval(() => {
      const prev = ref.current;
      const next = Math.max(2, Math.min(98, prev[prev.length - 1] + (Math.random() - 0.5) * amp));
      setD([...prev.slice(1), next]);
    }, interval);
    return () => clearInterval(id);
  }, [amp, interval]);
  return d;
}

export function AreaChart({ data, color = '#8fb0ff', height = 120, id }: { data: number[]; color?: string; height?: number; id: string }) {
  const W = 400;
  const max = 100;
  const pts = data.map((v, i) => [(i / (data.length - 1)) * W, height - (v / max) * (height - 8) - 4] as const);
  const line = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  const area = `${line} L${W},${height} L0,${height} Z`;
  const last = pts[pts.length - 1];
  return (
    <svg className="chart" viewBox={`0 0 ${W} ${height}`} preserveAspectRatio="none" style={{ height }}>
      <defs>
        <linearGradient id={`g-${id}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity=".18" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      {[0.25, 0.5, 0.75].map((p) => (
        <line key={p} x1="0" x2={W} y1={height * p} y2={height * p} className="grid" />
      ))}
      <path d={area} fill={`url(#g-${id})`} />
      <path d={line} fill="none" stroke={color} strokeWidth="2" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
      <circle cx={last[0]} cy={last[1]} r="3.5" fill={color} />
    </svg>
  );
}

export function Ring({ value, label, color = '#8fb0ff', sub }: { value: number; label: string; color?: string; sub?: string }) {
  const r = 34;
  const c = 2 * Math.PI * r;
  return (
    <div className="ring">
      <svg viewBox="0 0 80 80" width="84" height="84">
        <circle cx="40" cy="40" r={r} className="ring-bg" />
        <circle cx="40" cy="40" r={r} className="ring-fg" stroke={color} strokeDasharray={c} strokeDashoffset={c * (1 - value / 100)} transform="rotate(-90 40 40)" />
      </svg>
      <div className="ring-t">
        <b>
          <CountUp to={value} suffix="%" />
        </b>
      </div>
      <span>{label}</span>
      {sub && <small>{sub}</small>}
    </div>
  );
}
