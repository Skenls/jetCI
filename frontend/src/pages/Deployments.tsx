import { useState } from 'react';
import { Card } from '../components/ui';
import { deployments } from '../data';

const STRATS = [
  { id: 'recreate', name: 'Recreate', d: 'Остановить старую, запустить новую' },
  { id: 'rolling', name: 'Rolling', d: 'Постепенная замена экземпляров' },
  { id: 'bluegreen', name: 'Blue-Green', d: 'Новая версия рядом со старой' },
  { id: 'canary', name: 'Canary', d: 'Часть трафика на новую версию' },
];

const healthClass = (h: string) => (h === 'rolled back' ? 'b-failed' : h === 'deploying' ? 'b-running' : 'b-success');

export default function Deployments() {
  const [strat, setStrat] = useState('canary');
  const [weight, setWeight] = useState(10);

  return (
    <>
      <div className="page-h rise">
        <div>
          <h1>Deployments</h1>
          <p>История развёртываний, стратегии и откат</p>
        </div>
        <button className="btn primary">Новый деплой</button>
      </div>

      <div className="grid two">
        <Card title="Стратегия развёртывания" delay={60}>
          <div className="strats">
            {STRATS.map((s) => (
              <button key={s.id} className={`strat ${strat === s.id ? 'on' : ''}`} onClick={() => setStrat(s.id)}>
                <b>{s.name}</b>
                <span>{s.d}</span>
              </button>
            ))}
          </div>
        </Card>

        <Card title="Canary · распределение трафика" delay={120}>
          <div className="split">
            <div className="split-bar">
              <i style={{ width: `${100 - weight}%` }} />
              <i className="v2" style={{ width: `${weight}%` }} />
            </div>
            <div className="legend">
              <span>
                backend-v1 <b>{100 - weight}%</b>
              </span>
              <span>
                backend-v2 <b className="accent">{weight}%</b>
              </span>
            </div>
            <input type="range" min={0} max={100} step={5} value={weight} onChange={(e) => setWeight(+e.target.value)} disabled={strat !== 'canary'} />
            <small className="dim">{strat === 'canary' ? 'Перетащите ползунок, чтобы изменить вес новой версии' : 'Доступно только для стратегии Canary'}</small>
          </div>
        </Card>
      </div>

      <Card title="История" delay={180}>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Версия</th>
                <th>Проект</th>
                <th>Окружение</th>
                <th>Состояние</th>
                <th>Health</th>
                <th>Когда</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {deployments.map((d, i) => (
                <tr key={d.project + d.version} className="row-in" style={{ animationDelay: `${i * 40}ms` }}>
                  <td className="mono">
                    <b>{d.version}</b>
                  </td>
                  <td>{d.project}</td>
                  <td>
                    <span className={`env e-${d.env}`}>{d.env}</span>
                  </td>
                  <td className="dim">{d.state}</td>
                  <td>
                    <span className={`badge ${healthClass(d.health)}`}>
                      <i />
                      {d.health}
                    </span>
                  </td>
                  <td className="dim">{d.when}</td>
                  <td>
                    <button className="btn ghost sm" disabled={d.state === 'Current'}>
                      Откатить
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </>
  );
}
