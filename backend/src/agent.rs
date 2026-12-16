use serde::Serialize;
use std::{process::Stdio, time::Duration};
use tokio::{
    io::AsyncReadExt,
    process::Command,
    time::{sleep, timeout},
};

pub type Result<T> = std::result::Result<T, &'static str>;

// Never forward tool diagnostics or CI output to the browser.
async fn command(bin: &str, args: &[&str], seconds: u64) -> Result<String> {
    let mut child = Command::new(bin)
        .args(args)
        .env_remove("JETCI_TOKEN")
        .env_remove("JETCI_REPO")
        .env("GIT_TERMINAL_PROMPT", "0")
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .stdout(Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .map_err(|_| "команда недоступна")?;
    timeout(Duration::from_secs(seconds), async {
        let mut output = Vec::new();
        child
            .stdout
            .take()
            .unwrap()
            .take(65537)
            .read_to_end(&mut output)
            .await
            .map_err(|_| "ошибка чтения")?;
        if output.len() > 65536 {
            return Err("вывод больше 64 КиБ");
        }
        if !child.wait().await.map_err(|_| "ошибка процесса")?.success() {
            return Err("ошибка команды или нет доступа");
        }
        Ok(String::from_utf8_lossy(&output).trim().to_owned())
    })
    .await
    .map_err(|_| "истекло время ожидания")?
}
async fn docker(args: &[&str]) -> Result<String> {
    command("docker", args, 30).await
}

#[derive(Default, Serialize, Clone)]
pub struct Snapshot {
    docker: String,
    networks: String,
    firewall: String,
    services: String,
    memory: String,
    load: String,
    process: String,
}
fn display(result: Result<String>) -> String {
    result.unwrap_or_else(|e| format!("Недоступно · {e}"))
}
async fn proc_file(path: &str, fields: &[&str]) -> String {
    match tokio::fs::read_to_string(path).await {
        Ok(data) => data
            .lines()
            .filter(|l| fields.iter().any(|k| l.starts_with(k)))
            .collect::<Vec<_>>()
            .join("\n"),
        Err(_) => "Нет данных Linux /proc".into(),
    }
}
pub async fn snapshot() -> Snapshot {
    let (containers, networks, firewall) = tokio::join!(
        command(
            "docker",
            &[
                "ps",
                "-a",
                "--format",
                "{{.Names}}  {{.Image}}  {{.Status}}"
            ],
            4
        ),
        command(
            "docker",
            &["network", "ls", "--format", "{{.Name}}  {{.Driver}}"],
            4
        ),
        command("iptables", &["-L", "-n", "-v", "-x"], 4)
    );
    let mut services = String::new();
    for unit in ["docker", "caddy", "containerd", "ssh"] {
        let state = display(
            command(
                "systemctl",
                &["show", "-p", "ActiveState", "--value", unit],
                2,
            )
            .await,
        );
        services.push_str(&format!("{unit}  {state}\n"));
    }
    Snapshot {
        docker: display(containers),
        networks: display(networks),
        firewall: display(firewall),
        services,
        memory: proc_file(
            "/proc/meminfo",
            &["MemTotal:", "MemAvailable:", "SwapTotal:", "SwapFree:"],
        )
        .await,
        process: proc_file("/proc/self/status", &["VmRSS:", "VmHWM:", "Threads:"]).await,
        load: proc_file("/proc/loadavg", &[""]).await,
    }
}
pub async fn reload() -> Result<()> {
    command(
        "caddy",
        &["validate", "--config", "/etc/caddy/Caddyfile"],
        15,
    )
    .await?;
    command(
        "systemctl",
        &["--no-ask-password", "reload", "caddy.service"],
        30,
    )
    .await?;
    Ok(())
}

pub async fn build(repo: &str, stage: impl Fn(&str)) -> Result<String> {
    let dir = tempfile::tempdir().map_err(|_| "нет временного каталога")?;
    let path = dir.path().to_str().ok_or("ошибка пути")?;
    stage("Git clone");
    command(
        "git",
        &["clone", "--depth=1", "--no-local", "--", repo, path],
        120,
    )
    .await?;
    let sha = command("git", &["-C", path, "rev-parse", "HEAD"], 5).await?;
    stage("Docker · test");
    command(
        "docker",
        &["build", "--quiet", "--no-cache", "--target", "test", path],
        900,
    )
    .await?;
    stage("Docker · build");
    let image = command(
        "docker",
        &[
            "build",
            "--quiet",
            "--label",
            &format!("org.opencontainers.image.revision={sha}"),
            path,
        ],
        900,
    )
    .await?;
    if !valid_image(&image) {
        return Err("неверный ID образа");
    }
    Ok(image)
}
fn valid_image(id: &str) -> bool {
    id.len() == 71
        && id
            .strip_prefix("sha256:")
            .is_some_and(|s| s.bytes().all(|b| b.is_ascii_hexdigit()))
}
const APP: &str = "jetci-app";
const NETWORK: &str = "jetci-private";
const OWNER: &str = "jetci.managed=app";
async fn active() -> Result<Option<String>> {
    let id = docker(&[
        "ps",
        "-aq",
        "--no-trunc",
        "--filter",
        "name=^/jetci-app$",
        "--filter",
        &format!("label={OWNER}"),
    ])
    .await?;
    Ok((!id.is_empty()).then_some(id))
}
async fn healthy(id: &str) -> Result<()> {
    for _ in 0..30 {
        match docker(&[
            "inspect",
            "--format",
            "{{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{end}}",
            id,
        ])
        .await?
        .as_str()
        {
            "running healthy" => return Ok(()),
            "running starting" => sleep(Duration::from_secs(2)).await,
            _ => return Err("контейнер не прошёл HEALTHCHECK"),
        }
    }
    Err("таймаут HEALTHCHECK")
}
pub async fn restart() -> Result<()> {
    let id = active().await?.ok_or("нет управляемого контейнера")?;
    docker(&["restart", &id]).await?;
    healthy(&id).await
}
pub async fn deploy(image: &str, stage: impl Fn(&str)) -> Result<Option<String>> {
    if !valid_image(image) {
        return Err("сначала выполните CI");
    }
    stage("Проверка образа и сети");
    if !docker(&[
        "image",
        "inspect",
        "--format",
        "{{if .Config.Healthcheck}}{{index .Config.Healthcheck.Test 0}}{{end}}",
        image,
    ])
    .await?
    .starts_with("CMD")
    {
        return Err("нужен HEALTHCHECK");
    }
    if docker(&["network", "inspect", "--format", "{{.Id}}", NETWORK])
        .await
        .is_err()
    {
        docker(&["network", "create", "--label", OWNER, NETWORK]).await?;
    }
    if docker(&[
        "network",
        "inspect",
        "--format",
        "{{index .Labels \"jetci.managed\"}}",
        NETWORK,
    ])
    .await?
        != "app"
    {
        return Err("чужая сеть");
    }
    let old = active().await?;
    let mut previous = None;
    if let Some(id) = &old {
        previous = Some(docker(&["inspect", "--format", "{{.Image}}", id]).await?);
        stage("Остановка предыдущей версии");
        docker(&["stop", id]).await?;
        if docker(&["rename", id, "jetci-backup"]).await.is_err() {
            docker(&["start", id]).await?;
            return Err("не удалось сохранить предыдущий контейнер");
        }
    }
    stage("Запуск и HEALTHCHECK");
    let attempt = async {
        let id = docker(&[
            "run",
            "-d",
            "--name",
            APP,
            "--label",
            OWNER,
            "--network",
            NETWORK,
            "--memory",
            "256m",
            "--cpus",
            "0.5",
            "--pids-limit",
            "128",
            "--restart",
            "unless-stopped",
            "--security-opt",
            "no-new-privileges",
            "-p",
            "127.0.0.1:18080:8080",
            image,
        ])
        .await?;
        healthy(&id).await
    }
    .await;
    if let Err(reason) = attempt {
        stage("Восстановление");
        if let Some(id) = active().await? {
            docker(&["rm", "-f", &id]).await?;
        }
        if let Some(id) = old {
            docker(&["rename", &id, APP]).await?;
            docker(&["start", &id]).await?;
            healthy(&id)
                .await
                .map_err(|_| "проверьте восстановление вручную")?;
            return Err("новая версия не запущена, предыдущая восстановлена");
        }
        return Err(reason);
    }
    if let Some(id) = old {
        docker(&["rm", &id]).await?;
    }
    Ok(previous)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn immutable_image_only() {
        assert!(valid_image(&format!("sha256:{}", "a".repeat(64))));
        for bad in ["latest", "--privileged", "sha256:abc"] {
            assert!(!valid_image(bad))
        }
    }
    #[tokio::test]
    async fn limits() {
        assert!(command("sleep", &["1"], 0).await.is_err());
        assert!(command("yes", &[], 2).await.is_err());
        assert!(command("false", &[], 2).await.is_err());
    }
}
