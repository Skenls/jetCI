export type Status = 'success' | 'running' | 'failed' | 'queued' | 'pending';

export interface Pipeline {
  id: string;
  project: string;
  branch: string;
  commit: string;
  message: string;
  status: Status;
  author: string;
  started: string;
  duration: string;
}

export interface Stage {
  id: string;
  name: string;
  status: Status;
  duration: string;
  deps: string[];
  col: number;
  row: number;
}

export interface Deployment {
  version: string;
  project: string;
  env: 'production' | 'staging' | 'development';
  state: string;
  health: 'healthy' | 'rolled back' | 'ok' | 'deploying';
  when: string;
}

export interface Project {
  name: string;
  repo: string;
  version: string;
  containers: [number, number];
  domain: string;
  cpu: number;
  ram: number;
  status: Status;
}

export const pipelines: Pipeline[] = [
  { id: '#2481', project: 'nebula-api', branch: 'main', commit: 'a3f9c21', message: 'feat: add rate limiter', status: 'running', author: 'orion', started: '2 мин назад', duration: '01:48' },
  { id: '#2480', project: 'pulsar-web', branch: 'main', commit: '7be04d9', message: 'fix: hydration mismatch', status: 'success', author: 'vega', started: '14 мин назад', duration: '03:12' },
  { id: '#2479', project: 'nebula-api', branch: 'feat/queue', commit: 'c11d8e0', message: 'wip: job queue', status: 'failed', author: 'lyra', started: '41 мин назад', duration: '02:07' },
  { id: '#2478', project: 'quasar-worker', branch: 'main', commit: '90ab3f7', message: 'chore: bump deps', status: 'success', author: 'orion', started: '1 ч назад', duration: '04:30' },
  { id: '#2477', project: 'pulsar-web', branch: 'release/1.4', commit: 'e52c6a1', message: 'release: v1.4.2', status: 'success', author: 'vega', started: '2 ч назад', duration: '05:02' },
  { id: '#2476', project: 'comet-docs', branch: 'main', commit: '3d7f102', message: 'docs: update guide', status: 'queued', author: 'altair', started: 'в очереди', duration: '—' },
  { id: '#2475', project: 'quasar-worker', branch: 'fix/oom', commit: 'f8a91bb', message: 'fix: memory leak', status: 'success', author: 'lyra', started: '3 ч назад', duration: '03:44' },
];

export const stages: Stage[] = [
  { id: 'clone', name: 'Git Clone', status: 'success', duration: '0:04', deps: [], col: 0, row: 1 },
  { id: 'deps', name: 'Dependencies', status: 'success', duration: '0:21', deps: ['clone'], col: 1, row: 1 },
  { id: 'lint', name: 'Lint', status: 'success', duration: '0:09', deps: ['deps'], col: 2, row: 0 },
  { id: 'tests', name: 'Tests', status: 'success', duration: '0:38', deps: ['deps'], col: 2, row: 2 },
  { id: 'build', name: 'Docker Build', status: 'running', duration: '0:36', deps: ['lint', 'tests'], col: 3, row: 1 },
  { id: 'scan', name: 'Security Scan', status: 'pending', duration: '—', deps: ['build'], col: 4, row: 1 },
  { id: 'push', name: 'Registry Push', status: 'pending', duration: '—', deps: ['scan'], col: 5, row: 1 },
];

export const logLines: { t: string; src: string; msg: string; lvl?: 'ok' | 'warn' | 'err' }[] = [
  { t: '10:42:01', src: 'GIT', msg: 'Cloning github.com/jetci/nebula-api @ a3f9c21' },
  { t: '10:42:05', src: 'NPM', msg: 'added 412 packages in 18s' },
  { t: '10:42:14', src: 'LINT', msg: 'eslint: 0 errors, 0 warnings', lvl: 'ok' },
  { t: '10:42:26', src: 'TEST', msg: '148 passed, 0 failed (38.2s)', lvl: 'ok' },
  { t: '10:42:27', src: 'BUILD', msg: 'BuildKit: loading build context (2.1MB)' },
  { t: '10:42:29', src: 'BUILD', msg: '[1/6] FROM node:22-alpine — cached', lvl: 'ok' },
  { t: '10:42:31', src: 'BUILD', msg: '[2/6] COPY package*.json ./' },
  { t: '10:42:35', src: 'BUILD', msg: '[3/6] RUN npm ci --omit=dev' },
  { t: '10:42:49', src: 'BUILD', msg: 'deprecated: node-domexception@1.0.0', lvl: 'warn' },
  { t: '10:42:58', src: 'BUILD', msg: '[4/6] COPY . .' },
  { t: '10:43:04', src: 'BUILD', msg: '[5/6] RUN npm run build' },
  { t: '10:43:19', src: 'BUILD', msg: '[6/6] exporting layers to registry cache' },
  { t: '10:43:24', src: 'SCAN', msg: 'Trivy: scanning image nebula-api:a3f9c21' },
  { t: '10:43:31', src: 'SCAN', msg: '0 critical, 2 medium vulnerabilities', lvl: 'warn' },
  { t: '10:43:33', src: 'PUSH', msg: 'pushed registry.local/nebula-api:a3f9c21', lvl: 'ok' },
  { t: '10:43:34', src: 'CD', msg: 'trigger deployment → staging', lvl: 'ok' },
];

export const deployments: Deployment[] = [
  { version: 'v1.4.2', project: 'pulsar-web', env: 'production', state: 'Current', health: 'healthy', when: '2 ч назад' },
  { version: 'v2.9.0', project: 'nebula-api', env: 'staging', state: 'Current', health: 'deploying', when: 'сейчас' },
  { version: 'v1.4.1', project: 'pulsar-web', env: 'production', state: 'Previous', health: 'ok', when: 'вчера' },
  { version: 'v1.4.0', project: 'pulsar-web', env: 'production', state: 'Failed health check', health: 'rolled back', when: '2 дня назад' },
  { version: 'v0.8.3', project: 'quasar-worker', env: 'development', state: 'Current', health: 'healthy', when: '3 дня назад' },
  { version: 'v1.3.9', project: 'pulsar-web', env: 'production', state: 'Archived', health: 'ok', when: '5 дней назад' },
];

export const projects: Project[] = [
  { name: 'nebula-api', repo: 'jetci/nebula-api', version: 'v2.9.0', containers: [4, 4], domain: 'api.nebula.dev', cpu: 18, ram: 612, status: 'running' },
  { name: 'pulsar-web', repo: 'jetci/pulsar-web', version: 'v1.4.2', containers: [2, 2], domain: 'app.pulsar.dev', cpu: 6, ram: 214, status: 'success' },
  { name: 'quasar-worker', repo: 'jetci/quasar-worker', version: 'v0.8.3', containers: [2, 3], domain: '—', cpu: 31, ram: 940, status: 'failed' },
  { name: 'comet-docs', repo: 'jetci/comet-docs', version: 'v3.1.0', containers: [1, 1], domain: 'docs.comet.dev', cpu: 1, ram: 64, status: 'success' },
];

export const containers = [
  { name: 'caddy-gateway', cpu: 0.8, ram: 42 },
  { name: 'backend', cpu: 8.2, ram: 412 },
  { name: 'postgres', cpu: 4.1, ram: 620 },
  { name: 'frontend', cpu: 2.4, ram: 128 },
  { name: 'worker', cpu: 0, ram: 0 },
];

export const events = [
  { t: '10:43', text: 'Пайплайн #2481 запущен', kind: 'info' },
  { t: '10:31', text: 'Деплой pulsar-web v1.4.2 — healthy', kind: 'ok' },
  { t: '10:12', text: 'Пайплайн #2479 завершился с ошибкой', kind: 'err' },
  { t: '09:58', text: 'SSL old.example.com истекает через 7 дней', kind: 'warn' },
  { t: '09:40', text: 'Caddy: конфигурация обновлена', kind: 'info' },
];
