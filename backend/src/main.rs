mod agent;

use axum::{
    Json, Router,
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
    routing::{get, post},
};
use serde::{Deserialize, Serialize};
use std::{
    collections::VecDeque,
    env, fs,
    sync::{Arc, Mutex},
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tower_http::services::ServeDir;

#[derive(Clone, Copy, Serialize, Deserialize, Debug, PartialEq)]
#[serde(rename_all = "lowercase")]
enum Action {
    Build,
    Deploy,
    Rollback,
    Restart,
    Reload,
}

#[derive(Default, Serialize, Deserialize)]
struct History {
    candidate: Option<String>,
    previous: Option<String>,
    events: VecDeque<String>,
}
#[derive(Default, Serialize)]
struct Dashboard {
    history: History,
    busy: Option<Action>,
    stage: String,
    updated: u64,
    host: agent::Snapshot,
    writable: bool,
    configured: bool,
}
struct Server {
    auth: String,
    repo: String,
    data: Mutex<Dashboard>,
}
type App = Arc<Server>;
fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_secs()
}
impl Server {
    fn check(&self, h: &HeaderMap) -> Result<(), StatusCode> {
        if h.get("authorization")
            .is_some_and(|v| v.as_bytes() == self.auth.as_bytes())
        {
            Ok(())
        } else {
            Err(StatusCode::UNAUTHORIZED)
        }
    }
    fn stage(&self, s: &str) {
        self.data.lock().unwrap().stage = s.into();
    }
    async fn execute(&self, action: Action) -> agent::Result<()> {
        let stage = |s: &str| self.stage(s);
        match action {
            Action::Build => {
                let image = agent::build(&self.repo, stage).await?;
                self.data.lock().unwrap().history.candidate = Some(image);
            }
            Action::Deploy | Action::Rollback => {
                let image = {
                    let d = self.data.lock().unwrap();
                    if action == Action::Deploy {
                        d.history.candidate.clone()
                    } else {
                        d.history.previous.clone()
                    }
                }
                .ok_or("нет образа")?;
                let previous = agent::deploy(&image, stage).await?;
                self.data.lock().unwrap().history.previous = previous;
            }
            Action::Restart => agent::restart().await?,
            Action::Reload => agent::reload().await?,
        }
        Ok(())
    }
}
async fn status(
    State(app): State<App>,
    headers: HeaderMap,
) -> Result<Json<serde_json::Value>, StatusCode> {
    app.check(&headers)?;
    Ok(Json(
        serde_json::to_value(&*app.data.lock().unwrap()).unwrap(),
    ))
}
async fn run(
    State(app): State<App>,
    headers: HeaderMap,
    Path(action): Path<Action>,
) -> Result<StatusCode, StatusCode> {
    app.check(&headers)?;
    {
        let mut d = app.data.lock().unwrap();
        if !d.writable {
            return Err(StatusCode::FORBIDDEN);
        }
        if d.busy.is_some() {
            return Err(StatusCode::CONFLICT);
        }
        if (action == Action::Build && !d.configured)
            || (action == Action::Deploy && d.history.candidate.is_none())
            || (action == Action::Rollback && d.history.previous.is_none())
        {
            return Err(StatusCode::PRECONDITION_FAILED);
        }
        fs::File::create_new(".jetci/in-progress").map_err(|_| StatusCode::SERVICE_UNAVAILABLE)?;
        if action == Action::Build {
            d.history.candidate = None
        }
        d.busy = Some(action);
        d.stage = "Принято".into();
    }
    tokio::spawn(async move {
        let result = app.execute(action).await;
        let mut d = app.data.lock().unwrap();
        let outcome = match result {
            Ok(()) => "готово".into(),
            Err(e) => format!("{} · ошибка · {e}", d.stage),
        };
        let event = format!("{} {action:?} · {outcome}", now());
        eprintln!("{event}");
        d.history.events.push_front(event);
        d.history.events.truncate(100);
        d.stage = outcome;
        if fs::write(
            ".jetci/history.tmp",
            serde_json::to_vec(&d.history).unwrap(),
        )
        .and_then(|_| fs::rename(".jetci/history.tmp", ".jetci/history.json"))
        .and_then(|_| fs::remove_file(".jetci/in-progress"))
        .is_err()
        {
            d.stage
                .push_str(" · журнал не записан, управление отключено");
            d.writable = false;
        }
        d.busy = None;
    });
    Ok(StatusCode::ACCEPTED)
}
#[tokio::main(flavor = "current_thread")]
async fn main() -> std::io::Result<()> {
    let token = env::var("JETCI_TOKEN").expect("JETCI_TOKEN required");
    assert!(
        token.len() >= 32 && token.bytes().all(|b| b.is_ascii_graphic()),
        "invalid token"
    );
    let repo = env::var("JETCI_REPO").unwrap_or_default();
    fs::create_dir_all(".jetci")?;
    let history = match fs::read(".jetci/history.json") {
        Ok(bytes) => serde_json::from_slice(&bytes)?,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => History::default(),
        Err(e) => return Err(e),
    };
    let mut data = Dashboard {
        history,
        writable: env::var("JETCI_WRITE").as_deref() == Ok("1"),
        configured: !repo.is_empty(),
        ..Default::default()
    };
    if std::path::Path::new(".jetci/in-progress").try_exists()? {
        data.writable = false;
        data.stage = "Операция прервана. Проверьте Docker и журнал перед разблокировкой".into();
    }
    let app = Arc::new(Server {
        auth: format!("Bearer {token}"),
        repo,
        data: Mutex::new(data),
    });
    let monitor = app.clone();
    tokio::spawn(async move {
        loop {
            let host = agent::snapshot().await;
            {
                let mut d = monitor.data.lock().unwrap();
                d.host = host;
                d.updated = now();
            }
            tokio::time::sleep(Duration::from_secs(10)).await;
        }
    });
    let router = Router::new()
        .route("/api/status", get(status))
        .route("/api/actions/{action}", post(run))
        .fallback_service(ServeDir::new("frontend/dist"))
        .with_state(app);
    axum::serve(
        tokio::net::TcpListener::bind("127.0.0.1:8787").await?,
        router,
    )
    .await
}
