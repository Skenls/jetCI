import { useEffect, useRef, useState } from 'react';
import { Badge, Card } from '../components/ui';
import { logLines, stages, type Status } from '../data';
import type { Route } from '../components/Layout';

const NW = 132;
const NH = 52;
const GX = 40;
const GY = 28;
const X = (c: number) => 16 + c * (NW + GX);
const Y = (r: number) => 16 + r * (NH + GY);

export default function Run({ go }: { go: (r: Route) => void }) {
  const [sel, setSel] = useState('build');
  const [shown, setShown] = useState(0);
  const [live, setLive] = useState<Record<string, Status>>(() => Object.fromEntries(stages.map((s) => [s.id, s.status])));
  const logRef = useRef<HTMLDivElement>(null);

  // демо: логи «стримятся», этапы завершаются по очереди
  useEffect(() => {
    if (shown >= logLines.length) return;
    const id = setTimeout(() => setShown((n) => n + 1), 380);
    return () => clearTimeout(id);
  }, [shown]);

  useEffect(() => {
    if (shown === 13) setLive((l) => ({ ...l, build: 'success', scan: 'running' }));
    if (shown === 15) setLive((l) => ({ ...l, scan: 'success', push: 'running' }));
    if (shown >= logLines.length) setLive((l) => ({ ...l, push: 'success' }));
  }, [shown]);

  useEffect(() => {
    logRef.current?.scrollTo({ top: logRef.current.scrollHeight, behavior: 'smooth' });
  }, [shown]);

  const W = X(5) + NW + 16;
  const H = Y(2) + NH + 16;
  const done = Object.values(live).every((s) => s === 'success');
  const total = stages.length;
  const finished = Object.values(live).filter((s) => s === 'success').length;
  const byId = Object.fromEntries(stages.map((s) => [s.id, s]));

  return (
    <>
      <div className="page-h rise">
        <div>
          <button className="link back" onClick={() => go('pipelines')}>
            ← Pipelines
          </button>
          <h1>
            nebula-api <span className="mono dim">#2481</span>
          </h1>
          <p className="mono">
            main · a3f9c21 · feat: add rate limiter
          </p>
        </div>
        <div className="hero-actions">
          <Badge status={done ? 'success' : 'running'} />
          <button className="btn ghost">Остановить</button>
        </div>
      </div>

      <div className="progress rise" style={{ animationDelay: '60ms' }}>
        <i style={{ width: `${(finished / total) * 100}%` }} className={done ? 'done' : ''} />
      </div>

      <Card title="Граф этапов" delay={100}>
        <div className="graph-scroll">
          <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} className="graph">
            {stages.flatMap((s) =>
              s.deps.map((d) => {
                const a = byId[d];
                const x1 = X(a.col) + NW;
                const y1 = Y(a.row) + NH / 2;
                const x2 = X(s.col);
                const y2 = Y(s.row) + NH / 2;
                const mx = (x1 + x2) / 2;
                const active = live[s.id] === 'running' || live[s.id] === 'success';
                return (
                  <path
                    key={d + s.id}
                    d={`M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}`}
                    className={`edge ${active ? 'on' : ''} ${live[s.id] === 'running' ? 'flow' : ''}`}
                  />
                );
              }),
            )}
            {stages.map((s) => (
              <g key={s.id} transform={`translate(${X(s.col)},${Y(s.row)})`} className={`node n-${live[s.id]} ${sel === s.id ? 'sel' : ''}`} onClick={() => setSel(s.id)}>
                <rect width={NW} height={NH} rx="12" />
                <circle cx="18" cy={NH / 2} r="5" className="nd" />
                <text x="32" y="23" className="nt">
                  {s.name}
                </text>
                <text x="32" y="39" className="ns">
                  {live[s.id] === 'pending' ? 'ожидает' : s.duration}
                </text>
              </g>
            ))}
          </svg>
        </div>
      </Card>

      <Card title={`Логи · ${byId[sel].name}`} delay={160} action={<span className={done ? 'live off' : 'live'}>{done ? 'DONE' : 'LIVE'}</span>}>
        <div className="terminal mono" ref={logRef}>
          {logLines.slice(0, shown).map((l) => (
            <div key={l.t + l.msg} className={`ln ${l.lvl ?? ''}`}>
              <time>{l.t}</time>
              <b>{l.src}</b>
              <span>{l.msg}</span>
            </div>
          ))}
          {!done && <span className="cursor" />}
        </div>
      </Card>
    </>
  );
}
