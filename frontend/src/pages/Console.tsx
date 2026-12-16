import { useEffect, useState } from 'react';
import Layout, { type Route } from '../components/Layout';
import { Card } from '../components/ui';

const actions = {
  build: 'Запустить CI', deploy: 'Развернуть образ', rollback: 'Откатить версию',
  restart: 'Перезапустить jetci-app', reload: 'Проверить и применить Caddyfile',
};
type Action = keyof typeof actions;
type Status = {
  history: { candidate: string | null; previous: string | null; events: string[] };
  busy: Action | null;
  stage: string;
  updated: number;
  host: Record<string, string>;
  writable: boolean;
  configured: boolean;
};
const panels = [
  ['monitor', 'load', 'Средняя нагрузка Linux · 1 / 5 / 15 мин'],
  ['monitor', 'memory', 'Память сервера · КиБ'],
  ['monitor', 'process', 'Процесс jetCI'],
  ['docker', 'docker', 'Docker Engine'],
  ['network', 'networks', 'Сети Docker'],
  ['gateway', 'services', 'Службы systemd'],
  ['firewall', 'firewall', 'iptables · IPv4 · filter · только чтение'],
];

export default function Console({ route, go }: { route: Route; go: (r: Route) => void }) {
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
        const response = await fetch('/api/status', {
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
  }, [token, version]);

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

  const { candidate, previous, events } = data.history;
  const overview = route === 'overview';
  const pipeline = ['overview', 'projects', 'pipelines', 'deployments', 'run'].includes(route);
  async function submit(action: Action) {
    if (!confirm(actions[action] + '?')) return;
    setPending(true);
    try {
      const result = await fetch('/api/actions/' + action, {
        method: 'POST', headers: { Authorization: 'Bearer ' + token },
      });
      if (!result.ok) alert('Запрос отклонён · HTTP ' + result.status);
    } catch { alert('Связь потеряна. Проверьте журнал перед повтором.'); }
    finally { refresh(v => v + 1); setPending(false); }
  }
  const button = (action: Action, disabled = false) => (
    <button className="btn ghost" disabled={disabled || pending || !!error || !!data.busy || !data.writable}
      onClick={() => submit(action)}>{actions[action]}</button>
  );

  return (
    <Layout route={route} go={go}>
      <div className="page-h">
        <div>
          <h1>{data.writable ? 'Управление сервером' : 'Только чтение'}</h1>
          <p>{error || (data.updated ? 'Снимок · ' + new Date(data.updated * 1000).toLocaleTimeString() : 'Сбор метрик…')}</p>
        </div>
        <button className="btn ghost" onClick={() => location.reload()}>Выйти</button>
      </div>
      <div className="operations">
        <p role="status">{data.busy && actions[data.busy] + ' · '}{data.stage || 'Нет активных операций'}</p>
        {pipeline && <Card title="jetci-app · Git → test → build → deploy">
          <pre>{data.configured ? 'Git подключён' : 'Задайте JETCI_REPO на сервере'}{'\n'}Кандидат · {candidate || '—'}{'\n'}Откат · {previous || '—'}</pre>
          <div className="controls">{button('build', !data.configured)}{button('deploy', !candidate)}{button('rollback', !previous)}</div>
        </Card>}
        {(pipeline || route === 'logs') && <Card title="Журнал операций">
          <pre>{events.map(line => new Date(Number(line.split(' ')[0]) * 1000).toLocaleString() + line.slice(line.indexOf(' '))).join('\n') || 'Запусков пока нет'}</pre>
        </Card>}
        {panels.map(([page, key, title]) => (route === page || overview) && (
          <Card key={key} title={title}>
            <pre>{data.host[key] || (data.updated ? 'Нет записей' : 'Загрузка…')}</pre>
            {page === 'docker' && <div className="controls">{button('restart')}</div>}
            {page === 'gateway' && <div className="controls">{button('reload')}</div>}
          </Card>
        ))}
      </div>
    </Layout>
  );
}
