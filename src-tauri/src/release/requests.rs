//! Merge and pull requests, through the site's own tool: `gh` for GitHub, `glab`
//! for GitLab. Each keeps its own sign-in, as `sf` does; OreiOne never sees it.
//!
//! Rules this module keeps:
//! - The window picks from a fixed list of questions (`Ask`), never a path. They
//!   are all GET.
//! - Each thing that writes is a command of its own, and is sent once: never
//!   again by itself, not even when the site didn't answer.
//! - It can't close a request, change a branch or delete anything.

use super::*;

const ANSWER: Duration = Duration::from_secs(60);
const PER_PAGE: u32 = 100;
/// Lines kept of a failed check's log.
const LOG_LINES: usize = 80;
const LOG_LINE: usize = 1000;
const MOST_TEXT: usize = 60_000;

#[derive(Debug, Clone, Copy, PartialEq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Provider {
    Github,
    Gitlab,
}
use Provider::{Github, Gitlab};

impl Provider {
    fn tool(self) -> &'static str {
        match self {
            Github => "gh",
            Gitlab => "glab",
        }
    }
    fn name(self) -> &'static str {
        match self {
            Github => "GitHub",
            Gitlab => "GitLab",
        }
    }
    pub(super) fn word(self) -> &'static str {
        match self {
            Github => "pull request",
            Gitlab => "merge request",
        }
    }
}

/// Where the requests are: the site and the project's own part of an API path.
struct Site {
    provider: Provider,
    program: PathBuf,
    host: String,
    project: String,
}

/// `https://host/team/app` as the two APIs name it.
fn place(web: &str, provider: Provider) -> R<(String, String)> {
    let no = || bad(format!("This address isn’t a {} project.", provider.name()));
    let (host, path) = web
        .strip_prefix("https://")
        .and_then(|w| w.split_once('/'))
        .ok_or_else(no)?;
    // Both sites have another name for SSH over port 443.
    let host = match host {
        "ssh.github.com" => "github.com",
        "altssh.gitlab.com" => "gitlab.com",
        h => h,
    };
    let parts: Vec<&str> = path.split('/').collect();
    if parts.len() < 2 || parts.iter().any(|p| p.is_empty() || p.starts_with('.')) {
        return Err(no());
    }
    match provider {
        Github if parts.len() == 2 => Ok((host.into(), format!("repos/{path}"))),
        Github => Err(no()),
        Gitlab => Ok((
            host.into(),
            format!("projects/{}", path.replace('~', "%7E").replace('/', "%2F")),
        )),
    }
}

async fn site(state: &AppState, url: &str, provider: Provider) -> R<Site> {
    let (url, web) = check_url(url)?;
    let (host, project) = place(&real_web(&url, web).await, provider)?;
    #[cfg(test)]
    let program = state.dir.join("bin").join(provider.tool());
    #[cfg(not(test))]
    let program = {
        let _ = state;
        PathBuf::from(provider.tool())
    };
    Ok(Site {
        provider,
        program,
        host,
        project,
    })
}

fn check_sha(sha: &str) -> R<&str> {
    let ok = (sha.len() == 40 || sha.len() == 64) && sha.bytes().all(|c| c.is_ascii_hexdigit());
    ok.then_some(sha).ok_or_else(|| bad("That isn’t a commit."))
}

/// What the window can ask. Nothing here changes anything.
#[derive(Debug, Deserialize)]
#[serde(
    tag = "what",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum Ask {
    /// Open requests, the last changed first.
    Open {
        page: u32,
    },
    /// Closed or merged ones changed since a time.
    Merged {
        page: u32,
        since: String,
    },
    One {
        number: u64,
    },
    /// GitHub's reviews, GitLab's approvals.
    Approvals {
        number: u64,
    },
    /// GitHub: the check runs of a commit.
    Checks {
        sha: String,
    },
    /// GitHub: what older tools report on a commit.
    Status {
        sha: String,
    },
    /// GitLab: the talks in a request, to count the open ones.
    Talks {
        number: u64,
        page: u32,
    },
    /// GitLab: the jobs of a pipeline that failed. `project` is the fork it ran in.
    Jobs {
        project: Option<u64>,
        pipeline: u64,
    },
    /// The last lines of a check's log.
    Log {
        project: Option<u64>,
        job: u64,
    },
}

fn path_of(ask: &Ask, provider: Provider, project: &str) -> R<String> {
    let only = || bad(format!("{} has no such list.", provider.name()));
    let page = |n: &u32| -> R<u32> {
        (1..=50)
            .contains(n)
            .then_some(*n)
            .ok_or_else(|| bad("That’s too far back."))
    };
    let of = |p: &Option<u64>| p.map_or(project.to_owned(), |id| format!("projects/{id}"));
    Ok(match (ask, provider) {
        (Ask::Open { page: p }, Github) => format!("{project}/pulls?state=open&sort=updated&direction=desc&per_page={PER_PAGE}&page={}", page(p)?),
        (Ask::Open { page: p }, Gitlab) => format!("{project}/merge_requests?state=opened&order_by=updated_at&sort=desc&per_page={PER_PAGE}&page={}", page(p)?),
        // GitHub can't ask for merged ones, or since when: the window stops at the first older one.
        (Ask::Merged { page: p, .. }, Github) => format!("{project}/pulls?state=closed&sort=updated&direction=desc&per_page={PER_PAGE}&page={}", page(p)?),
        (Ask::Merged { page: p, since }, Gitlab) => {
            let since = chrono::DateTime::parse_from_rfc3339(since)
                .map_err(|_| bad("That isn't a date."))?
                .to_utc()
                .format("%Y-%m-%dT%H:%M:%SZ");
            format!("{project}/merge_requests?state=merged&updated_after={since}&order_by=updated_at&sort=desc&per_page={PER_PAGE}&page={}", page(p)?)
        }
        (Ask::One { number }, Github) => format!("{project}/pulls/{number}"),
        (Ask::One { number }, Gitlab) => format!("{project}/merge_requests/{number}"),
        (Ask::Approvals { number }, Github) => format!("{project}/pulls/{number}/reviews?per_page={PER_PAGE}"),
        (Ask::Approvals { number }, Gitlab) => format!("{project}/merge_requests/{number}/approvals"),
        (Ask::Checks { sha }, Github) => format!("{project}/commits/{}/check-runs?per_page={PER_PAGE}", check_sha(sha)?),
        (Ask::Status { sha }, Github) => format!("{project}/commits/{}/status?per_page={PER_PAGE}", check_sha(sha)?),
        (Ask::Talks { number, page: p }, Gitlab) => format!("{project}/merge_requests/{number}/discussions?per_page={PER_PAGE}&page={}", page(p)?),
        (Ask::Jobs { project: from, pipeline }, Gitlab) => format!("{}/pipelines/{pipeline}/jobs?scope[]=failed&per_page={PER_PAGE}", of(from)),
        (Ask::Log { job, .. }, Github) => format!("{project}/actions/jobs/{job}/logs"),
        (Ask::Log { project: from, job }, Gitlab) => format!("{}/jobs/{job}/trace", of(from)),
        _ => return Err(only()),
    })
}

/// The status in "gh: Not Found (HTTP 404)".
fn status_in(stderr: &str) -> Option<u16> {
    // "gh: Not Found (HTTP 404)", or "glab: HTTP 429" when there's no answer to show.
    let at = ["(HTTP ", "glab: HTTP "]
        .iter()
        .find_map(|x| stderr.rfind(x).map(|at| at + x.len()))?;
    stderr.get(at..at + 3)?.parse().ok()
}

/// What the site said in its answer: a text, or GitLab's lists of them.
fn said(stdout: &str) -> Option<String> {
    // glab prints its own line right after the answer.
    let v: Value = serde_json::Deserializer::from_str(stdout)
        .into_iter()
        .next()?
        .ok()?;
    let mut all = Vec::new();
    fn texts(v: &Value, out: &mut Vec<String>) {
        match v {
            Value::String(s) => out.push(s.clone()),
            Value::Array(a) => a.iter().for_each(|x| texts(x, out)),
            Value::Object(o) => o.values().for_each(|x| texts(x, out)),
            _ => {}
        }
    }
    texts(&v["message"], &mut all);
    for e in v["errors"].as_array().into_iter().flatten() {
        texts(
            if e["message"].is_null() {
                e
            } else {
                &e["message"]
            },
            &mut all,
        );
    }
    if all.is_empty() {
        texts(&v["error"], &mut all);
    }
    let text: String = all.join(". ").chars().take(500).collect();
    (!text.trim().is_empty()).then_some(text)
}

fn signed_out(p: Provider, stderr: &str) -> bool {
    status_in(stderr) == Some(401)
        || (p == Github && stderr.contains("gh auth login") && status_in(stderr).is_none())
}

fn no_network(stderr: &str) -> bool {
    status_in(stderr).is_none()
        && [
            "dial tcp",
            "i/o timeout",
            "connection re",
            "no such host",
            "error connecting",
            "TLS handshake",
            "tls:",
            "x509:",
            "EOF",
            "deadline exceeded",
            "network is unreachable",
        ]
        .iter()
        .any(|x| stderr.contains(x))
}

/// Why the tool ended with an error, in words that say what to do.
fn explain_site(s: &Site, out: &sf::ExecOut) -> SfError {
    let (p, host) = (s.provider, &s.host);
    let err = &out.stderr;
    if signed_out(p, err) {
        return SfError::Command {
            message: format!("You’re not signed in to {host}. Run {} auth login --hostname {host} in Terminal, then try again.", p.tool()),
            name: Some("SiteSignedOut".into()),
        };
    }
    if no_network(err) {
        return bad(format!(
            "{host} didn’t answer. Check your internet or VPN, then try again."
        ));
    }
    let said = said(&out.stdout);
    let tail = said
        .as_deref()
        .map(|s| format!(" It said: {s}"))
        .unwrap_or_default();
    let limited = said
        .as_deref()
        .unwrap_or(err)
        .to_lowercase()
        .contains("rate limit");
    let status = status_in(err);
    if status == Some(429) || (status == Some(403) && limited) {
        return SfError::Command {
            message: format!(
                "{host} wants a pause: too many questions in a short time. Try again in a few minutes."
            ),
            // The window stops asking for the rest.
            name: Some("SitePause".into()),
        };
    }
    bad(match status {
        Some(404) => format!("{host} doesn’t have this, or your account there can’t open it."),
        Some(403) => format!("Your account on {host} isn’t allowed to do this.{tail}"),
        Some(410) => format!("{host} doesn’t keep this any more."),
        Some(n) if n >= 500 => {
            format!("{host} has a problem of its own (error {n}). Try again in a few minutes.")
        }
        Some(405 | 406 | 409 | 422) => format!("{host} didn’t accept it.{tail}"),
        Some(n) => format!("{host} answered with error {n}.{tail}"),
        None => {
            let line = err
                .lines()
                .map(str::trim)
                .find(|l| !l.is_empty())
                .unwrap_or("it stopped without a message");
            format!(
                "{}: {}",
                p.tool(),
                line.chars().take(300).collect::<String>()
            )
        }
    })
}

/// One call to the site. `body` makes it a write.
async fn call(s: &Site, method: &str, path: &str, body: Option<&Value>) -> R<sf::ExecOut> {
    let mut a = args(&["api", "--hostname", &s.host, "--method", method]);
    if body.is_some() {
        a.extend(args(&[
            "--header",
            "Content-Type: application/json",
            "--input",
            "-",
        ]));
    }
    a.push(path.to_owned());
    let text = body.map(Value::to_string);
    let one = OsStr::new("1");
    let env = [
        ("GH_PROMPT_DISABLED", one),
        ("GH_NO_UPDATE_NOTIFIER", one),
        ("GH_SPINNER_DISABLED", one),
        ("NO_PROMPT", one),
        ("GLAB_CHECK_UPDATE", OsStr::new("false")),
    ];
    // Not in a project's folder: glab would take its site from there.
    let cwd = std::env::temp_dir();
    let run = sf::exec_with(
        &s.program,
        &a,
        text.as_deref(),
        Some(&cwd),
        Some(search_path()),
        &env,
        ANSWER,
    );
    run.await.map_err(|e| match e {
        SfError::Io(e) if e.kind() == std::io::ErrorKind::NotFound => SfError::Command {
            message: format!(
                "OreiOne reads {} with its own tool, {}, and it isn’t on this Mac. Run brew install {} in Terminal, then try again.",
                s.provider.name(), s.provider.tool(), s.provider.tool()
            ),
            name: Some("SiteNoTool".into()),
        },
        SfError::Timeout if body.is_some() => bad(format!(
            "{} took too long to answer, so it isn’t known whether it went through. Look there before you try again.",
            s.host
        )),
        SfError::Timeout => bad(format!("{} took too long to answer. Try again.", s.host)),
        e => e,
    })
}

async fn get(s: &Site, path: &str) -> R<String> {
    let mut out = call(s, "GET", path, None).await?;
    if !out.status_ok && no_network(&out.stderr) {
        // Reading twice does no harm, and most of these pass by themselves.
        tokio::time::sleep(Duration::from_millis(700)).await;
        out = call(s, "GET", path, None).await?;
    }
    if out.status_ok {
        Ok(out.stdout)
    } else {
        Err(explain_site(s, &out))
    }
}

fn read_json(s: &Site, text: &str) -> R<Value> {
    serde_json::from_str(text)
        .map_err(|_| bad(format!("{} sent an answer OreiOne can’t read.", s.host)))
}

/// The end of a log as plain text: no colors, and no time in front of each line.
fn tail(log: &str) -> String {
    let mut plain = String::with_capacity(log.len().min(1 << 20));
    let mut chars = log.chars().peekable();
    while let Some(c) = chars.next() {
        if c != '\u{1b}' {
            plain.push(c);
        } else if chars.next_if_eq(&'[').is_some() {
            for c in chars.by_ref() {
                if ('@'..='~').contains(&c) {
                    break;
                }
            }
        }
    }
    let lines: Vec<String> = plain
        .lines()
        .filter_map(|l| {
            // A line written over and over, like a progress bar: its last state.
            let l = l.trim_end().rsplit('\r').next().unwrap_or("");
            let l = l.trim_start_matches('\u{feff}');
            let l = match l.split_once(' ') {
                Some((t, rest))
                    if t.len() > 19 && chrono::DateTime::parse_from_rfc3339(t).is_ok() =>
                {
                    rest
                }
                _ => l,
            };
            let hide =
                l.trim().is_empty() || l.starts_with("section_") || l.starts_with("##[endgroup]");
            (!hide).then(|| l.chars().take(LOG_LINE).collect())
        })
        .collect();
    // GitHub goes on after the error with its cleaning up.
    let end = lines
        .iter()
        .rposition(|l| l.starts_with("##[error]"))
        .map_or(lines.len(), |i| i + 1);
    lines[end.saturating_sub(LOG_LINES)..end].join("\n")
}

/// Only what the page shows: the full lists carry whole repositories.
fn slim(v: &mut Value) {
    match v {
        Value::Array(a) => a.iter_mut().for_each(slim),
        Value::Object(o) => {
            for side in ["head", "base"] {
                if let Some(s) = o.get_mut(side).and_then(Value::as_object_mut) {
                    let repo = s.get("repo").map(|r| r["full_name"].clone());
                    s.insert("repo".into(), json!({ "full_name": repo }));
                    s.remove("user");
                }
            }
            o.remove("_links");
        }
        _ => {}
    }
}

pub(crate) async fn read(state: &AppState, url: &str, provider: Provider, ask: &Ask) -> R<Value> {
    let s = site(state, url, provider).await?;
    let text = get(&s, &path_of(ask, provider, &s.project)?).await?;
    if matches!(ask, Ask::Log { .. }) {
        return Ok(json!(tail(&text)));
    }
    let mut v = read_json(&s, &text)?;
    slim(&mut v);
    Ok(v)
}

#[tauri::command]
pub async fn request_read(
    state: State<'_, AppState>,
    url: String,
    provider: Provider,
    ask: Ask,
) -> R<Value> {
    read(&state, &url, provider, &ask).await
}

/// Whether the tool is there and signed in, and the person's name on the site.
pub(crate) async fn ready(state: &AppState, url: &str, provider: Provider) -> R<Value> {
    let s = site(state, url, provider).await?;
    let answer = |state: &str, me: Value| json!({ "state": state, "host": s.host, "tool": provider.tool(), "me": me });
    match get(&s, "user").await {
        Ok(t) => {
            let v = read_json(&s, &t)?;
            let me = if provider == Github {
                &v["login"]
            } else {
                &v["username"]
            };
            Ok(answer("ready", me.clone()))
        }
        Err(SfError::Command { name: Some(n), .. }) if n == "SiteNoTool" => {
            Ok(answer("noTool", Value::Null))
        }
        Err(SfError::Command { name: Some(n), .. }) if n == "SiteSignedOut" => {
            Ok(answer("signedOut", Value::Null))
        }
        Err(e) => Err(e),
    }
}

#[tauri::command]
pub async fn request_ready(
    state: State<'_, AppState>,
    url: String,
    provider: Provider,
) -> R<Value> {
    ready(&state, &url, provider).await
}

// ---------------------------------------------------------------------------
// Writing: each on a press, once
// ---------------------------------------------------------------------------

fn check_text(text: &str, most: usize, what: &str) -> R<String> {
    let t = text.trim();
    if t.is_empty() {
        return Err(bad(format!("{what} can’t be empty.")));
    }
    if t.chars().count() > most {
        return Err(bad(format!("{what} is too long.")));
    }
    Ok(t.to_owned())
}

async fn write(s: &Site, method: &str, path: &str, body: Value) -> R<Value> {
    let out = call(s, method, path, Some(&body)).await?;
    if !out.status_ok {
        if no_network(&out.stderr) {
            return Err(bad(format!(
                "The connection to {} broke, so it isn’t known whether it went through. Look there before you try again.",
                s.host
            )));
        }
        return Err(explain_site(s, &out));
    }
    // It's done, whatever the answer looks like.
    Ok(serde_json::from_str(&out.stdout).unwrap_or(Value::Null))
}

pub(crate) async fn comment(
    state: &AppState,
    url: &str,
    provider: Provider,
    number: u64,
    text: &str,
) -> R<()> {
    let text = check_text(text, MOST_TEXT, "The comment")?;
    let s = site(state, url, provider).await?;
    let path = match provider {
        Github => format!("{}/issues/{number}/comments", s.project),
        Gitlab => format!("{}/merge_requests/{number}/notes", s.project),
    };
    write(&s, "POST", &path, json!({ "body": text })).await?;
    Ok(())
}

#[tauri::command]
pub async fn request_comment(
    state: State<'_, AppState>,
    url: String,
    provider: Provider,
    number: u64,
    text: String,
) -> R<()> {
    comment(&state, &url, provider, number, &text).await
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct NewRequest {
    pub from: String,
    pub to: String,
    pub title: String,
    pub text: String,
    pub draft: bool,
}

pub(crate) async fn create(
    state: &AppState,
    url: &str,
    provider: Provider,
    new: &NewRequest,
) -> R<Value> {
    let (from, to) = (check_branch(&new.from)?, check_branch(&new.to)?);
    if from == to {
        return Err(bad("Pick two different branches."));
    }
    let title = check_text(&new.title, 250, "The title")?;
    let text = new.text.trim();
    if text.chars().count() > MOST_TEXT {
        return Err(bad("The description is too long."));
    }
    let s = site(state, url, provider).await?;
    let made = match provider {
        Github => {
            let body = json!({ "head": from, "base": to, "title": title, "body": text, "draft": new.draft });
            write(&s, "POST", &format!("{}/pulls", s.project), body).await?
        }
        Gitlab => {
            let title = if new.draft {
                format!("Draft: {title}")
            } else {
                title
            };
            let body = json!({ "source_branch": from, "target_branch": to, "title": title, "description": text });
            write(&s, "POST", &format!("{}/merge_requests", s.project), body).await?
        }
    };
    let number = if provider == Github {
        &made["number"]
    } else {
        &made["iid"]
    };
    Ok(json!({ "number": number }))
}

#[tauri::command]
pub async fn request_create(
    state: State<'_, AppState>,
    url: String,
    provider: Provider,
    input: NewRequest,
) -> R<Value> {
    create(&state, &url, provider, &input).await
}

/// Approves the version the person looked at: a newer one is refused by GitLab,
/// and on GitHub the approval stays with the older commit.
pub(crate) async fn approve(
    state: &AppState,
    url: &str,
    provider: Provider,
    number: u64,
    sha: &str,
) -> R<()> {
    let sha = check_sha(sha)?;
    let s = site(state, url, provider).await?;
    let (path, body) = match provider {
        Github => (
            format!("{}/pulls/{number}/reviews", s.project),
            json!({ "event": "APPROVE", "commit_id": sha }),
        ),
        Gitlab => (
            format!("{}/merge_requests/{number}/approve", s.project),
            json!({ "sha": sha }),
        ),
    };
    write(&s, "POST", &path, body).await?;
    Ok(())
}

#[tauri::command]
pub async fn request_approve(
    state: State<'_, AppState>,
    url: String,
    provider: Provider,
    number: u64,
    sha: String,
) -> R<()> {
    approve(&state, &url, provider, number, &sha).await
}

/// Merges the version the person looked at. With a newer one the site refuses.
pub(crate) async fn merge(
    state: &AppState,
    url: &str,
    provider: Provider,
    number: u64,
    sha: &str,
) -> R<()> {
    let sha = check_sha(sha)?;
    let s = site(state, url, provider).await?;
    let (path, body) = match provider {
        Github => (
            format!("{}/pulls/{number}/merge", s.project),
            json!({ "sha": sha, "merge_method": "merge" }),
        ),
        Gitlab => (
            format!("{}/merge_requests/{number}/merge", s.project),
            json!({ "sha": sha, "should_remove_source_branch": false }),
        ),
    };
    match write(&s, "PUT", &path, body).await {
        Ok(_) => Ok(()),
        // GitLab's way to say this person may not merge it.
        Err(SfError::Command { name: Some(n), .. })
            if n == "SiteSignedOut" && provider == Gitlab =>
        {
            Err(bad(format!(
                "{} says your account may not merge this one.",
                s.host
            )))
        }
        Err(e) => Err(e),
    }
}

#[tauri::command]
pub async fn request_merge(
    state: State<'_, AppState>,
    url: String,
    provider: Provider,
    number: u64,
    sha: String,
) -> R<()> {
    merge(&state, &url, provider, number, &sha).await
}

#[cfg(test)]
#[path = "requests_test.rs"]
mod tests;
