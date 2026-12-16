import { Badge, Card } from '../components/ui';
import { projects } from '../data';

export default function Projects() {
  return (
    <>
      <div className="page-h rise">
        <div>
          <h1>Проекты</h1>
          <p>Контейнеры, домены, пайплайны и политики в одном месте</p>
        </div>
        <button className="btn primary">＋ Новый проект</button>
      </div>

      <div className="grid cards">
        {projects.map((p, i) => (
          <Card key={p.name} delay={60 + i * 70} className="project">
            <div className="p-top">
              <div className="planet" style={{ ['--h' as string]: `${(i * 70 + 250) % 360}` }} />
              <div>
                <h3>{p.name}</h3>
                <span className="mono dim small">{p.repo}</span>
              </div>
              <Badge status={p.status} />
            </div>
            <dl>
              <div>
                <dt>Версия</dt>
                <dd className="mono">{p.version}</dd>
              </div>
              <div>
                <dt>Контейнеры</dt>
                <dd>
                  {p.containers[0]}/{p.containers[1]}
                </dd>
              </div>
              <div>
                <dt>CPU</dt>
                <dd>{p.cpu}%</dd>
              </div>
              <div>
                <dt>RAM</dt>
                <dd>{p.ram} MB</dd>
              </div>
            </dl>
            <div className="p-foot mono">{p.domain}</div>
          </Card>
        ))}
      </div>
    </>
  );
}
