import { useEffect, useState } from 'react';
import Console from './pages/Console';
import Starfield from './components/Starfield';
import Layout, { type Route } from './components/Layout';
import Overview from './pages/Overview';
import Projects from './pages/Projects';
import Pipelines from './pages/Pipelines';
import Run from './pages/Run';
import Deployments from './pages/Deployments';

const ROUTES: Route[] = ['overview', 'projects', 'pipelines', 'deployments', 'run', 'docker', 'monitor', 'firewall', 'network', 'logs', 'gateway'];

const initial = (): Route => {
  const h = location.hash.slice(1) as Route;
  return ROUTES.includes(h) ? h : 'overview';
};

export default function App() {
  const [route, setRoute] = useState<Route>(initial);

  useEffect(() => {
    const sync = () => setRoute(initial());
    window.addEventListener('hashchange', sync);
    return () => window.removeEventListener('hashchange', sync);
  }, []);

  const go = (r: Route) => {
    location.hash = r;
    setRoute(r);
    window.scrollTo({ top: 0 });
  };

  if (location.search !== '?demo') {
    return <><Starfield /><Console route={route} go={go} /></>;
  }

  return (
    <>
      <Starfield />
      <Layout route={route} go={go}>
        <p>Демонстрационные данные · <a href="/">Открыть сервер</a></p>
        {ROUTES.indexOf(route) >= 5 && <p>Инфраструктура доступна в режиме сервера</p>}
        {route === 'overview' && <Overview go={go} />}
        {route === 'projects' && <Projects />}
        {route === 'pipelines' && <Pipelines go={go} />}
        {route === 'run' && <Run go={go} />}
        {route === 'deployments' && <Deployments />}
      </Layout>
    </>
  );
}
