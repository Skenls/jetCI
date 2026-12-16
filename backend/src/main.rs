mod agent;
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

#[derive(Default, Serialize, Deserialize)]
#[serde(default)]
struct History {
    candidate: Option<String>,
    previous: Option<String>,
    events: VecDeque<String>,
    revision: Option<String>,
    seen: Option<String>,
    deployed: Option<String>,
}
#[derive(Default, Serialize)]
struct Dashboard {
    history: History,
    stage: String,
    sync_error: Option<String>,
    #[serde(skip)]
    cancel: Option<oneshot::Sender<()>>,
}
#[derive(Default)]
struct Data {
    hostsnapshot: agent::Snapshot,
    updated: u64,
    dashboards: BTreeMap<String, Dashboard>,
    writable: bool,
    busy: Option<(String, Action)>,
    loads: VecDeque<f64>,
    samples: VecDeque<agent::Sample>,
}
struct Server {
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
        let stage = |s: &str| self.update(p, |d| d.stage = s.into());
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
            if data.busy.is_some() {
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
            d.stage = "Принято".into();
            data.busy = Some((name.clone(), action));
        }
        let app = self.clone();
        tokio::spawn(async move {
            let started = now();
            let p = &app.projects[&name];
            let result = app.execute(p, action, expected.as_deref(), receiver).await;
            let mut data = app.data.lock().unwrap();
            let d = data.dashboards.get_mut(&name).unwrap();
            d.cancel = None;
            let outcome = match result {
                Ok(()) => "готово".into(),
                Err(e) => format!("{} · ошибка · {e}", d.stage),
            };
            let end = now();
            let source = if expected.is_some() { "Git" } else { "API" };
            let revision = if action == Action::Build {
                d.history
                    .revision
                    .as_ref()
                    .or(expected.as_ref())
                    .map(|s| s.chars().take(10).collect::<String>())
                    .unwrap_or_default()
            } else {
                String::new()
            };
            let event = format!(
                "{end} {action:?} {revision} · {source} · {} с · {outcome}",
                end.saturating_sub(started)
            );
            eprintln!("{name} {event}");
            d.history.events.push_front(event);
            d.history.events.truncate(100);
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
        "projects":app.projects,"project":name,"configured":!p.repo.is_empty(),
        "writable":operator && data.writable,"updated":data.updated,"host":data.hostsnapshot,"loads":data.loads,"samples":data.samples,
        "busy":data.busy.as_ref().map(|b|b.1),"owner":data.busy.as_ref().map(|b|&b.0),
        "cancelable":d.cancel.is_some(),"stage":d.stage,"history":d.history,"sync_error":d.sync_error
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
        auth,
        viewer,
        projects,
        data: Mutex::new(data),
    });
    let monitor = app.clone();
    tokio::spawn(async move {
        let mut cpu = agent::Cpu::default();
        loop {
            let host = agent::snapshot(&mut cpu).await;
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
                d.hostsnapshot = host;
                d.updated = time;
            }
            tokio::time::sleep(Duration::from_secs(10)).await;
        }
    });
    let router = Router::new()
        .route("/api/status", get(status))
        .route("/api/actions/{action}", post(run))
        .fallback_service(ServeDir::new("frontend/dist"))
        .with_state(app.clone());
    let listener = tokio::net::TcpListener::bind("127.0.0.1:8787").await?;
    tokio::spawn(watch(app));
    axum::serve(listener, router).await
}
