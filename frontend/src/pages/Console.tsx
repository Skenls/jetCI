import { useEffect, useState } from 'react';
import Layout, { Logo, type Route } from '../components/Layout';
import { Badge, Card } from '../components/ui';

import { bytes, Monitoring, Services, type Sample } from './Monitoring';

const actions = {
  build: 'Запустить CI', deploy: 'Развернуть образ', rollback: 'Откатить версию',
  start: 'Запустить', stop: 'Остановить', cancel: 'Отменить сборку', restart: 'Перезапустить', reload: 'Проверить и применить Caddyfile',
};
type Action = keyof typeof actions;
type Status = {
  project: string;
  projects: Record<string, { port: number; branch: string; auto: boolean; auto_deploy: boolean }>;
  samples: Sample[];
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
const titles = {
  overview: 'Обзор', projects: 'Проекты', pipelines: 'Пайплайны', deployments: 'Развёртывания',
  run: 'Запуск', docker: 'Docker Engine', monitor: 'Мониторинг', firewall: 'Firewall',
  network: 'Сети', gateway: 'Caddy и службы', logs: 'Журнал операций',
};
function short(id: string | null) {
  return id ? <code title={id}>{id.replace('sha256:', '').slice(0,12)}</code> : '—';
}

function Events({ events }: { events: string[] }) {
  if (!events.length) return <p className="dim">Пока нет операций</p>;
  return <div className="table-wrap"><table>
    <thead><tr><th>Операция</th><th>Результат</th><th>Время</th></tr></thead>
    <tbody>{events.map((line,i) => {
      const [stamp, ...rest] = line.split(' ');
      const [action, ...details] = rest.join(' ').split(' · ');
      const kind = action.split(' ')[0].toLowerCase() as Action;
      const ok = details[details.length - 1] === 'готово';
      return <tr key={i}>
        <td><b>{actions[kind] || action}</b><div className="dim small">{[action.split(' ')[1], ...details.slice(0, -1)].filter(Boolean).join(' · ')}</div></td>
        <td><Badge status={ok ? 'success' : 'failed'} />{!ok && <div className="small">{details[details.length - 1]}</div>}</td>
        <td className="mono dim">{new Date(Number(stamp)*1000).toLocaleString('ru')}</td>
      </tr>;
    })}</tbody>
  </table></div>;
}

function Firewall({ text }: { text: string }) {
  const chains = text.split(/^Chain /m).slice(1);
  if (!chains.length) return <Card title="IPv4 · filter">{text || 'Нет данных'}</Card>;
  return <>{chains.map(chain => {
    const [header, , ...rules] = chain.trim().split('\n');
    return <details className="card chain" key={header.split(' ')[0]} open={header.startsWith('INPUT ')}>
      <summary>{header} <span className="dim">· {rules.length}</span></summary>
      <div className="table-wrap"><table><thead><tr>{['Пакеты','Байты','Цель','Протокол','Опции','Вход','Выход','Источник','Назначение','Условия'].map(h => <th key={h}>{h}</th>)}</tr></thead>
        <tbody>{rules.map((r,i) => {
          const fields = r.trim().split(/\s+/);
          if (fields[3] === '--') fields.splice(2,0,'—');
          return <tr key={i}>{[...fields.slice(0,9),fields.slice(9).join(' ')].map((v,j) => <td className="mono" key={j}>{v}</td>)}</tr>;
        })}</tbody></table></div>
    </details>;
  })}</>;
}

export default function Console({ route, go }: { route: Route; go: (r: Route) => void }) {
  const [project, select] = useState('app');
  const [token, setToken] = useState('');
  const [data, setData] = useState<Status>();
  const [error, setError] = useState('');
  const [confirming, confirmAction] = useState<{ action: Action; name: string }>();
  useEffect(() => { confirmAction(undefined); }, [route]);

  const [notice, setNotice] = useState('');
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
      <div className="access-brand"><Logo size={36} /><h1>jetCI</h1></div>
      <p className="dim">Вход в панель управления</p>
      <label htmlFor="token">Токен доступа</label>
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
  const { host, busy, writable } = data;
  const disabled = pending || switching || !!error || !writable;
  const containers = host.docker.split('\n').flatMap(row => {
    const [name, image, state] = row.split(/\s{2,}/);
    return state ? [{name, image, state}] : [];
  });
  const running = containers.filter(c => c.state.startsWith('Up')).length;
  const rows = Object.entries(data.projects).map(([name, config]) => {
    const container = containers.find(c => c.name === 'jetci-' + name);
    const state = container?.state || '';
    const on = state.startsWith('Up');
    const bad = state.includes('unhealthy') || state.startsWith('Restarting');
    const label = bad ? 'Ошибка' : state.includes('starting') ? 'Запуск' : on ? 'Работает' : state.startsWith('Exited') || state.startsWith('Created') ? 'Остановлен' : state ? 'Проверить' : 'Нет данных';
    return { name, config, container, on, status: <Badge status={bad ? 'failed' : on ? 'success' : 'pending'} label={label} /> };
  });

  async function submit(action: Action, name: string) {
    confirmAction(undefined);
    setPending(true);
    setNotice('');
    try {
      const result = await fetch('/api/actions/' + action + '?project=' + name, {
        method: 'POST', headers: { Authorization: 'Bearer ' + token },
      });
      if (result.ok) select(name);
      else setNotice('Запрос отклонён · HTTP ' + result.status);
    } catch { setNotice('Связь потеряна. Проверьте журнал перед повтором.'); }
    finally { refresh(v => v + 1); setPending(false); }
  }
  const button = (action: Action, blocked = false, name = project) => (
    <button className={'btn ' + (action === 'build' || action === 'deploy' ? 'primary' : 'ghost')}
      disabled={blocked || disabled || (!!busy && action !== 'cancel')}
      onClick={() => confirmAction({ action, name })}>{actions[action]}</button>
  );
  const power = ({name, container, on}: typeof rows[number]) => (
    <button role="switch" aria-label={'Питание jetci-' + name} aria-checked={on} className="power"
      disabled={!container || disabled || !!busy || (!on && !/^(Exited|Created)/.test(container.state))} title={on ? 'Остановить' : 'Запустить'}
      onClick={() => confirmAction({ action: on ? 'stop' : 'start', name })}><span /></button>
  );
  const ci = data.cancelable ? button('cancel') : button('build', !data.configured);
  const versions = <Card title={'Версии · ' + data.project} action={rows.find(r => r.name === data.project)?.status}>
    <div className="pair">Ветка <b>{selected.branch || 'HEAD'}</b></div>
    <div className="pair">Коммит {short(revision)}</div>
    <div className="pair">Кандидат {short(candidate)}</div>
    <div className="pair">Последний деплой {short(deployed)}</div>
    <div className="pair">Откат {short(previous)}</div>
    <div className="controls">{button('deploy', !candidate)}{button('rollback', !previous)}</div>
  </Card>;
  const projects = <Card title="Приложения" action={<button className="link" onClick={() => go('docker')}>{running} из {containers.length} запущено →</button>}>
    {rows.map(r => <div className="app-row" key={r.name}>
      <button className="app-name" onClick={() => {select(r.name); go('deployments');}}>
        <span className="app-icon">{r.name[0].toUpperCase()}</span>
        <span><b>{r.name}</b><small>:{r.config.port} · {r.config.branch || 'HEAD'}</small></span>
      </button>{r.status}{power(r)}
    </div>)}
  </Card>;

  return (
    <Layout route={route} go={go}>
      <div className="dashboard">
        <div className="page-h">
          <div><h1>{titles[route]}</h1>
            <div className="freshness">
              <Badge status={error ? 'failed' : data.updated ? 'success' : 'pending'} label={error ? 'Нет связи' : data.updated ? 'Обновлено ' + new Date(data.updated*1000).toLocaleTimeString('ru') : 'Сбор метрик'} />
              {!writable && <span>Только чтение</span>}
            </div>
          </div>
          <div className="hero-actions">
            <label className="project-select">Проект <select value={project} disabled={pending} onChange={e => select(e.target.value)}>
              {rows.map(r => <option key={r.name}>{r.name}</option>)}
            </select></label>
            {(overview || route === 'pipelines' || route === 'run') && ci}
            <button className="btn ghost" onClick={() => location.reload()}>Выйти</button>
          </div>
        </div>
        {(error || notice || data.sync_error) && <p className="banner warning" role="alert">{error || notice || data.sync_error}</p>}
        {(busy || switching || data.stage) && <div className={'banner' + (data.stage.includes('ошибка') ? ' warning' : '')} role="status">
          {switching ? 'Смена проекта…' : busy ? data.owner + ' · ' + actions[busy] + (data.owner === project ? ' · ' + data.stage : '') : project + ' · ' + data.stage}
        </div>}
        {(overview || route === 'monitor') && <Monitoring host={host} samples={data.samples ?? []} detailed={!overview} />}
        {overview && <div className="grid two">{projects}<Card title="Системные службы" action={<button className="link" onClick={() => go('gateway')}>Управление →</button>}><Services text={host.services} /></Card></div>}
        {(route === 'projects' || route === 'docker') && <div className="grid cards">{rows.map(r =>
          <Card key={r.name} title={'jetci-' + r.name} action={power(r)}>
            <div className="pair">{r.status}<code>:{r.config.port}</code></div>
            <div className="pair">Образ {short(r.container?.image || null)}</div>
            <div className="pair">Ветка <b>{r.config.branch || 'HEAD'}</b></div>
            <div className="pair">Запуск <b>{r.config.auto_deploy ? 'Авто CI/CD' : r.config.auto ? 'Авто CI' : 'Вручную'}</b></div>
            <div className="controls">
              <button className="btn primary" onClick={() => {select(r.name); go('pipelines');}}>Пайплайн →</button>
              {button('restart', !r.container, r.name)}
            </div>
          </Card>)}</div>}
        {route === 'docker' && <Card title="Все контейнеры">
          {!containers.length && <span className="dim">{host.docker || 'Нет контейнеров'}</span>}
          {containers.map(c => <div key={c.name} className="pair"><b>{c.name}</b><code>{c.image}</code><span>{c.state}</span></div>)}
        </Card>}
        {['pipelines','run','deployments'].includes(route) && <div className="grid two">
          <Card title={'Пайплайн · ' + data.project} action={<span className="env">{selected.auto_deploy ? 'Авто CI/CD' : selected.auto ? 'Авто CI' : 'Вручную'}</span>}>
            {['Git · ' + (selected.branch || 'HEAD'), 'Тесты Docker', 'Сборка образа', 'Деплой и HEALTHCHECK'].map((step,i) =>
              <div key={step} className="step"><span>0{i+1}</span>{step}</div>)}
            {!data.configured && <p className="warning">Репозиторий не подключён</p>}
            {route === 'deployments' && <div className="controls">{ci}</div>}
          </Card>{versions}
        </div>}
        {(overview || ['pipelines','run','deployments','logs'].includes(route)) && <Card title={'Журнал · ' + data.project} action={overview && <button className="link" onClick={() => go('logs')}>Все операции →</button>}>
          <Events events={overview ? events.slice(0,4) : events} />
        </Card>}
        {route === 'gateway' && <Card title="Системные службы"><Services text={host.services} /><div className="controls">{button('reload')}</div></Card>}
        {route === 'network' && <div className="grid two">
          <Card title="Сети Docker">{host.networks.split('\n').map(line => {
            const [name, driver] = line.split(/\s{2,}/);
            return <div className="pair" key={name}><b>{name}</b><code>{driver}</code></div>;
          })}</Card>
          <Card title="Интерфейсы · приём / передача">{host.traffic.includes(':') ? host.traffic.split('\n').filter(line => line.includes(':')).map(line => {
            const [name, values] = line.split(':');
            const fields = values.trim().split(/\s+/);
            return <div className="pair" key={name}><b>{name}</b><code>{bytes(+fields[0])} / {bytes(+fields[8])}</code></div>;
          }) : host.traffic}</Card>
        </div>}
        {route === 'firewall' && <><h2>IPv4 · filter · только чтение</h2><Firewall text={host.firewall} /></>}
        {confirming && <div className="palette-wrap" onClick={() => confirmAction(undefined)}>
          <div className="palette confirm-box" role="alertdialog" aria-modal="true" aria-label={actions[confirming.action]} onClick={e => e.stopPropagation()} onKeyDown={e => { if (e.key === 'Escape') confirmAction(undefined); }}>
            <h2>{actions[confirming.action]}?</h2>
            <p>{confirming.action === 'reload' ? 'Caddy' : 'jetci-' + confirming.name}</p>
            <div className="controls">
              <button autoFocus className="btn ghost" onClick={() => confirmAction(undefined)}>Отмена</button>
              <button className="btn primary" disabled={disabled || (!!busy && confirming.action !== 'cancel')} onClick={() => submit(confirming.action, confirming.name)}>Подтвердить</button>
            </div>
          </div>
        </div>}
      </div>
    </Layout>
  );
}
