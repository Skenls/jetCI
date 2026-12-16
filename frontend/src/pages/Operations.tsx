import { useState, useEffect, type ReactNode } from 'react';
import { Badge, Card } from '../components/ui';
import { bytes } from './Monitoring';

type Props = { token: string; names: string[]; disabled: boolean };
type Config = { blocks: [string,number][]; routes: [string,string,number][] };
type Network = { name: string; members: string[] };
type Unit = { Id: string; ActiveState: string; CPUWeight: string; MemoryCurrent: string; MainPID: string; ActiveEnterTimestamp: string };

function useInspect<T>(token: string, source: string, version: number, interval = 0, lines = 50) {
  const [snapshot, setSnapshot] = useState<{source: string; data: T}>();
  const [error, fail] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    let timer: number;
    async function read() {
      try {
        const response = await fetch('/api/inspect?source=' + encodeURIComponent(source) + '&lines=' + lines, {
          headers: { Authorization: 'Bearer ' + token }, signal: controller.signal, cache: 'no-store',
        });
        if (!response.ok) throw Error('HTTP ' + response.status);
        const result = await response.json();
        if (result.error) throw Error(result.error);
        if (!controller.signal.aborted) {
          setSnapshot({source, data:result.data});
          fail('');
        }
      } catch (e) {
        if (!controller.signal.aborted) fail(String(e));
      }
      if (!controller.signal.aborted && interval) timer = window.setTimeout(read, interval);
    }
    read();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [token, source, version, interval, lines]);
  return { data: snapshot?.source === source ? snapshot.data : undefined, error };
}

export function LogViewer({ token, names, initial }: Omit<Props,'disabled'> & {initial:string}) {
  const [source, choose] = useState(initial);
  const [lines, count] = useState(50);
  const [live, play] = useState(true);
  const [query, search] = useState('');
  const [errors, onlyErrors] = useState(false);
  const [version, refresh] = useState(0);
  const result = useInspect<string>(token, source, version, live ? 5000 : 0, lines);
  const rows = result.data?.split('\n').filter(line => line && line.toLowerCase().includes(query.toLowerCase())
    && (!errors || /error|fail|warn|panic|crit|ошиб|\s[45]\d\d\s/i.test(line)));
  return <Card title="Поток событий" action={<Badge status={live && !result.error ? 'success' : 'pending'} label={live ? 'Опрос каждые 5 с' : 'Пауза'} />}>
    <div className="tool-row">
      <select aria-label="Источник" value={source} onChange={e => choose(e.target.value)}>
        <optgroup label="Контейнеры">{names.map(name => <option key={name} value={'container/'+name}>jetci-{name}</option>)}</optgroup>
        <optgroup label="Системный журнал">{['jetci','caddy','docker','containerd','ssh'].map(name => <option key={name} value={name}>{name}.service</option>)}</optgroup>
      </select>
      <input type="search" aria-label="Поиск по логам" placeholder="Поиск в сообщениях" value={query} onChange={e => search(e.target.value)} />
      <select aria-label="Глубина" value={lines} onChange={e => count(+e.target.value)}>{[25,50,100].map(n => <option key={n} value={n}>{n} строк</option>)}</select>
      <button className="btn ghost" aria-pressed={errors} onClick={() => onlyErrors(!errors)}>Ошибки и предупреждения</button>
      <button className="btn primary" onClick={() => play(!live)}>{live ? 'Пауза' : 'Продолжить'}</button>
      <button className="btn ghost" onClick={() => refresh(v => v+1)}>Обновить</button>
    </div>
    {result.error && <p role="alert" className="warning">{result.error}</p>}
    <div className="log-stream" tabIndex={0}>{rows?.length ? [...rows].reverse().map((row, i) =>
      <div key={i} className={/error|fail|panic|ошиб/i.test(row) ? 'warning' : ''}>{row}</div>) :
      result.data === undefined && !result.error ? 'Чтение…' : 'Нет подходящих сообщений'}</div>
    <p className="dim small">Новые записи сверху. Потенциально чувствительные строки скрыты.</p>
  </Card>;
}

function Services({ token, version, logs, change }: { token:string; version:number; logs:(s:string)=>void; change:Change }) {
  const units = useInspect<Unit[]>(token,'units',version,15000);
  return <>
    <div className="section-line"><h2>Службы systemd</h2></div>
    {units.error && <p className="warning">{units.error}</p>}
    <div className="grid cards">{units.data?.map(unit => {
      const name = unit.Id.replace(/\.service$/, '');
      return <Card key={unit.Id} title={unit.Id} action={<Badge status={unit.ActiveState === 'active' ? 'success' : 'pending'} label={unit.ActiveState} />}>
        <div className="pair">PID <code>{unit.MainPID}</code></div>
        <div className="pair">RAM <code>{bytes(+unit.MemoryCurrent)}</code></div>
        <div className="pair">Запуск <small>{unit.ActiveEnterTimestamp || '—'}</small></div>
        {['jetci','caddy'].includes(name) && <form className="tool-row" onSubmit={e => {
          e.preventDefault();
          const weight = Number(new FormData(e.currentTarget).get('weight'));
          change({op:'weight',unit:name,weight}, 'Установить вес CPU ' + weight + ' для ' + name + ' до перезагрузки?');
        }}>
          <label>Вес CPU <input key={unit.CPUWeight} name="weight" type="number" min="10" max="100" required defaultValue={Number(unit.CPUWeight) || 100} /></label>
          <button className="btn ghost">Применить</button>
        </form>}
        <button className="link" type="button" onClick={() => logs(name)}>Журнал службы →</button>
      </Card>;
    })}</div>
  </>;
}

type Change = (request: Record<string, string|number>, question: string) => void;

export function Operations({ token, names, disabled, page, logs, reload, refresh }: Props & {
  page:'network'|'firewall'|'gateway'; logs:(s:string)=>void; reload:ReactNode; refresh:()=>void;
}) {
  const [version, update] = useState(0);
  const [result, report] = useState('');
  const [pending, wait] = useState(false);
  const [name, setName] = useState('');
  const [project, select] = useState(names[0]);
  const [seconds, timeout] = useState(30);
  const [ip, setIp] = useState('');
  const [port, setPort] = useState('');
  const state = useInspect<Config|Network[]>(token,page==='network'?'networks':'config',version);
  const config = Array.isArray(state.data) ? undefined : state.data;
  const networks = Array.isArray(state.data) ? state.data : [];
  const change:Change = async (request, question) => {
    if (pending || disabled || !confirm(question)) return;
    wait(true);
    report('');
    try {
      const response = await fetch('/api/change', {method:'POST', headers:{ Authorization:'Bearer '+token,'Content-Type':'application/json' }, body:JSON.stringify(request)});
      if (!response.ok) throw Error('HTTP ' + response.status);
      const body = await response.json();
      if (!body.ok) throw Error(body.error);
      report(request.op === 'validate' ? 'Caddyfile прошёл проверку' : 'Изменения применены');
    } catch (e) { report(String(e)); }
    finally { wait(false); update(v => v+1); refresh(); }
  };
  return <div className="admin-panel">
    <div className="section-line"><h2>{{network:'Внутренние сети',gateway:'Маршруты HTTPS',firewall:'Блокировки входящего TCP'}[page]}</h2>
      <button className="link" onClick={() => update(v=>v+1)}>Обновить</button></div>
    {(pending || result || state.error) && <div role="status" className={'banner '+(state.error || result.startsWith('Error')?'warning':'')}>{pending?'Применение…':state.error || result}</div>}
    <fieldset disabled={disabled || pending}>
      {page==='network' && <>
        <Card title="Создать изолированный bridge">
          <form className="tool-row" onSubmit={e => {e.preventDefault();change({op:'create',name},'Создать внутреннюю сеть '+name+'?');}}>
            <input placeholder="Имя сети" aria-label="Имя сети" required pattern="[a-z0-9\-]{1,28}" value={name} onChange={e=>setName(e.target.value)} />
            <button className="btn primary">Создать сеть</button>
          </form>
          <p className="dim small">Связь действует для текущих экземпляров. После замены контейнер нужно подключить заново.</p>
        </Card>
        <div className="grid cards">{networks.map(net => <Card key={net.name} title={'jetci-link-'+net.name}>
          {names.map(p => {
            const member = net.members.includes('jetci-'+p);
            return <div className="pair" key={p}>{p}
              <button className="btn ghost" onClick={()=>change({op:member?'disconnect':'connect',project:p,name:net.name}, (member?'Отключить ':'Подключить ')+p+' · '+net.name+'?')}>{member?'Отключить':'Подключить'}</button>
            </div>;
          })}
          <button className="link warning" disabled={!!net.members.length} onClick={()=>change({op:'remove',name:net.name},'Удалить пустую сеть '+net.name+'?')}>Удалить сеть</button>
        </Card>)}</div>
      </>}
      {page==='firewall' && <Card title="Правила jetCI · INPUT">
        <p className="dim">Отдельный IPv4 и порт хоста от 1024 до 65535. Порты панели защищены. Пробросы Docker управляются отдельно.</p>
        <form className="tool-row" onSubmit={e => {e.preventDefault();change({op:'block',address:ip,port:+port},'Блокировать '+ip+' → TCP '+port+'?');}}>
          <input required placeholder="IPv4 источника" aria-label="IPv4 источника" value={ip} onChange={e=>setIp(e.target.value)} />
          <input required type="number" min="1024" max="65535" placeholder="Порт" aria-label="TCP порт" value={port} onChange={e=>setPort(e.target.value)} />
          <button className="btn primary" disabled={[7777,8787].includes(+port)}>Блокировать</button>
        </form>
        {config?.blocks.map(([address,port])=><div key={address+port} className="pair"><code>{address} → TCP {port}</code>
          <button className="link" onClick={()=>change({op:'unblock',address,port},'Снять блокировку '+address+' → '+port+'?')}>Снять</button></div>)}
        {config?.blocks.length===0 && <span className="dim">Дополнительных блокировок нет</span>}
      </Card>}
      {page==='gateway' && <>
        <Card title="Проксирование Caddy">
          <form className="tool-row" onSubmit={e => {e.preventDefault();change({op:'route',slug:name,project,seconds},'Применить /preview/'+name+'/ → '+project+' с таймаутом '+seconds+' с?');}}>
            <label>/preview/ <input required pattern="[a-z][a-z0-9\-]{0,30}" placeholder="путь" value={name} onChange={e=>setName(e.target.value)} /></label>
            <select aria-label="Целевое приложение" value={project} onChange={e=>select(e.target.value)}>{names.map(n=><option key={n}>{n}</option>)}</select>
            <label>Таймаут, с <input type="number" min="1" max="120" required value={seconds} onChange={e=>timeout(+e.target.value)} /></label>
            <button className="btn primary">Сохранить маршрут</button>
          </form>
          {config?.routes.map(([slug,p,t])=><div className="pair" key={slug}>
            <a className="link" href={'https://'+location.hostname+'/preview/'+slug+'/'} target="_blank" rel="noreferrer">/preview/{slug}/</a>
            <b>{p} · {t} с</b>
            <button className="link" onClick={()=>{setName(slug);select(p);timeout(t);}}>Изменить</button>
            <button className="link warning" onClick={()=>change({op:'unroute',slug},'Удалить /preview/'+slug+'/?')}>Удалить</button>
          </div>)}
          <div className="controls"><button className="btn ghost" onClick={()=>change({op:'validate'},'Проверить Caddyfile?')}>Проверить</button>{reload}</div>
        </Card>
        <Services token={token} version={version} logs={logs} change={change}/>
      </>}
    </fieldset>
  </div>;
}
