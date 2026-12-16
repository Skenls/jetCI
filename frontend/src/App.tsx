import { useState } from 'react';
import Starfield from './components/Starfield';
import Layout, { type Route } from './components/Layout';
import Overview from './pages/Overview';
import Projects from './pages/Projects';
import Pipelines from './pages/Pipelines';
import Run from './pages/Run';
import Deployments from './pages/Deployments';

const ROUTES: Route[] = ['overview', 'projects', 'pipelines', 'deployments', 'run'];

const initial = (): Route => {
  const h = location.hash.slice(1) as Route;
  return ROUTES.includes(h) ? h : 'overview';
};

export default function App() {
  const [route, setRoute] = useState<Route>(initial);

  const go = (r: Route) => {
    location.hash = r;
    setRoute(r);
    window.scrollTo({ top: 0 });
  };

  return (
    <>
      <Starfield />
      <Layout route={route} go={go}>
        {route === 'overview' && <Overview go={go} />}
        {route === 'projects' && <Projects />}
        {route === 'pipelines' && <Pipelines go={go} />}
        {route === 'run' && <Run go={go} />}
        {route === 'deployments' && <Deployments />}
      </Layout>
    </>
  );
}
