import { useMemo, useState } from 'react';
import { Badge, Card } from '../components/ui';
import { pipelines, type Status } from '../data';
import type { Route } from '../components/Layout';

const FILTERS: { id: Status | 'all'; label: string }[] = [
  { id: 'all', label: 'Все' },
  { id: 'running', label: 'Выполняются' },
  { id: 'success', label: 'Успешные' },
  { id: 'failed', label: 'С ошибкой' },
  { id: 'queued', label: 'В очереди' },
];

export default function Pipelines({ go }: { go: (r: Route) => void }) {
  const [filter, setFilter] = useState<Status | 'all'>('all');
  const [q, setQ] = useState('');

  const rows = useMemo(
    () =>
      pipelines.filter(
        (p) => (filter === 'all' || p.status === filter) && (p.project + p.branch + p.commit + p.message).toLowerCase().includes(q.toLowerCase()),
      ),
    [filter, q],
  );

  return (
    <>
      <div className="page-h rise">
        <div>
          <h1>CI Pipelines</h1>
          <p>Сборка, тестирование и публикация Docker-образов</p>
        </div>
        <button className="btn primary">＋ Новый запуск</button>
      </div>

      <Card delay={60}>
        <div className="toolbar">
          <div className="chips">
            {FILTERS.map((f) => (
              <button key={f.id} className={`chip ${filter === f.id ? 'on' : ''}`} onClick={() => setFilter(f.id)}>
                {f.label}
              </button>
            ))}
          </div>
          <input className="input" placeholder="Фильтр…" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>

        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>ID</th>
                <th>Проект</th>
                <th>Ветка</th>
                <th>Commit</th>
                <th>Статус</th>
                <th>Автор</th>
                <th>Запуск</th>
                <th>Время</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((p, i) => (
                <tr key={p.id} className="row-in" style={{ animationDelay: `${i * 40}ms` }} onClick={() => go('run')}>
                  <td className="mono dim">{p.id}</td>
                  <td>
                    <b>{p.project}</b>
                    <div className="dim small">{p.message}</div>
                  </td>
                  <td className="mono">{p.branch}</td>
                  <td className="mono dim">{p.commit}</td>
                  <td>
                    <Badge status={p.status} />
                  </td>
                  <td>{p.author}</td>
                  <td className="dim">{p.started}</td>
                  <td className="mono">{p.duration}</td>
                  <td>
                    <button className="icon-btn sm" title="Перезапустить" onClick={(e) => e.stopPropagation()}>
                      ↻
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!rows.length && <div className="empty">Ничего не найдено — в этой части космоса пусто</div>}
        </div>
      </Card>
    </>
  );
}
