use serde::{Deserialize, Serialize};
use std::{collections::BTreeMap, env, fs, io};

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Project {
    pub name: String,
    #[serde(skip_serializing)]
    pub repo: String,
    pub port: u16,
    #[serde(default)]
    pub branch: String,
    #[serde(default)]
    pub context: String,
    #[serde(default)]
    pub auto: bool,
    #[serde(default)]
    pub auto_deploy: bool,
}
impl Project {
    pub fn container(&self) -> String {
        format!("jetci-{}", self.name)
    }
    pub fn network(&self) -> String {
        if self.name == "app" {
            "jetci-private".into()
        } else {
            format!("{}-private", self.container())
        }
    }
    pub fn backup(&self) -> String {
        if self.name == "app" {
            "jetci-backup".into()
        } else {
            format!("{}-backup", self.container())
        }
    }
    pub fn label(&self) -> String {
        format!("jetci.managed={}", self.name)
    }
    pub fn history_file(&self) -> String {
        if self.name == "app" {
            ".jetci/history.json".into()
        } else {
            format!(".jetci/{}.history.json", self.name)
        }
    }
    fn valid(&self) -> bool {
        let name = &self.name;
        !name.is_empty()
            && name.len() <= 40
            && name != "backup"
            && !name.ends_with("-backup")
            && name
                .bytes()
                .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-')
            && self.port >= 1024
            && !matches!(self.port, 7777 | 8787)
            && (!self.auto_deploy || self.auto)
            && (!self.auto || !self.branch.is_empty())
            && !self.branch.starts_with('-')
            && !self.branch.contains("..")
            && self
                .branch
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"._/-".contains(&b))
            && (self.context.is_empty()
                || self
                    .context
                    .split('/')
                    .all(|c| !c.is_empty() && c != "." && c != ".."))
            && (self.repo.starts_with('/')
                || self.repo.starts_with("https://") && !self.repo.contains('@'))
    }
}
pub fn load() -> io::Result<BTreeMap<String, Project>> {
    let mut projects = BTreeMap::new();
    let default = Project {
        name: "app".into(),
        repo: env::var("JETCI_REPO").unwrap_or_default(),
        port: 18080,
        branch: String::new(),
        context: String::new(),
        auto: false,
        auto_deploy: false,
    };
    projects.insert(default.name.clone(), default);
    if let Some(path) = env::var_os("JETCI_PROJECTS") {
        for p in serde_json::from_slice::<Vec<Project>>(&fs::read(path)?)? {
            if !p.valid()
                || projects.len() >= 16
                || projects.contains_key(&p.name)
                || projects.values().any(|other| other.port == p.port)
            {
                return Err(io::Error::new(
                    io::ErrorKind::InvalidInput,
                    "invalid or duplicate project",
                ));
            }
            projects.insert(p.name.clone(), p);
        }
    }
    Ok(projects)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn config_boundaries() {
        let mut p: Project = serde_json::from_str(
            r#"{"name":"web","repo":"https://github.com/example/web.git","port":18081}"#,
        )
        .unwrap();
        assert!(p.valid());
        assert!(!serde_json::to_string(&p).unwrap().contains("github"));
        p.context = "../etc".into();
        assert!(!p.valid());
        p.context.clear();
        p.auto = true;
        assert!(!p.valid());
        p.branch = "main".into();
        assert!(p.valid());
        p.name = "web-backup".into();
        assert!(!p.valid());
    }
}
