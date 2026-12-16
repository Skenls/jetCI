import { useEffect, useState, type ReactNode } from 'react';

export type Route = 'overview' | 'projects' | 'pipelines' | 'deployments' | 'run' | 'docker' | 'monitor' | 'firewall' | 'network' | 'logs' | 'gateway';

interface NavItem {
  id: Route | 'soon';
  label: string;
  icon: string;
  group: string;
}

const ICONS: Record<string, string> = {
  overview: 'M3 12l9-9 9 9M5 10v10h5v-6h4v6h5V10',
  projects: 'M3 7l9-4 9 4-9 4-9-4zM3 12l9 4 9-4M3 17l9 4 9-4',
  pipelines: 'M5 4v6a4 4 0 004 4h6M5 4a2 2 0 100 .01M19 14a2 2 0 100 .01M19 14v6',
  deployments: 'M12 3c3 2 5 5 5 9l-3 3H10l-3-3c0-4 2-7 5-9zM9 18l-2 3M15 18l2 3M12 9a1.5 1.5 0 100 .01',
  docker: 'M3 12h3V9H3zM7 12h3V9H7zM11 12h3V9h-3zM7 8h3V5H7zM2 14c1 5 5 7 10 7 6 0 9-4 10-9-1 0-2-.5-3-1',
  monitor: 'M3 12h4l3-7 4 14 3-7h4',
  firewall: 'M12 3l8 3v6c0 5-4 8-8 9-4-1-8-4-8-9V6z',
  network: 'M12 5a2 2 0 100 .01M5 19a2 2 0 100 .01M19 19a2 2 0 100 .01M12 7v5M12 12l-6 5M12 12l6 5',
  logs: 'M5 4h14v16H5zM8 9h8M8 13h8M8 17h5',
  settings: 'M12 9a3 3 0 100 6 3 3 0 000-6zM4 12l2-1 .5-2-1-2 2-2 2 1 2-.5 1-2h3l1 2 2 .5 2-1 2 2-1 2 .5 2 2 1v3l-2 1-.5 2 1 2-2 2-2-1-2 .5-1 2h-3l-1-2-2-.5-2 1-2-2 1-2-.5-2-2-1z',
};

const NAV: NavItem[] = [
  { id: 'overview', label: 'Обзор', icon: 'overview', group: 'Платформа' },
  { id: 'projects', label: 'Проекты', icon: 'projects', group: 'Платформа' },
  { id: 'pipelines', label: 'CI Pipelines', icon: 'pipelines', group: 'CI/CD' },
  { id: 'deployments', label: 'Deployments', icon: 'deployments', group: 'CI/CD' },
  { id: 'docker', label: 'Docker Engine', icon: 'docker', group: 'Инфраструктура' },
  { id: 'monitor', label: 'Мониторинг', icon: 'monitor', group: 'Инфраструктура' },
  { id: 'firewall', label: 'Firewall', icon: 'firewall', group: 'Инфраструктура' },
  { id: 'network', label: 'Сети', icon: 'network', group: 'Инфраструктура' },
  { id: 'logs', label: 'Логи', icon: 'logs', group: 'Система' },
  { id: 'gateway', label: 'Caddy и службы', icon: 'settings', group: 'Система' },
  { id: 'soon', label: 'Настройки', icon: 'settings', group: 'Система' },
];

function Icon({ name }: { name: string }) {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <path d={ICONS[name]} />
    </svg>
  );
}

export function Logo({ size = 26 }: { size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} className="logo" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 2c3 2.5 4.5 6 4.5 10v3.5h-9V12C7.5 8 9 4.5 12 2z" />
      <circle cx="12" cy="9.5" r="1.6" />
      <path d="M7.5 12.5L4.5 16v3.5l3-1.5M16.5 12.5l3 3.5v3.5l-3-1.5M10.5 18.5c0 1.5.7 2.7 1.5 3.5.8-.8 1.5-2 1.5-3.5" />
    </svg>
  );
}

export default function Layout({ route, go, children }: { route: Route; go: (r: Route) => void; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [palette, setPalette] = useState(false);
  const [filter, setFilter] = useState('');
  const [toast, setToast] = useState('');

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPalette((p) => !p);
      }
      if (e.key === 'Escape') setPalette(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(''), 2400);
    return () => clearTimeout(id);
  }, [toast]);

  const groups = [...new Set(NAV.map((n) => n.group))];
  const active = route === 'run' ? 'pipelines' : route;

  const pick = (n: NavItem) => {
    if (n.id === 'soon') setToast(`«${n.label}» — раздел в разработке`);
    else go(n.id);
    setOpen(false);
  };

  return (
    <div className={`shell ${collapsed ? 'collapsed' : ''}`}>
      <aside className={`side ${open ? 'open' : ''}`}>
        <div className="brand">
          <Logo />
          <span>
            jet<b>CI</b>
          </span>
        </div>
        <nav>
          {groups.map((g) => (
            <div key={g} className="nav-group">
              <small>{g}</small>
              {NAV.filter((n) => n.group === g).map((n) => (
                <button key={n.label} className={`nav-i ${n.id === active ? 'on' : ''}`} onClick={() => pick(n)} title={n.label}>
                  <Icon name={n.icon} />
                  <span>{n.label}</span>
                </button>
              ))}
            </div>
          ))}
        </nav>
        <button className="collapse" onClick={() => setCollapsed((c) => !c)} aria-label="Свернуть меню">
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <path d={collapsed ? 'M9 6l6 6-6 6' : 'M15 6l-6 6 6 6'} />
          </svg>
        </button>
      </aside>
      {open && <div className="scrim" onClick={() => setOpen(false)} />}

      <div className="main">
        <header className="top">
          <button className="burger" onClick={() => setOpen(true)} aria-label="Меню">
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <path d="M4 7h16M4 12h16M4 17h16" />
            </svg>
          </button>
          <button className="search" onClick={() => setPalette(true)}>
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <circle cx="11" cy="11" r="6" />
              <path d="M20 20l-4-4" />
            </svg>
            <span>Перейти к разделу…</span>
            <kbd>Ctrl K</kbd>
          </button>
          <div className="sel">
            {location.host}
          </div>
          <div className="sel env">{location.search === '?demo' ? 'ДЕМО' : 'jetCI'}</div>
          <button className="icon-btn" onClick={() => go('logs')} aria-label="Журнал операций">
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round">
              <path d="M6 16V11a6 6 0 1112 0v5l2 2H4zM10 21h4" />
            </svg>

          </button>

        </header>
        <main className="page" key={route}>
          {children}
        </main>
      </div>

      {palette && (
        <div className="palette-wrap" onClick={() => setPalette(false)}>
          <div className="palette pop" onClick={(e) => e.stopPropagation()}>
            <input autoFocus placeholder="Перейти к…" value={filter} onChange={e => setFilter(e.target.value)} />
            {NAV.filter((n) => n.id !== 'soon' && n.label.toLowerCase().includes(filter.toLowerCase())).map((n) => (
              <button
                key={n.label}
                onClick={() => {
                  pick(n);
                  setFilter('');
                  setPalette(false);
                }}
              >
                <Icon name={n.icon} />
                {n.label}
              </button>
            ))}
          </div>
        </div>
      )}
      {toast && <div className="toast pop">{toast}</div>}
    </div>
  );
}
