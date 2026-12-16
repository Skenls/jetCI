import { AreaChart, Badge, Card, CountUp, Ring, useSeries } from '../components/ui';
import { containers, events, pipelines } from '../data';
import type { Route } from '../components/Layout';

const stats = [
  { label: 'Активные сборки', value: 2, hint: '1 в очереди' },
  { label: 'Деплоев сегодня', value: 14, hint: '+3 к вчера' },
  { label: 'Успешность CI', value: 96.4, dec: 1, suf: '%', hint: 'за 7 дней' },
  { label: 'Контейнеры', value: 9, hint: '1 остановлен' },
];

export default function Overview({ go }: { go: (r: Route) => void }) {
  const cpu = useSeries(40, 38, 22);
  const net = useSeries(40, 55, 30, 2000);

  return (
    <>
      <div className="page-h rise">
        <div>
          <h1>Обзор</h1>
          <p>Все системы в норме · 2 пайплайна выполняются</p>
        </div>
        <div className="hero-actions">
          <button className="btn ghost" onClick={() => go('projects')}>
            Новый проект
          </button>
          <button className="btn primary" onClick={() => go('pipelines')}>
            Запустить пайплайн
          </button>
        </div>
      </div>

      <div className="grid stats">
        {stats.map((s, i) => (
          <Card key={s.label} delay={80 + i * 70} className="stat">
            <small>{s.label}</small>
            <b>
              <CountUp to={s.value} decimals={s.dec ?? 0} suffix={s.suf ?? ''} />
            </b>
            <span>{s.hint}</span>
          </Card>
        ))}
      </div>

      <div className="grid two">
        <Card title="Нагрузка сервера · CPU" delay={200} action={<span className="live">LIVE</span>}>
          <AreaChart data={cpu} id="cpu" height={150} />
          <div className="legend">
            <span>
              CPU <b>{cpu[cpu.length - 1].toFixed(0)}%</b>
            </span>
            <span>Load 0.84</span>
            <span>62°C</span>
          </div>
        </Card>
        <Card title="Сеть · RX/TX" delay={260} action={<span className="live">LIVE</span>}>
          <AreaChart data={net} id="net" color="#6fd3a0" height={150} />
          <div className="legend">
            <span>
              RX <b>{(net[net.length - 1] * 0.8).toFixed(0)} Mb/s</b>
            </span>
            <span>TX 24 Mb/s</span>
          </div>
        </Card>
      </div>

      <div className="grid three">
        <Card title="Ресурсы" delay={320}>
          <div className="rings">
            <Ring value={42} label="CPU" />
            <Ring value={68} label="RAM" sub="10.9 / 16 GB" />
            <Ring value={54} label="Disk" sub="270 / 500 GB" />
          </div>
        </Card>

        <Card title="Топ контейнеров" delay={380}>
          <ul className="bars">
            {containers.map((c) => (
              <li key={c.name}>
                <div>
                  <span className="mono">{c.name}</span>
                  <em>{c.cpu ? `${c.cpu}% · ${c.ram} MB` : 'Exited'}</em>
                </div>
                <div className="bar">
                  <i style={{ width: `${Math.min(100, c.cpu * 10)}%` }} />
                </div>
              </li>
            ))}
          </ul>
        </Card>

        <Card title="События" delay={440}>
          <ul className="timeline">
            {events.map((e) => (
              <li key={e.t + e.text} className={e.kind}>
                <time className="mono">{e.t}</time>
                <span>{e.text}</span>
              </li>
            ))}
          </ul>
        </Card>
      </div>

      <Card title="Последние пайплайны" delay={500} action={<button className="link" onClick={() => go('pipelines')}>Все →</button>}>
        <div className="table-wrap">
          <table>
            <tbody>
              {pipelines.slice(0, 4).map((p) => (
                <tr key={p.id} onClick={() => go('run')}>
                  <td className="mono dim">{p.id}</td>
                  <td>{p.project}</td>
                  <td className="mono dim">{p.branch}</td>
                  <td>
                    <Badge status={p.status} />
                  </td>
                  <td className="dim">{p.started}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </>
  );
}
