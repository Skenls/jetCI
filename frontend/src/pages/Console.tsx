import { useEffect, useState } from 'react';
import Layout, { type Route } from '../components/Layout';
import { AreaChart, Card } from '../components/ui';

const actions = {
  build: 'Запустить CI', deploy: 'Развернуть образ', rollback: 'Откатить версию',
  start: 'Запустить', stop: 'Остановить', cancel: 'Отменить сборку', restart: 'Перезапустить', reload: 'Проверить и применить Caddyfile',
};
type Action = keyof typeof actions;
type Status = {
  project: string;
  projects: Record<string, { port: number; branch: string; auto: boolean; auto_deploy: boolean }>;
  loads: number[];
  sync_error: string | null;
  owner: string | null;
  cancelable: boolean;
  history: { revision: string | null; deployed: string | null; candidate: string | null; previous: string | null; events: string[] };
  busy: Action | null;
  stage: string;
  updated: number;
  host: Record<string, string>;
  writable: boolean;
  configured: boolean;
};
const panels = [
  ['monitor', 'load', 'Средняя нагрузка Linux · 1 / 5 / 15 мин'],
  ['monitor', 'cpu', 'Загрузка CPU за интервал'],
  ['monitor', 'disk', 'Корневая файловая система · КиБ'],
  ['monitor', 'pressure', 'Ожидание памяти · PSI'],
  ['network', 'traffic', 'Интерфейсы · счётчики Linux'],
  ['monitor', 'memory', 'Память сервера · КиБ'],
  ['monitor', 'process', 'Процесс jetCI'],
  ['docker', 'docker', 'Docker Engine'],
  ['network', 'networks', 'Сети Docker'],
  ['gateway', 'services', 'Службы systemd'],
  ['firewall', 'firewall', 'iptables · IPv4 · filter · только чтение'],
];

export default function Console({ route, go }: { route: Route; go: (r: Route) => void }) {
  const [project, select] = useState('app');
  const [token, setToken] = useState('');
  const [data, setData] = useState<Status>();
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const [version, refresh] = useState(0);

  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();
    let timer: number;
    async function poll() {
      try {
        const response = await fetch('/api/status?project=' + project, {
          headers: { Authorization: 'Bearer ' + token }, signal: controller.signal, cache: 'no-store',
        });
        if (response.status === 401) {
          setData(undefined);
          setToken('');
          setError('Токен отклонён');
          return;
        }
        if (!response.ok) throw Error();
        const status: Status = await response.json();
        if (controller.signal.aborted) return;
        setData(status);
        setError('');
        timer = window.setTimeout(poll, status.busy ? 1200 : 5000);
      } catch {
        if (controller.signal.aborted) return;
        setError('Нет связи с API. Данные могут устареть.');
        timer = window.setTimeout(poll, 5000);
      }
    }
    poll();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [token, version, project]);

  if (!data) return (
    <form className="card access" onSubmit={e => {
      e.preventDefault();
      setError('');
      setToken(String(new FormData(e.currentTarget).get('token')));
      refresh(v => v + 1);
    }}>
      <h1>jetCI</h1>
      <label htmlFor="token">Токен оператора</label>
      <input id="token" name="token" type="password" autoComplete="off" required />
      <button className="btn primary">Подключиться</button>
      <p role="alert">{error || (token && 'Подключение…')}</p>
      <a href="?demo">Посмотреть демо</a>
    </form>
  );

  const selected = data.projects[data.project];
  const switching = data.project !== project;
  const { candidate, previous, events, revision, deployed } = data.history;
  const overview = route === 'overview';
  const pipeline = ['overview', 'projects', 'pipelines', 'deployments', 'run'].includes(route);
  async function submit(action: Action) {
    const target = action === 'reload' ? 'Caddy' : 'jetci-' + project;
    if (!confirm(actions[action] + ' · ' + target + '?')) return;
    setPending(true);
    try {
      const result = await fetch('/api/actions/' + action + '?project=' + project, {
        method: 'POST', headers: { Authorization: 'Bearer ' + token },
      });
      if (!result.ok) alert('Запрос отклонён · HTTP ' + result.status);
    } catch { alert('Связь потеряна. Проверьте журнал перед повтором.'); }
    finally { refresh(v => v + 1); setPending(false); }
  }
  const button = (action: Action, disabled = false) => (
    <button className="btn ghost" disabled={disabled || pending || switching || !!error || (!!data.busy && action !== 'cancel') || !data.writable}
      onClick={() => submit(action)}>{actions[action]}</button>
  );

  return (
    <Layout route={route} go={go}>
      <div className="page-h">
        <div>
          <h1>{data.writable ? 'Управление сервером' : 'Только чтение'}</h1>
          <p>{error || (data.updated ? 'Снимок · ' + new Date(data.updated * 1000).toLocaleTimeString() : 'Сбор метрик…')}</p>
        </div>
        <label>Проект <select className="project-select" value={project} disabled={pending} onChange={e => select(e.target.value)}>
          {Object.keys(data.projects).map(name => <option key={name}>{name}</option>)}
        </select></label>
        <button className="btn ghost" onClick={() => location.reload()}>Выйти</button>
      </div>
      <div className="operations">
        <p role="status">{switching ? 'Смена проекта…' : data.busy ? data.owner + ' · ' + actions[data.busy] + (data.owner === project ? ' · ' + data.stage : '') : data.stage || 'Нет активных операций'}</p>
        {data.sync_error && <p role="alert">Проверка Git · {data.sync_error}</p>}
        {pipeline && <Card title={'jetci-' + data.project + ' · 127.0.0.1:' + selected.port}>
          <pre>{data.configured ? 'Git · ' + (selected.branch || 'HEAD') : 'Задайте JETCI_REPO на сервере'} · {selected.auto_deploy ? 'Автоматические CI и CD' : selected.auto ? 'Автоматический CI' : 'Ручной запуск'}
            {'\n'}Коммит · {revision || '—'}{'\n'}Кандидат · {candidate || '—'}
            {'\n'}Последний деплой · {deployed || '—'}{'\n'}Откат · {previous || '—'}</pre>
          <div className="controls">{data.cancelable ? button('cancel') : button('build', !data.configured)}{button('deploy', !candidate)}{button('rollback', !previous)}</div>
        </Card>}
        {(pipeline || route === 'logs') && <Card title="Журнал операций">
          <pre>{events.map(line => new Date(Number(line.split(' ')[0]) * 1000).toLocaleString() + line.slice(line.indexOf(' '))).join('\n') || 'Запусков пока нет'}</pre>
        </Card>}
        {(overview || route === 'monitor') && data.loads.length > 1 && <Card title={'Нагрузка за минуту · максимум ' + Math.max(...data.loads).toFixed(2)}>
          <AreaChart data={data.loads.map(n => n * 100 / Math.max(1, ...data.loads))} id="live-load" />
        </Card>}
        {panels.map(([page, key, title]) => (route === page || overview) && (
          <Card key={key} title={title}>
            <pre>{data.host[key] || (data.updated ? 'Нет записей' : 'Загрузка…')}</pre>
            {page === 'docker' && <div className="controls">{button('start')}{button('stop')}{button('restart')}</div>}
            {page === 'gateway' && <div className="controls">{button('reload')}</div>}
          </Card>
        ))}
      </div>
    </Layout>
  );
}
