use crate::project::Project;
use serde::Serialize;
use std::{process::Stdio, time::Duration};
use tokio::{
    io::AsyncReadExt,
    process::Command,
    time::{sleep, timeout},
};

pub type Result<T> = std::result::Result<T, &'static str>;

// Never forward tool diagnostics or CI output to the browser.
pub(crate) async fn command(bin: &str, args: &[&str], seconds: u64) -> Result<String> {
    capture(bin, args, seconds, false).await
}
pub async fn logs(id: &str, lines: u16) -> Result<String> {
    capture(
        "docker",
        &["logs", "--timestamps", "--tail", &lines.to_string(), id],
        6,
        true,
    )
    .await
}
async fn capture(bin: &str, args: &[&str], seconds: u64, logs: bool) -> Result<String> {
    let mut child = Command::new(bin)
        .args(args)
        .env_remove("JETCI_TOKEN")
        .env_remove("JETCI_VIEWER_TOKEN")
        .env_remove("JETCI_REPO")
        .env("GIT_TERMINAL_PROMPT", "0")
        .stdin(Stdio::null())
        .stderr(if logs { Stdio::piped() } else { Stdio::null() })
        .stdout(Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .map_err(|_| "команда недоступна")?;
    timeout(Duration::from_secs(seconds), async {
        let mut output = Vec::new();
        let mut stdout = child.stdout.take().unwrap().take(65537);
        let mut stderr = child.stderr.take();
        let mut errors = Vec::new();
        tokio::try_join!(stdout.read_to_end(&mut output), async {
            if let Some(err) = stderr.as_mut() {
                err.take(65537).read_to_end(&mut errors).await?;
            }
            Ok::<_, std::io::Error>(())
        })
        .map_err(|_| "ошибка чтения")?;
        if !errors.is_empty() {
            output.push(b'\n');
            output.extend(errors);
        }
        if output.len() > 65536 {
            return Err("вывод больше 64 КиБ");
        }
        if !child.wait().await.map_err(|_| "ошибка процесса")?.success() {
            return Err("ошибка команды или нет доступа");
        }
        let text = String::from_utf8_lossy(&output);
        if logs {
            let mut rows = text.lines().filter(|s| !s.is_empty()).collect::<Vec<_>>();
            rows.sort_by_key(|s| s.split_whitespace().next());
            Ok(rows.join("\n"))
        } else {
            Ok(text.trim().to_owned())
        }
    })
    .await
    .map_err(|_| "истекло время ожидания")?
}
pub(crate) async fn docker(args: &[&str]) -> Result<String> {
    command("docker", args, 30).await
}

#[derive(Default, Serialize, Clone)]
pub struct Snapshot {
    pub docker: String,
    networks: String,
    firewall: String,
    services: String,
    memory: String,
    pub load: String,
    process: String,
    disk: String,
    pressure: String,
    traffic: String,
    cpu: String,
}
#[derive(Serialize)]
pub struct Sample {
    time: u64,
    cpu: Option<f64>,
    ram: Option<f64>,
    rx: Option<f64>,
    tx: Option<f64>,
}

impl Snapshot {
    fn network_bytes(&self) -> Option<(u64, u64)> {
        self.traffic
            .lines()
            .filter_map(|row| {
                let (iface, fields) = row.split_once(':')?;
                let iface = iface.trim();
                if iface == "lo"
                    || iface.starts_with("br-")
                    || iface.starts_with("docker")
                    || iface.starts_with("veth")
                {
                    return None;
                }
                let mut fields = fields.split_whitespace();
                Some((
                    fields.next()?.parse::<u64>().ok()?,
                    fields.nth(7)?.parse::<u64>().ok()?,
                ))
            })
            .reduce(|a, b| (a.0 + b.0, a.1 + b.1))
    }

    pub fn sample(&self, old: &Self, time: u64, last: u64) -> Sample {
        let kib = |key: &str| {
            self.memory.lines().find_map(|line| {
                line.strip_prefix(key)?
                    .split_whitespace()
                    .next()?
                    .parse::<f64>()
                    .ok()
            })
        };
        let ram = kib("MemTotal:")
            .filter(|total| *total > 0.)
            .and_then(|total| Some(100. * (1. - kib("MemAvailable:")? / total)));
        let rate = |new: u64, old: u64| {
            Some(new.checked_sub(old)? as f64 / time.checked_sub(last).filter(|dt| *dt > 0)? as f64)
        };
        let (rx, tx) = match (self.network_bytes(), old.network_bytes()) {
            (Some((a, b)), Some((c, d))) => (rate(a, c), rate(b, d)),
            _ => (None, None),
        };
        Sample {
            time,
            ram,
            rx,
            tx,
            cpu: self
                .cpu
                .split_whitespace()
                .next()
                .and_then(|n| n.parse().ok()),
        }
    }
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
#[derive(Default)]
pub struct Cpu(Option<(u64, u64)>);
impl Cpu {
    fn sample(&mut self, line: &str) -> String {
        let ticks: Vec<u64> = line
            .split_whitespace()
            .skip(1)
            .take(8)
            .filter_map(|s| s.parse().ok())
            .collect();
        if ticks.len() != 8 {
            return "Нет данных CPU".into();
        }
        let total = ticks.iter().sum::<u64>();
        let idle = ticks[3] + ticks[4];
        if let Some((old, old_idle)) = self.0.replace((total, idle)) {
            let delta = total.saturating_sub(old);
            if delta > 0 {
                let busy = delta.saturating_sub(idle.saturating_sub(old_idle));
                return format!("{:.1} %", 100.0 * busy as f64 / delta as f64);
            }
        }
        "Ожидание второго снимка".into()
    }
}
pub async fn containers() -> String {
    display(
        command(
            "docker",
            &[
                "ps",
                "-a",
                "--format",
                "{{.Names}}  {{.Image}}  {{.Status}}",
            ],
            4,
        )
        .await,
    )
}
pub async fn snapshot(cpu: &mut Cpu) -> Snapshot {
    let (containers, networks, firewall) = tokio::join!(
        containers(),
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
        cpu: cpu.sample(&proc_file("/proc/stat", &["cpu "]).await),
        disk: display(command("df", &["-Pk", "/"], 3).await),
        pressure: proc_file("/proc/pressure/memory", &["some", "full"]).await,
        traffic: proc_file("/proc/net/dev", &[""]).await,
        docker: containers,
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

pub async fn head(project: &Project) -> Result<String> {
    let reference = format!("refs/heads/{}", project.branch);
    let output = command(
        "git",
        &[
            "ls-remote",
            "--exit-code",
            "--refs",
            "--",
            &project.repo,
            &reference,
        ],
        30,
    )
    .await?;
    let (sha, found) = output.split_once('\t').ok_or("нет ветки")?;
    if found != reference
        || !matches!(sha.len(), 40 | 64)
        || !sha.bytes().all(|b| b.is_ascii_hexdigit())
    {
        return Err("неверный ответ Git");
    }
    Ok(sha.into())
}

pub async fn build(
    project: &Project,
    expected: Option<&str>,
    stage: impl Fn(&str),
) -> Result<(String, String)> {
    let dir = tempfile::tempdir().map_err(|_| "нет временного каталога")?;
    let path = dir.path().to_str().ok_or("ошибка пути")?;
    stage("Git clone");
    let mut args = vec!["clone", "--depth=1", "--no-local", "--single-branch"];
    if !project.branch.is_empty() {
        args.extend(["--branch", &project.branch]);
    }
    args.extend(["--", &project.repo, path]);
    command("git", &args, 120).await?;
    let sha = command("git", &["-C", path, "rev-parse", "HEAD"], 5).await?;
    if expected.is_some_and(|id| id != sha) {
        return Err("ветка изменилась во время сборки");
    }
    let root = dir.path().canonicalize().map_err(|_| "ошибка пути")?;
    let context = root
        .join(&project.context)
        .canonicalize()
        .map_err(|_| "нет каталога сборки")?;
    if !context.starts_with(root) {
        return Err("каталог вне проекта");
    }
    let path = context.to_str().ok_or("ошибка пути")?;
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
    Ok((image, sha))
}
fn valid_image(id: &str) -> bool {
    id.len() == 71
        && id
            .strip_prefix("sha256:")
            .is_some_and(|s| s.bytes().all(|b| b.is_ascii_hexdigit()))
}
pub(crate) async fn active(project: &Project) -> Result<Option<String>> {
    let id = docker(&[
        "ps",
        "-aq",
        "--no-trunc",
        "--filter",
        &format!("name=^/{}$", project.container()),
        "--filter",
        &format!("label={}", project.label()),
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
pub async fn power(project: &Project, start: bool) -> Result<()> {
    let id = active(project)
        .await?
        .ok_or("нет управляемого контейнера")?;
    docker(&[if start { "start" } else { "stop" }, &id]).await?;
    if start {
        healthy(&id).await?;
    }
    Ok(())
}
pub async fn restart(project: &Project) -> Result<()> {
    let id = active(project)
        .await?
        .ok_or("нет управляемого контейнера")?;
    docker(&["restart", &id]).await?;
    healthy(&id).await
}
pub async fn deploy(
    project: &Project,
    image: &str,
    stage: impl Fn(&str),
) -> Result<Option<String>> {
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
    if docker(&[
        "network",
        "inspect",
        "--format",
        "{{.Id}}",
        &project.network(),
    ])
    .await
    .is_err()
    {
        docker(&[
            "network",
            "create",
            "--label",
            &project.label(),
            &project.network(),
        ])
        .await?;
    }
    if docker(&[
        "network",
        "inspect",
        "--format",
        "{{index .Labels \"jetci.managed\"}}",
        &project.network(),
    ])
    .await?
        != project.name
    {
        return Err("чужая сеть");
    }
    let old = active(project).await?;
    let mut previous = None;
    if let Some(id) = &old {
        previous = Some(docker(&["inspect", "--format", "{{.Image}}", id]).await?);
        stage("Остановка предыдущей версии");
        docker(&["stop", id]).await?;
        if docker(&["rename", id, &project.backup()]).await.is_err() {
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
            &project.container(),
            "--label",
            &project.label(),
            "--network",
            &project.network(),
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
            &format!("127.0.0.1:{}:8080", project.port),
            image,
        ])
        .await?;
        healthy(&id).await
    }
    .await;
    if let Err(reason) = attempt {
        stage("Восстановление");
        if let Some(id) = active(project).await? {
            docker(&["rm", "-f", &id]).await?;
        }
        if let Some(id) = old {
            docker(&["rename", &id, &project.container()]).await?;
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
    fn live_samples_exclude_bridges_and_ignore_counter_resets() {
        let mut host = Snapshot {
            memory: "MemTotal: 400 kB\nMemAvailable: 100 kB".into(),
            traffic: "eth0: 100 0 0 0 0 0 0 0 80".into(),
            ..Default::default()
        };
        let old = host.clone();
        host.traffic = "eth0: 200 0 0 0 0 0 0 0 10\nveth123: 500 0 0 0 0 0 0 0 500".into();
        let sample = host.sample(&old, 20, 10);
        assert_eq!(sample.rx, Some(10.));
        assert_eq!(sample.tx, None);
        assert_eq!(sample.ram, Some(75.));
        assert_eq!(host.sample(&old, 10, 10).rx, None);
    }
    #[test]
    fn cpu_delta_ignores_guest() {
        let mut cpu = Cpu::default();
        cpu.sample("cpu  1 1 1 1 1 1 1 1 0 0");
        assert_eq!(cpu.sample("cpu  3 1 1 6 2 1 1 1 2 0"), "25.0 %");
    }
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
