mod agent;
mod ops;
mod project;
use axum::{
    Json, Router,
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode},
    routing::{get, post},
};
use project::Project;
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, VecDeque},
    env, fs,
    sync::{Arc, Mutex},
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tokio::sync::oneshot;
use tower_http::services::ServeDir;

#[derive(Clone, Copy, Serialize, Deserialize, Debug, PartialEq)]
#[serde(rename_all = "lowercase")]
enum Action {
    Build,
    Deploy,
    Rollback,
    Restart,
    Reload,
    Start,
    Stop,
    Cancel,
}

#[derive(Serialize, Deserialize)]
struct Run {
    action: Action,
    source: String,
    started: u64,
    finished: u64,
    image: Option<String>,
    revision: Option<String>,
    result: String,
    steps: Vec<(String, u64)>,
}

#[derive(Default, Serialize, Deserialize)]
#[serde(default)]
struct History {
    candidate: Option<String>,
    previous: Option<String>,
    events: VecDeque<String>,
    runs: VecDeque<Run>,
    revision: Option<String>,
    seen: Option<String>,
    deployed: Option<String>,
}
#[derive(Default, Serialize)]
struct Dashboard {
    history: History,
    stage: String,
    steps: Vec<(String, u64)>,
    started: u64,
    sync_error: Option<String>,
    #[serde(skip)]
    cancel: Option<oneshot::Sender<()>>,
}
impl Dashboard {
    fn finish(&mut self, action: Action, automatic: bool, outcome: String) {
        let end = now();
        let source = if automatic { "Git" } else { "API" };
        let revision = if matches!(action, Action::Build | Action::Deploy) {
            self.history.revision.clone()
        } else {
            None
        };
        let image = match action {
            Action::Build | Action::Deploy => self.history.candidate.clone(),
            Action::Rollback if outcome == "готово" => self.history.deployed.clone(),
            Action::Rollback => self.history.previous.clone(),
            _ => None,
        };
        let sha = revision
            .as_deref()
            .unwrap_or("")
            .chars()
            .take(10)
            .collect::<String>();
        self.history.events.push_front(format!(
            "{end} {action:?} {sha} · {source} · {} с · {outcome}",
            end.saturating_sub(self.started)
        ));
        self.history.events.truncate(100);
        self.history.runs.push_front(Run {
            action,
            source: source.into(),
            started: self.started,
            finished: end,
            image,
            revision,
            result: outcome,
            steps: std::mem::take(&mut self.steps),
        });
        self.history.runs.truncate(100);
    }
}
#[derive(Default)]
struct Data {
    admin: bool,
    docker_epoch: u64,
    hostsnapshot: agent::Snapshot,
    updated: u64,
    dashboards: BTreeMap<String, Dashboard>,
    writable: bool,
    busy: Option<(String, Action)>,
    loads: VecDeque<f64>,
    samples: VecDeque<agent::Sample>,
}
struct Server {
    readers: tokio::sync::Semaphore,
    auth: String,
    viewer: Option<String>,
    projects: BTreeMap<String, Project>,
    data: Mutex<Data>,
}
type App = Arc<Server>;
fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_secs()
}
impl Server {
    fn operator(&self, h: &HeaderMap) -> Result<bool, StatusCode> {
        let auth = h.get("authorization").ok_or(StatusCode::UNAUTHORIZED)?;
        if auth.as_bytes() == self.auth.as_bytes() {
            Ok(true)
        } else if self
            .viewer
            .as_ref()
            .is_some_and(|s| auth.as_bytes() == s.as_bytes())
        {
            Ok(false)
        } else {
            Err(StatusCode::UNAUTHORIZED)
        }
    }
    fn update<T>(&self, p: &Project, f: impl FnOnce(&mut Dashboard) -> T) -> T {
        f(self
            .data
            .lock()
            .unwrap()
            .dashboards
            .get_mut(&p.name)
            .unwrap())
    }
    async fn execute(
        &self,
        p: &Project,
        action: Action,
        expected: Option<&str>,
        cancel: oneshot::Receiver<()>,
    ) -> agent::Result<()> {
        let stage = |s: &str| {
            self.update(p, |d| {
                d.stage = s.into();
                d.steps.push((s.into(), now()));
            })
        };
        match action {
            Action::Build => {
                let (image, sha) = tokio::select! {
                    biased;
                    _=cancel=>return Err("сборка отменена"),
                    result=agent::build(p,expected,stage)=>result?,
                };
                self.update(p, |d| {
                    d.cancel = None;
                    d.history.seen = Some(sha.clone());
                    d.history.revision = Some(sha);
                    d.history.candidate = Some(image.clone());
                });
                if expected.is_some() && p.auto_deploy {
                    if let Some(id) = agent::active(p).await?
                        && agent::docker(&["inspect", "--format", "{{.State.Status}}", &id]).await?
                            != "running"
                    {
                        stage("CD пропущен · контейнер остановлен");
                        return Ok(());
                    }
                    self.update(p, |d| {
                        d.finish(Action::Build, true, "готово".into());
                        d.started = now();
                    });
                    self.data.lock().unwrap().busy = Some((p.name.clone(), Action::Deploy));
                    stage("Автоматический деплой");
                    self.deploy(p, image, stage).await?;
                }
            }
            Action::Deploy | Action::Rollback => {
                let image = self
                    .update(p, |d| {
                        if action == Action::Deploy {
                            d.history.candidate.clone()
                        } else {
                            d.history.previous.clone()
                        }
                    })
                    .ok_or("нет образа")?;
                self.deploy(p, image, stage).await?;
            }
            Action::Restart => agent::restart(p).await?,
            Action::Start | Action::Stop => agent::power(p, action == Action::Start).await?,
            Action::Reload => agent::reload().await?,
            Action::Cancel => unreachable!(),
        }
        Ok(())
    }
    async fn deploy(&self, p: &Project, image: String, stage: impl Fn(&str)) -> agent::Result<()> {
        let previous = agent::deploy(p, &image, stage).await?;
        self.update(p, |d| {
            d.history.previous = previous;
            d.history.deployed = Some(image);
        });
        Ok(())
    }
    fn launch(
        self: &Arc<Self>,
        name: String,
        action: Action,
        expected: Option<String>,
    ) -> Result<StatusCode, StatusCode> {
        let p = self.projects.get(&name).ok_or(StatusCode::NOT_FOUND)?;
        let (sender, receiver) = oneshot::channel();
        {
            let mut data = self.data.lock().unwrap();
            if !data.writable {
                return Err(StatusCode::FORBIDDEN);
            }
            if action == Action::Cancel {
                let cancel = data
                    .dashboards
                    .get_mut(&name)
                    .unwrap()
                    .cancel
                    .take()
                    .ok_or(StatusCode::CONFLICT)?;
                cancel.send(()).map_err(|_| StatusCode::CONFLICT)?;
                return Ok(StatusCode::ACCEPTED);
            }
            if data.busy.is_some() || data.admin {
                return Err(StatusCode::CONFLICT);
            }
            let d = data.dashboards.get_mut(&name).unwrap();
            if (action == Action::Build && p.repo.is_empty())
                || (action == Action::Deploy && d.history.candidate.is_none())
                || (action == Action::Rollback && d.history.previous.is_none())
            {
                return Err(StatusCode::PRECONDITION_FAILED);
            }
            if expected.is_some() && d.history.seen == expected {
                return Ok(StatusCode::NO_CONTENT);
            }
            fs::File::create_new(".jetci/in-progress")
                .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)?;
            if action == Action::Build {
                d.history.candidate = None;
                d.history.revision = None;
                if expected.is_some() {
                    d.history.seen = expected.clone();
                }
                d.cancel = Some(sender);
            }
            d.started = now();
            d.stage = "Принято".into();
            data.busy = Some((name.clone(), action));
        }
        let app = self.clone();
        tokio::spawn(async move {
            let p = &app.projects[&name];
            let result = app.execute(p, action, expected.as_deref(), receiver).await;
            let containers = agent::containers().await;
            let mut data = app.data.lock().unwrap();
            data.docker_epoch += 1;
            data.hostsnapshot.docker = containers;
            let final_action = data.busy.as_ref().unwrap().1;
            let d = data.dashboards.get_mut(&name).unwrap();
            d.cancel = None;
            let outcome = match result {
                Ok(()) => "готово".into(),
                Err(e) => format!("{} · ошибка · {e}", d.stage),
            };
            d.finish(final_action, expected.is_some(), outcome.clone());
            eprintln!("{name} {}", d.history.events[0]);
            d.stage = outcome;
            if fs::write(
                ".jetci/history.tmp",
                serde_json::to_vec(&d.history).unwrap(),
            )
            .and_then(|_| fs::rename(".jetci/history.tmp", p.history_file()))
            .and_then(|_| fs::remove_file(".jetci/in-progress"))
            .is_err()
            {
                d.stage
                    .push_str(" · журнал не записан, управление отключено");
                data.writable = false;
            }
            data.busy = None;
        });
        Ok(StatusCode::ACCEPTED)
    }
}
#[derive(Deserialize)]
struct Selection {
    project: Option<String>,
}
impl Selection {
    fn name(self) -> String {
        self.project.unwrap_or_else(|| "app".into())
    }
}
async fn status(
    State(app): State<App>,
    headers: HeaderMap,
    Query(query): Query<Selection>,
) -> Result<Json<serde_json::Value>, StatusCode> {
    let operator = app.operator(&headers)?;
    let name = query.name();
    let p = app.projects.get(&name).ok_or(StatusCode::NOT_FOUND)?;
    let data = app.data.lock().unwrap();
    let d = &data.dashboards[&name];
    Ok(Json(serde_json::json!({
        "operator":operator,"admin":data.admin,"projects":app.projects,"project":name,"configured":!p.repo.is_empty(),
        "writable":operator && data.writable,"updated":data.updated,"host":data.hostsnapshot,"loads":data.loads,"samples":data.samples,
        "busy":data.busy.as_ref().map(|b|b.1),"owner":data.busy.as_ref().map(|b|&b.0),
        "steps":d.steps,"cancelable":d.cancel.is_some(),"stage":d.stage,"history":d.history,"sync_error":d.sync_error
    })))
}
async fn run(
    State(app): State<App>,
    headers: HeaderMap,
    Path(action): Path<Action>,
    Query(query): Query<Selection>,
) -> Result<StatusCode, StatusCode> {
    if !app.operator(&headers)? {
        return Err(StatusCode::FORBIDDEN);
    }
    app.launch(query.name(), action, None)
}
async fn watch(app: App) {
    loop {
        for p in app.projects.values().filter(|p| p.auto) {
            {
                let d = app.data.lock().unwrap();
                if !d.writable || d.busy.is_some() {
                    break;
                }
            }
            let result = agent::head(p).await;
            app.update(p, |d| {
                d.sync_error = result.as_ref().err().map(|e| e.to_string())
            });
            if let Ok(sha) = result {
                let _ = app.launch(p.name.clone(), Action::Build, Some(sha));
            }
        }
        tokio::time::sleep(Duration::from_secs(60)).await;
    }
}
fn bearer(token: String) -> String {
    assert!(
        token.len() >= 32 && token.bytes().all(|b| b.is_ascii_graphic()),
        "invalid token"
    );
    format!("Bearer {token}")
}
#[tokio::main(flavor = "current_thread")]
async fn main() -> std::io::Result<()> {
    let auth = bearer(env::var("JETCI_TOKEN").expect("JETCI_TOKEN required"));
    let viewer = env::var("JETCI_VIEWER_TOKEN").ok().map(bearer);
    assert!(viewer.as_ref() != Some(&auth), "duplicate tokens");
    let projects = project::load()?;
    fs::create_dir_all(".jetci")?;
    let interrupted = std::path::Path::new(".jetci/in-progress").try_exists()?;
    let mut data = Data {
        writable: !interrupted && env::var("JETCI_WRITE").as_deref() == Ok("1"),
        ..Default::default()
    };
    for p in projects.values() {
        let history = match fs::read(p.history_file()) {
            Ok(bytes) => serde_json::from_slice(&bytes)?,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => History::default(),
            Err(e) => return Err(e),
        };
        let mut d = Dashboard {
            history,
            ..Default::default()
        };
        if interrupted {
            d.stage = "Операция прервана. Проверьте Docker и журнал перед разблокировкой".into();
        }
        data.dashboards.insert(p.name.clone(), d);
    }
    let app = Arc::new(Server {
        readers: tokio::sync::Semaphore::new(3),
        auth,
        viewer,
        projects,
        data: Mutex::new(data),
    });
    let monitor = app.clone();
    tokio::spawn(async move {
        let mut cpu = agent::Cpu::default();
        loop {
            let epoch = monitor.data.lock().unwrap().docker_epoch;
            let mut host = agent::snapshot(&mut cpu).await;
            {
                let mut d = monitor.data.lock().unwrap();
                if let Some(load) = host
                    .load
                    .split_whitespace()
                    .next()
                    .and_then(|s| s.parse().ok())
                {
                    d.loads.push_back(load);
                    if d.loads.len() > 90 {
                        d.loads.pop_front();
                    }
                }
                let time = now();
                let sample = host.sample(&d.hostsnapshot, time, d.updated);
                d.samples.push_back(sample);
                if d.samples.len() > 90 {
                    d.samples.pop_front();
                }
                if epoch != d.docker_epoch {
                    host.docker.clone_from(&d.hostsnapshot.docker);
                }
                d.hostsnapshot = host;
                d.updated = time;
            }
            tokio::time::sleep(Duration::from_secs(10)).await;
        }
    });
    let router = Router::new()
        .route("/api/inspect", get(ops::inspect))
        .route(
            "/api/change",
            post(ops::change).layer(axum::extract::DefaultBodyLimit::max(1024)),
        )
        .route("/api/status", get(status))
        .route("/api/actions/{action}", post(run))
        .fallback_service(ServeDir::new("frontend/dist"))
        .with_state(app.clone());
    let listener = tokio::net::TcpListener::bind("127.0.0.1:8787").await?;
    tokio::spawn(watch(app));
    axum::serve(listener, router).await
}
