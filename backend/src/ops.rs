use crate::{
    App, Project,
    agent::{self, Result, command, docker},
};
use axum::{
    Json,
    extract::{Query, State},
    http::{HeaderMap, StatusCode},
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::net::Ipv4Addr;

const HELPER: &str = "/opt/jetci/host";
const LABEL: &str = "jetci.extra=true";

#[derive(Serialize, Deserialize, Debug)]
#[serde(tag = "op", rename_all = "lowercase", deny_unknown_fields)]
pub enum Change {
    Create {
        name: String,
    },
    Remove {
        name: String,
    },
    Connect {
        name: String,
        project: String,
    },
    Disconnect {
        name: String,
        project: String,
    },
    Block {
        address: Ipv4Addr,
        port: u16,
    },
    Unblock {
        address: Ipv4Addr,
        port: u16,
    },
    Route {
        slug: String,
        project: String,
        seconds: u8,
    },
    Unroute {
        slug: String,
    },
    Validate {},
    Weight {
        unit: String,
        weight: u8,
    },
}
fn network(name: &str) -> Result<String> {
    if name.is_empty()
        || name.len() > 28
        || !name
            .bytes()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-')
    {
        return Err("недопустимое имя сети");
    }
    Ok(format!("jetci-link-{name}"))
}
async fn network_info(name: &str) -> Result<(String, String)> {
    let value = docker(&[
        "network",
        "inspect",
        "--format",
        r#"{{index .Labels "jetci.extra"}} {{.Id}} {{range .Containers}}{{.Name}} {{end}}"#,
        name,
    ])
    .await?;
    let mut fields = value.split_whitespace();
    if fields.next() != Some("true") {
        return Err("сеть не принадлежит jetCI");
    }
    Ok((
        fields.next().ok_or("нет ID сети")?.into(),
        fields.collect::<Vec<_>>().join(" "),
    ))
}
async fn helper(value: Value) -> Result<String> {
    command("sudo", &["-n", HELPER, &value.to_string()], 40).await
}
impl Change {
    pub async fn apply(&self, app: &App) -> Result<()> {
        use Change::*;
        match self {
            Create { name } => {
                let name = network(name)?;
                docker(&[
                    "network",
                    "create",
                    "--internal",
                    "--driver",
                    "bridge",
                    "--label",
                    LABEL,
                    &name,
                ])
                .await?;
            }
            Remove { name } => {
                let (id, members) = network_info(&network(name)?).await?;
                if !members.is_empty() {
                    return Err("сначала отключите контейнеры");
                }
                docker(&["network", "rm", &id]).await?;
            }
            Connect { name, project } | Disconnect { name, project } => {
                let p = app.projects.get(project).ok_or("неизвестный проект")?;
                let (id, _) = network_info(&network(name)?).await?;
                let container = agent::active(p).await?.ok_or("нет контейнера")?;
                let op = if matches!(self, Connect { .. }) {
                    "connect"
                } else {
                    "disconnect"
                };
                docker(&["network", op, &id, &container]).await?;
            }
            _ => {
                helper(json!(self))
                    .await
                    .map_err(|_| "помощник отклонил изменение или недоступен")?;
            }
        }
        Ok(())
    }
}

pub async fn change(
    State(app): State<App>,
    headers: HeaderMap,
    Json(req): Json<Change>,
) -> std::result::Result<Json<Value>, StatusCode> {
    if !app.operator(&headers)? {
        return Err(StatusCode::FORBIDDEN);
    }
    {
        let mut data = app.data.lock().unwrap();
        if !data.writable {
            return Err(StatusCode::FORBIDDEN);
        }
        if data.busy.is_some() || data.admin {
            return Err(StatusCode::CONFLICT);
        }
        data.admin = true;
    }
    // Complete and audit the change even if the HTTP client disconnects.
    let task = tokio::spawn(async move {
        let result = req.apply(&app).await;
        eprintln!(
            "admin {} {}",
            serde_json::to_string(&req).unwrap(),
            result.as_ref().err().unwrap_or(&"ok")
        );
        app.data.lock().unwrap().admin = false;
        result
    });
    let outcome = task.await.map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
    Ok(Json(match outcome {
        Ok(()) => json!({"ok":true}),
        Err(error) => json!({"error":error}),
    }))
}

#[derive(Deserialize)]
pub struct Source {
    source: String,
    lines: Option<u16>,
}
async fn units() -> Result<Value> {
    let out = command(
        "systemctl",
        &[
            "show",
            "-p",
            "Id,ActiveState,MainPID,MemoryCurrent,CPUWeight,ActiveEnterTimestamp",
            "jetci.service",
            "docker.service",
            "caddy.service",
            "containerd.service",
            "ssh.service",
        ],
        5,
    )
    .await?;
    let rows = out
        .split("\n\n")
        .map(|part| {
            part.lines()
                .filter_map(|s| s.split_once('='))
                .collect::<std::collections::BTreeMap<_, _>>()
        })
        .collect::<Vec<_>>();
    Ok(json!(rows))
}
async fn networks() -> Result<Value> {
    let names = docker(&[
        "network",
        "ls",
        "--filter",
        &format!("label={LABEL}"),
        "--format",
        "{{.Name}}",
    ])
    .await?;
    let mut rows = vec![];
    for full in names.lines().take(32) {
        if let Some(name) = full.strip_prefix("jetci-link-") {
            let (_, members) = network_info(full).await?;
            rows.push(json!({"name":name,"members":members.split_whitespace().collect::<Vec<_>>()}))
        }
    }
    Ok(json!(rows))
}
fn clean(text: &str, app: &App) -> String {
    let mut hidden = false;
    text.lines()
        .map(|line| {
            let lower = line.to_ascii_lowercase();
            let private = hidden
                || lower.contains("-----begin")
                || [
                    "token",
                    "secret",
                    "password",
                    "passwd",
                    "authorization",
                    "cookie",
                    "api_key",
                    "api-key",
                    "credential",
                    "private key",
                    "bearer ",
                    "?",
                    "@",
                    "-----end",
                ]
                .iter()
                .any(|k| lower.contains(k))
                || std::iter::once(&app.auth)
                    .chain(app.viewer.iter())
                    .any(|key| line.contains(&key[7..]))
                || line
                    .split(|c: char| !c.is_ascii_alphanumeric() && c != '_' && c != '-')
                    .any(|s| s.len() >= 32);
            if lower.contains("-----begin") {
                hidden = true
            }
            if lower.contains("-----end") {
                hidden = false
            }
            if private {
                "[скрыто]".into()
            } else {
                line.chars()
                    .filter(|c| !c.is_control())
                    .take(512)
                    .collect::<String>()
            }
        })
        .collect::<Vec<_>>()
        .join("\n")
}
async fn read(app: &App, source: &Source) -> Result<Value> {
    let lines = source.lines.unwrap_or(50);
    if ![25, 50, 100].contains(&lines) {
        return Err("неверное число строк");
    }
    let output = match source.source.as_str() {
        "networks" => return networks().await,
        "units" => return units().await,
        "config" => {
            return serde_json::from_str(&helper(json!({"op":"state"})).await?)
                .map_err(|_| "проверьте конфигурацию");
        }
        "docker" | "caddy" | "jetci" | "containerd" | "ssh" => {
            helper(json!({"op":"journal","unit":source.source,"lines":lines})).await?
        }
        s => {
            let p: &Project = app
                .projects
                .get(s.strip_prefix("container/").ok_or("нет источника")?)
                .ok_or("нет проекта")?;
            let id = agent::active(p).await?.ok_or("нет контейнера")?;
            agent::logs(&id, lines).await?
        }
    };
    Ok(json!(clean(&output, app)))
}
pub async fn inspect(
    State(app): State<App>,
    headers: HeaderMap,
    Query(source): Query<Source>,
) -> std::result::Result<Json<Value>, StatusCode> {
    if !app.operator(&headers)? {
        return Err(StatusCode::FORBIDDEN);
    }
    let _permit = app
        .readers
        .try_acquire()
        .map_err(|_| StatusCode::TOO_MANY_REQUESTS)?;
    Ok(Json(match read(&app, &source).await {
        Ok(data) => json!({"data":data}),
        Err(error) => json!({"error":error}),
    }))
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn limited_input() {
        for n in ["", "../bridge", "a b", "a/b", "X"] {
            assert!(network(n).is_err())
        }
        assert!(serde_json::from_str::<Change>(r#"{"op":"exec","cmd":"x"}"#).is_err());
        assert!(serde_json::from_str::<Change>(r#"{"op":"validate","args":"x"}"#).is_err());
    }
}
