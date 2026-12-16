import { useState } from 'react';
import { Badge, Card } from '../components/ui';

export type Sample = { time: number; cpu: number | null; ram: number | null; rx: number | null; tx: number | null };
type Metric = Exclude<keyof Sample, 'time'>;
const units = ['Б', 'КиБ', 'МиБ', 'ГиБ', 'ТиБ'];
export function bytes(n: number) {
  if (!Number.isFinite(n)) return '—';
  const unit = Math.min(4, Math.floor(Math.log(Math.max(1, n)) / Math.log(1024)));
  return (n / 1024 ** unit).toFixed(unit >= 3 ? 1 : 0) + ' ' + units[unit];
}
const percent = (n: number | null) => n == null || !Number.isFinite(n) ? '—' : n.toFixed(1) + '%';
const clock = (s: number) => new Date(s * 1000).toLocaleTimeString('ru');
const format = (key: Metric, n: number | null) => key === 'rx' || key === 'tx' ? n == null ? '—' : bytes(n) + '/с' : percent(n);
const labels = { cpu: 'CPU', ram: 'RAM', rx: 'Приём', tx: 'Передача' };
const colors = { cpu: '#8fb0ff', ram: '#bf9afa', rx: '#6fd3b1', tx: '#efb665' };

function HistoryChart({ samples, metrics, title }: { samples: Sample[]; metrics: Metric[]; title: string }) {
  const [cursor, setCursor] = useState<number>();
  const current = samples[cursor ?? -1] || samples[samples.length - 1];
  const max = metrics.includes('cpu') ? 100 : Math.max(1, ...samples.flatMap(s => metrics.map(m => s[m] ?? 0)));
  const x = (s: Sample) => 500 * (s.time - samples[0].time) / Math.max(1, samples[samples.length - 1].time - samples[0].time);
  const y = (v: number) => 136 - v * 130 / max;
  const ready = samples.length > 1 && metrics.some(m => samples.filter(s => s[m] != null).length > 1);
  return <Card title={title} action={<small className="mono dim">{current && clock(current.time)}</small>}>
    <div className="chart-labels">{metrics.map(m => <span key={m}><i style={{ background: colors[m] }} />{labels[m]} <b>{format(m, current?.[m] ?? null)}</b></span>)}</div>
    {!ready ? <div className="chart-wait">Ожидание замеров</div> : <>
      <div className="plot" onPointerLeave={() => setCursor(undefined)} onPointerMove={event => {
        const rect = event.currentTarget.getBoundingClientRect();
        const pos = (event.clientX - rect.left) / rect.width * 500;
        setCursor(samples.reduce((best, s, i) => Math.abs(x(s) - pos) < Math.abs(x(samples[best]) - pos) ? i : best, 0));
      }}>
        <svg viewBox="0 0 500 142" preserveAspectRatio="none" role="img" aria-label={title}>
          {[6, 38.5, 71, 103.5, 136].map(h => <path key={h} d={`M0 ${h} H500`} stroke="#292b33" strokeDasharray="4 5" />)}
          {metrics.map(m => {
            const line = samples.map((s, i) => s[m] == null ? '' : (samples[i - 1]?.[m] == null ? 'M' : 'L') + x(s) + ' ' + y(s[m])).join(' ');
            return <g key={m}>
              <defs><linearGradient id={'fill-' + m} x2="0" y2="1"><stop stopColor={colors[m]} stopOpacity=".24" /><stop offset="1" stopColor={colors[m]} stopOpacity=".01" /></linearGradient></defs>
              {samples.every(s => s[m] != null) && <path d={line + ' L500 136 H0 Z'} fill={`url(#fill-${m})`} />}
              <path d={line} fill="none" stroke={colors[m]} strokeWidth="2" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
              {current[m] != null && <circle cx={x(current)} cy={y(current[m])} r="3.5" fill={colors[m]} />}
            </g>;
          })}
          {cursor != null && <path d={`M${x(current)} 0 V142`} stroke="#888" strokeDasharray="4 4" />}
        </svg>
      </div>
      <div className="axis mono">{[0, .5, 1].map(f => <span key={f}>{clock(samples[Math.round((samples.length - 1) * f)].time)}</span>)}</div>
    </>}
  </Card>;
}

function fields(text: string) {
  return Object.fromEntries(text.split('\n').map(line => {
    const [name, value] = line.split(':');
    return [name, parseFloat(value)];
  }));
}
export function Monitoring({ host, samples, detailed }: { host: Record<string, string>; samples: Sample[]; detailed: boolean }) {
  const [minutes, setMinutes] = useState(15);
  const last = samples[samples.length - 1];
  const period = samples.filter(s => s.time >= last.time - minutes * 60);
  const mem = fields(host.memory);
  const proc = fields(host.process);
  const disk = host.disk.split('\n')[1]?.trim().split(/\s+/) ?? [];
  const usage = [
    ['CPU', last?.cpu, 'За интервал'],
    ['Память', last?.ram, bytes((mem.MemTotal - mem.MemAvailable) * 1024) + ' из ' + bytes(mem.MemTotal * 1024)],
    ['Диск', parseFloat(disk[4]), bytes(+disk[2] * 1024) + ' из ' + bytes(+disk[1] * 1024)],
    ['Swap', mem.SwapTotal ? 100 * (1 - mem.SwapFree / mem.SwapTotal) : null, mem.SwapTotal === 0 ? 'Отключён' : bytes(mem.SwapTotal * 1024) + ' всего'],
  ] as const;
  return <>
    {!detailed && <div className="grid stats">{usage.map(([name, value, hint], i) => {
      const color = ['#8fb0ff', '#bf9afa', '#6fd3b1', '#efb665'][i];
      return <Card key={name} className="stat metric">
        <small>{name}</small><b>{percent(value)}</b><span>{hint}</span>
        <svg viewBox="0 0 48 48" aria-hidden="true">
          <circle cx="24" cy="24" r="20" stroke="#262832" />
          <circle cx="24" cy="24" r="20" stroke={color} pathLength="100" strokeDasharray={`${value || 0} 100`} transform="rotate(-90 24 24)" />
        </svg>
      </Card>;
    })}</div>}
    {detailed && <><div className="section-line"><h2>Временные ряды</h2><div className="segments">
      {[1, 5, 15].map(m => <button key={m} aria-pressed={minutes === m} onClick={() => setMinutes(m)}>{m} мин</button>)}
    </div></div>
    <div className="grid two">
      <HistoryChart samples={period} title="Ресурсы сервера" metrics={['cpu','ram']} />
      <HistoryChart samples={period} title="Сетевой трафик" metrics={['rx','tx']} />
    </div>
    <div className="grid stats">{(['cpu','ram','rx','tx'] as Metric[]).map(key=>{
      const values = period.flatMap(s=>s[key]==null?[]:[s[key]]);
      return <Card key={key} title={labels[key]}>
        <div className="pair">Пик <b>{format(key,values.length?Math.max(...values):null)}</b></div>
        <div className="pair">Среднее <b>{format(key,values.length?values.reduce((a,b)=>a+b,0)/values.length:null)}</b></div>
      </Card>;
    })}</div>
    <div className="grid three">
      <Card title="Средняя нагрузка">{['1 мин', '5 мин', '15 мин'].map((t, i) => <div className="pair" key={t}>{t}<b>{parseFloat(host.load.split(/\s+/)[i]) >= 0 ? host.load.split(/\s+/)[i] : '—'}</b></div>)}</Card>
      <Card title="Процесс jetCI">{['VmRSS','VmHWM','Threads'].map((k,i) => <div className="pair" key={k}>{['Память','Пик','Потоки'][i]}<b>{i < 2 ? bytes(proc[k] * 1024) : proc[k] || '—'}</b></div>)}</Card>
      <Card title="Ожидание памяти · PSI">{['10','60','300'].map(t => <div className="pair" key={t}>{t} с <b>{percent(parseFloat(host.pressure.match(new RegExp('some .*?avg'+t+'=([0-9.]+)'))?.[1] ?? ''))}</b></div>)}</Card>
    </div></>}
  </>;
}

export function Services({ text }: { text: string }) {
  return <>{text.trim().split('\n').filter(Boolean).map(row => {
    const [name, state] = row.split(/\s+/, 2);
    return <div key={name} className="pair"><b>{name}</b><Badge status={state === 'active' ? 'success' : state === 'failed' ? 'failed' : 'pending'} label={state === 'active' ? 'Работает' : state || '—'} /></div>;
  })}</>;
}
