use serde::Serialize;
use std::path::Path;
use std::process::Command;

#[derive(Debug, Serialize)]
pub struct GitStatusEntry {
    pub path: String,
    pub staged: bool,
    pub status: String,
}

#[derive(Debug, Serialize)]
pub struct GitStatus {
    pub branch: String,
    pub ahead: u32,
    pub behind: u32,
    pub dirty: bool,
    pub entries: Vec<GitStatusEntry>,
}

// The history panel reads `shortHash`; without this rename serde emits
// `short_hash` and the abbreviated hash silently never renders.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitCommit {
    pub hash: String,
    pub short_hash: String,
    pub message: String,
    pub author: String,
    pub date: String,
}

#[derive(Debug, Serialize)]
pub struct GitBranch {
    pub name: String,
    pub current: bool,
}

fn run_git_blocking(args: &[String], cwd: &str) -> Result<String, String> {
    let output = Command::new("git")
        .args(args)
        .current_dir(cwd)
        .env("GIT_TERMINAL_PROMPT", "0")
        // Quoted paths turn non-ASCII filenames into C-style escapes that no
        // later `git add` can match, so ask for raw bytes instead.
        .env("GIT_OPTIONAL_LOCKS", "0")
        .output()
        .map_err(|e| e.to_string())?;

    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).trim().to_string());
    }
    Ok(String::from_utf8_lossy(&output.stdout).to_string())
}

/// Runs git with a token supplied through a one-shot credential helper.
///
/// Shares the reasoning in `git_clone`: the token reaches git through the
/// child's environment, so it appears neither in `.git/config` (as it would if
/// embedded in the remote URL) nor in `ps` output (as it would on the command
/// line).
fn run_git_authenticated(args: &[String], cwd: &str, token: &str) -> Result<String, String> {
    let mut full: Vec<String> = vec![
        "-c".into(),
        "credential.helper=!f() { echo username=x-access-token; echo \"password=$FM_FORGE_TOKEN\"; }; f"
            .into(),
    ];
    full.extend_from_slice(args);

    let output = Command::new("git")
        .args(&full)
        .current_dir(cwd)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_OPTIONAL_LOCKS", "0")
        .env("FM_FORGE_TOKEN", token)
        .output()
        .map_err(|e| e.to_string())?;

    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).trim().to_string());
    }
    Ok(String::from_utf8_lossy(&output.stdout).to_string())
}

/// Runs git off the async runtime.
///
/// `Command::output` blocks until the process exits. Called directly from an
/// async command it parked a Tokio worker for the duration — which for
/// `git fetch` over a slow network meant seconds at a time.
async fn git(args: Vec<String>, cwd: String) -> Result<String, String> {
    tokio::task::spawn_blocking(move || run_git_blocking(&args, &cwd))
        .await
        .map_err(|e| format!("git task failed: {e}"))?
}

/// As `git`, with a token when one is available.
///
/// Falls back to the plain runner when `token` is None, so a user whose own
/// credential helper already works is unaffected by having no account
/// connected in the app.
async fn git_auth(args: Vec<String>, cwd: String, token: Option<String>) -> Result<String, String> {
    match token {
        Some(secret) => {
            tokio::task::spawn_blocking(move || run_git_authenticated(&args, &cwd, &secret))
                .await
                .map_err(|e| format!("git task failed: {e}"))?
        }
        None => git(args, cwd).await,
    }
}

macro_rules! args {
    ($($arg:expr),* $(,)?) => { vec![$($arg.to_string()),*] };
}

/// Resolves the repository root containing `path`.
///
/// Every other call runs from this directory. `git status` reports paths
/// relative to the repository root while a plain `git add <path>` resolves
/// relative to the working directory, so opening a *subfolder* of a repository
/// produced a status list whose entries could never be staged — the failure
/// surfaced as "pathspec did not match any files".
async fn repo_root(path: &str) -> Result<String, String> {
    let out = git(args!["rev-parse", "--show-toplevel"], path.to_string()).await?;
    let root = out.trim().to_string();
    if root.is_empty() {
        return Err("Not inside a git repository".to_string());
    }
    Ok(root)
}

#[tauri::command]
pub async fn git_is_available() -> Result<bool, String> {
    Ok(git(args!["--version"], ".".to_string()).await.is_ok())
}

/// The name git will put on the next commit, if one is configured.
#[tauri::command]
pub async fn git_user_name(path: Option<String>) -> Result<Option<String>, String> {
    let cwd = path.unwrap_or_else(|| ".".to_string());
    match git(args!["config", "--get", "user.name"], cwd).await {
        Ok(name) => {
            let trimmed = name.trim().to_string();
            if trimmed.is_empty() {
                Ok(None)
            } else {
                Ok(Some(trimmed))
            }
        }
        Err(_) => Ok(None),
    }
}

#[tauri::command]
pub async fn git_is_repo(path: String) -> Result<bool, String> {
    Ok(git(args!["rev-parse", "--is-inside-work-tree"], path)
        .await
        .map(|out| out.trim() == "true")
        .unwrap_or(false))
}

const SANDBOX_RECORD_WORKFLOW_YAML: &str = r#"name: Record Sandboxes

on:
  workflow_dispatch:
    inputs:
      demo:
        description: Optional demo folder name to record
        required: false
        type: string
        default: ''

permissions:
  contents: write

jobs:
  record:
    uses: Frontmatter-app/frontmattercode/.github/workflows/record-sandbox.yml@main
    with:
      demo: ${{ inputs.demo }}
"#;

/// Writes `.github/workflows/record-sandbox.yml` inside a verified git
/// repository, avoiding broad `.github/**` write permissions in the webview
/// capability scope and working across macOS, Windows, and Linux paths.
#[tauri::command]
pub async fn setup_sandbox_record_workflow(workspace_path: String) -> Result<String, String> {
    let root = Path::new(&workspace_path);
    if !root.is_dir() {
        return Err("Workspace path is not a directory".to_string());
    }
    if !git_is_repo(workspace_path.clone()).await? {
        return Err("Workspace is not a git repository".to_string());
    }

    let workflow_dir = root.join(".github").join("workflows");
    std::fs::create_dir_all(&workflow_dir).map_err(|e| e.to_string())?;
    let workflow_file = workflow_dir.join("record-sandbox.yml");
    std::fs::write(&workflow_file, SANDBOX_RECORD_WORKFLOW_YAML).map_err(|e| e.to_string())?;
    Ok(workflow_file.to_string_lossy().to_string())
}

/// Makes sure the workspace's own storage is never committed.
///
/// `.app` holds the workspace SQLite database and its write-ahead log. Only
/// freshly initialised repositories got an ignore entry, so opening a folder
/// that was *already* a repository committed a churning binary on every save.
fn ensure_gitignore_entries(root: &str) -> Result<(), String> {
    let ignore_path = Path::new(root).join(".gitignore");
    let existing = std::fs::read_to_string(&ignore_path).unwrap_or_default();

    // `.app/` only. Whether `.DS_Store` belongs in a repository is the
    // project's business, and adding it uninvited put an unexplained diff in
    // repositories this app merely opened.
    let required = [".app/"];
    let missing: Vec<&str> = required
        .iter()
        .filter(|entry| !existing.lines().any(|line| line.trim() == **entry))
        .copied()
        .collect();

    if missing.is_empty() {
        return Ok(());
    }

    let mut next = existing;
    if !next.is_empty() && !next.ends_with('\n') {
        next.push('\n');
    }
    for entry in missing {
        next.push_str(entry);
        next.push('\n');
    }
    std::fs::write(&ignore_path, next).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn git_init(path: String) -> Result<(), String> {
    git(args!["init"], path.clone()).await?;
    let root = repo_root(&path).await.unwrap_or(path);
    ensure_gitignore_entries(&root)
}

/// Adds the workspace's ignore entries to an existing repository.
#[tauri::command]
pub async fn git_ensure_ignores(path: String) -> Result<(), String> {
    let root = repo_root(&path).await?;
    ensure_gitignore_entries(&root)
}

/// Splits `git status --porcelain -z` output into its NUL-separated records.
fn parse_status_records(raw: &str) -> Vec<String> {
    raw.split('\0')
        .filter(|record| !record.is_empty())
        .map(|record| record.to_string())
        .collect()
}

fn parse_status(raw: &str) -> GitStatus {
    let records = parse_status_records(raw);
    let mut entries = Vec::new();
    let mut branch = String::new();
    let mut ahead = 0u32;
    let mut behind = 0u32;

    let mut index = 0usize;
    while index < records.len() {
        let record = &records[index];
        index += 1;

        if let Some(rest) = record.strip_prefix("## ") {
            // `## main...origin/main [ahead 2, behind 3]` — the tracking counts
            // live in the bracketed tail, not in the comma-split head. Reading
            // them positionally meant `ahead` was only ever parsed when it was
            // the *second* field, so it always came back as zero.
            let (head, tracking) = match rest.split_once('[') {
                Some((head, tail)) => (head, tail.trim_end_matches(']')),
                None => (rest, ""),
            };

            let branch_raw = head.split("...").next().unwrap_or("").trim().to_string();
            branch = branch_raw
                .strip_prefix("No commits yet on ")
                .unwrap_or(&branch_raw)
                .trim()
                .to_string();

            for part in tracking.split(',') {
                let part = part.trim();
                if let Some(value) = part.strip_prefix("ahead ") {
                    ahead = value.trim().parse().unwrap_or(0);
                }
                if let Some(value) = part.strip_prefix("behind ") {
                    behind = value.trim().parse().unwrap_or(0);
                }
            }
            continue;
        }

        if record.len() < 4 {
            continue;
        }

        let status_x = &record[0..1];
        let status_y = &record[1..2];
        let file_path = record[3..].to_string();

        // A rename or copy is reported as two records: the new path, then the
        // old one. Reading only the first record left the entry holding the
        // literal text "old -> new", which never matched a real file.
        if (status_x == "R" || status_x == "C") && index < records.len() {
            index += 1;
        }

        if status_x != " " && status_x != "?" {
            entries.push(GitStatusEntry {
                path: file_path.clone(),
                staged: true,
                status: format!("{status_x}{status_y}"),
            });
        }
        if status_y != " " {
            entries.push(GitStatusEntry {
                path: file_path,
                staged: false,
                status: status_y.to_string(),
            });
        }
    }

    GitStatus {
        branch,
        ahead,
        behind,
        dirty: !entries.is_empty(),
        entries,
    }
}

#[tauri::command]
pub async fn git_status(path: String) -> Result<GitStatus, String> {
    let root = repo_root(&path).await?;
    let raw = git(args!["status", "--porcelain=v1", "-z", "-b"], root).await?;
    Ok(parse_status(&raw))
}

#[tauri::command]
pub async fn git_add(path: String, files: Vec<String>) -> Result<(), String> {
    let root = repo_root(&path).await?;
    if files.is_empty() {
        git(args!["add", "-A"], root).await?;
    } else {
        // One process for the whole set rather than one per file.
        let mut command = args!["add", "--"];
        command.extend(files);
        git(command, root).await?;
    }
    Ok(())
}

#[tauri::command]
pub async fn git_unstage(path: String, files: Vec<String>) -> Result<(), String> {
    let root = repo_root(&path).await?;

    let (restore, remove) = if files.is_empty() {
        (
            args!["restore", "--staged", "."],
            args!["rm", "--cached", "-r", "."],
        )
    } else {
        let mut restore = args!["restore", "--staged", "--"];
        restore.extend(files.clone());
        let mut remove = args!["rm", "--cached", "-r", "--"];
        remove.extend(files);
        (restore, remove)
    };

    // `restore --staged` fails before the first commit, where there is no HEAD
    // to restore from; `rm --cached` is the pre-commit equivalent.
    if git(restore, root.clone()).await.is_err() {
        git(remove, root).await?;
    }
    Ok(())
}

/// Commits the index, or — when `files` is given — only those paths.
///
/// The per-document "commit this file" action in the history panel needs the
/// second form: without the pathspec, whatever else happened to be staged in
/// the workspace rode along in a commit titled for one document.
#[tauri::command]
pub async fn git_commit(
    path: String,
    message: String,
    files: Option<Vec<String>>,
) -> Result<String, String> {
    let root = repo_root(&path).await?;
    let mut command = args!["commit", "-m", message];
    if let Some(files) = files.filter(|f| !f.is_empty()) {
        command.push("--".to_string());
        command.extend(files);
    }
    let output = git(command, root).await?;
    Ok(output.lines().last().unwrap_or("").to_string())
}

/// The commit HEAD points at, or an empty string before the first commit.
///
/// Cheap enough to read on every status refresh, which is the point: history
/// only needs refetching when this value changes, not whenever a file is saved
/// or staged.
#[tauri::command]
pub async fn git_head(path: String) -> Result<String, String> {
    let root = repo_root(&path).await?;
    Ok(git(args!["rev-parse", "--verify", "-q", "HEAD"], root)
        .await
        .map(|out| out.trim().to_string())
        .unwrap_or_default())
}

/// Hashes of commits reachable from HEAD that no remote-tracking branch has.
///
/// Compared against all remotes rather than the upstream, so a freshly created
/// branch with no upstream still reports what has not been published. With no
/// remote at all the answer is empty — labelling every commit "unpushed" in a
/// purely local repository would be noise.
#[tauri::command]
pub async fn git_unpushed(path: String) -> Result<Vec<String>, String> {
    let root = repo_root(&path).await?;
    let remotes = git(args!["remote"], root.clone()).await.unwrap_or_default();
    if remotes.trim().is_empty() {
        return Ok(vec![]);
    }
    let out = git(
        args!["rev-list", "--max-count=500", "HEAD", "--not", "--remotes"],
        root,
    )
    .await
    .unwrap_or_default();
    Ok(out
        .lines()
        .map(|l| l.trim().to_string())
        .filter(|l| !l.is_empty())
        .collect())
}

/// Pushes, optionally to a named remote and branch.
///
/// Both were previously hardcoded: the command took no arguments and `origin`
/// was assumed at the call site, so a repository with a differently-named
/// remote, or a push to anything but the tracked branch, was not expressible.
#[tauri::command]
pub async fn git_push(
    path: String,
    remote: Option<String>,
    branch: Option<String>,
    token: Option<String>,
) -> Result<(), String> {
    let root = repo_root(&path).await?;
    let mut command = args!["push"];
    if let Some(name) = remote {
        command.push(name);
        if let Some(target) = branch {
            command.push(target);
        }
    }
    git_auth(
        command,
        root,
        token.or_else(crate::commands::credentials::stored_forge_token),
    )
    .await?;
    Ok(())
}

#[tauri::command]
pub async fn git_pull(
    path: String,
    remote: Option<String>,
    branch: Option<String>,
    token: Option<String>,
) -> Result<(), String> {
    let root = repo_root(&path).await?;
    let mut command = args!["pull"];
    if let Some(name) = remote {
        command.push(name);
        if let Some(target) = branch {
            command.push(target);
        }
    }
    git_auth(
        command,
        root,
        token.or_else(crate::commands::credentials::stored_forge_token),
    )
    .await?;
    Ok(())
}

/// Parses `git log -z --format=%H%x1f%h%x1f%s%x1f%an%x1f%aI` output.
///
/// Records end in NUL and fields are split on the ASCII unit separator, so a
/// subject or author name containing `|` — which the previous format could not
/// tell from a field boundary — survives intact.
fn parse_log(raw: &str) -> Vec<GitCommit> {
    raw.split('\0')
        .filter_map(|record| {
            let record = record.trim_start_matches('\n');
            if record.is_empty() {
                return None;
            }
            let mut parts = record.splitn(5, '\u{1f}');
            Some(GitCommit {
                hash: parts.next()?.to_string(),
                short_hash: parts.next()?.to_string(),
                message: parts.next()?.to_string(),
                author: parts.next()?.to_string(),
                date: parts.next()?.to_string(),
            })
        })
        .collect()
}

/// A repository with no commits yet has no history; that is not a failure.
fn is_empty_history_error(message: &str) -> bool {
    message.contains("does not have any commits yet")
        || message.contains("unknown revision")
        || message.contains("bad default revision")
}

/// Commit history, optionally for one file and optionally one page of it.
///
/// `--follow` is applied to a single file so a renamed document keeps the
/// history it had under its old name. Dates are strict ISO 8601 (`%aI`): the
/// old `%ai` form (`2024-01-01 10:00:00 +0100`) is not something WebKit's
/// `Date` parses, which is what this app's webview runs on macOS.
#[tauri::command]
pub async fn git_log(
    path: String,
    file_path: Option<String>,
    limit: Option<u32>,
    skip: Option<u32>,
) -> Result<Vec<GitCommit>, String> {
    let root = repo_root(&path).await?;
    let mut command = args!["log", "-z", "--format=%H%x1f%h%x1f%s%x1f%an%x1f%aI"];
    if let Some(n) = limit {
        command.push(format!("--max-count={n}"));
    }
    if let Some(n) = skip.filter(|n| *n > 0) {
        command.push(format!("--skip={n}"));
    }
    if let Some(file) = file_path {
        let repo_rel = to_repo_rel(&root, &file);
        command.push("--follow".to_string());
        command.push("--".to_string());
        command.push(repo_rel);
    }

    match git(command, root).await {
        Ok(out) => Ok(parse_log(&out)),
        Err(e) if is_empty_history_error(&e) => Ok(vec![]),
        Err(e) => Err(e),
    }
}

#[tauri::command]
pub async fn git_branches(path: String) -> Result<Vec<GitBranch>, String> {
    let root = repo_root(&path).await?;
    let raw = git(args!["branch", "--list"], root).await?;
    let mut branches = Vec::new();
    for line in raw.lines() {
        let current = line.starts_with('*');
        let name = line.trim_start_matches("* ").trim().to_string();
        if !name.is_empty() {
            branches.push(GitBranch { name, current });
        }
    }
    Ok(branches)
}

#[tauri::command]
pub async fn git_current_branch(path: String) -> Result<String, String> {
    let Ok(root) = repo_root(&path).await else {
        return Ok("main".to_string());
    };
    let out = match git(args!["rev-parse", "--abbrev-ref", "HEAD"], root).await {
        Ok(out) => out.trim().to_string(),
        Err(_) => return Ok("main".to_string()),
    };
    Ok(out)
}

#[tauri::command]
pub async fn git_checkout(path: String, branch: String) -> Result<(), String> {
    let root = repo_root(&path).await?;
    git(args!["checkout", branch], root).await?;
    Ok(())
}

#[tauri::command]
pub async fn git_create_branch(path: String, name: String) -> Result<(), String> {
    let root = repo_root(&path).await?;
    git(args!["branch", name], root).await?;
    Ok(())
}

/// Fetches, then compares HEAD with its upstream.
///
/// This performs network I/O, so it is deliberately separate from `git_status`
/// and is called on its own slow cadence rather than on every refresh.
#[tauri::command]
pub async fn git_has_remote_changes(path: String) -> Result<bool, String> {
    let root = repo_root(&path).await?;
    if git(args!["fetch"], root.clone()).await.is_err() {
        return Ok(false);
    }
    let local = match git(args!["rev-parse", "@"], root.clone()).await {
        Ok(out) => out.trim().to_string(),
        Err(_) => return Ok(false),
    };
    let remote = git(args!["rev-parse", "@{u}"], root).await;
    Ok(remote.map(|r| r.trim() != local).unwrap_or(false))
}

#[tauri::command]
pub async fn git_has_remote(path: String) -> Result<bool, String> {
    let root = repo_root(&path).await?;
    let out = git(args!["remote"], root).await?;
    Ok(!out.trim().is_empty())
}

#[tauri::command]
pub async fn git_read_gitignore(path: String) -> Result<Vec<String>, String> {
    let root = repo_root(&path).await.unwrap_or(path);
    let ignore_path = Path::new(&root).join(".gitignore");
    if !ignore_path.exists() {
        return Ok(vec![]);
    }
    let content = std::fs::read_to_string(&ignore_path).map_err(|e| e.to_string())?;
    Ok(content.lines().map(|l| l.to_string()).collect())
}

#[tauri::command]
pub async fn git_write_gitignore(path: String, patterns: Vec<String>) -> Result<(), String> {
    let root = repo_root(&path).await.unwrap_or(path);
    let ignore_path = Path::new(&root).join(".gitignore");
    std::fs::write(&ignore_path, patterns.join("\n") + "\n").map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn git_show_file(
    path: String,
    commit: String,
    file_path: String,
) -> Result<String, String> {
    let root = repo_root(&path).await?;
    let repo_rel = to_repo_rel(&root, &file_path);
    git(args!["show", format!("{commit}:{repo_rel}")], root).await
}

#[tauri::command]
pub async fn git_add_remote(path: String, name: String, url: String) -> Result<(), String> {
    let root = repo_root(&path).await?;
    git(args!["remote", "add", name, url], root).await?;
    Ok(())
}

/// The repository root containing `path`, or an empty string when there is none.
///
/// The workspace folder and the repository root are not always the same
/// directory — opening a subfolder of a repository is ordinary. Committing
/// through a provider's API addresses files by their path *within the
/// repository*, so a caller that measures paths from the workspace folder
/// instead would write `chapter.md` where the repository holds
/// `book/chapter.md`, creating a second file rather than updating the one it
/// was editing.
#[tauri::command]
pub async fn git_repo_root(path: String) -> Result<String, String> {
    Ok(repo_root(&path).await.unwrap_or_default())
}

#[tauri::command]
pub async fn git_get_remote_url(path: String) -> Result<String, String> {
    let Ok(root) = repo_root(&path).await else {
        return Ok(String::new());
    };
    Ok(git(args!["remote", "get-url", "origin"], root)
        .await
        .unwrap_or_default()
        .trim()
        .to_string())
}

#[tauri::command]
pub async fn git_diff(
    path: String,
    file_path: String,
    staged: Option<bool>,
) -> Result<String, String> {
    let root = repo_root(&path).await?;
    let repo_rel = to_repo_rel(&root, &file_path);
    let mut command = args!["diff"];
    if staged.unwrap_or(false) {
        command.push("--cached".to_string());
    }
    command.push("--".to_string());
    command.push(repo_rel);
    git(command, root).await
}

#[tauri::command]
pub async fn git_discard(path: String, files: Vec<String>) -> Result<(), String> {
    let root = repo_root(&path).await?;
    if files.is_empty() {
        git(args!["restore", "--worktree", "."], root.clone()).await?;
        git(args!["clean", "-fd"], root).await?;
    } else {
        let rel_files: Vec<String> = files.iter().map(|f| to_repo_rel(&root, f)).collect();
        let mut restore_cmd = args!["restore", "--worktree", "--"];
        restore_cmd.extend(rel_files.clone());
        let restore_res = git(restore_cmd, root.clone()).await;

        let mut clean_cmd = args!["clean", "-fd", "--"];
        clean_cmd.extend(rel_files);
        let clean_res = git(clean_cmd, root).await;

        if let (Err(e1), Err(e2)) = (restore_res, clean_res) {
            return Err(format!("{e1}; {e2}"));
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn git_undo_commit(path: String) -> Result<(), String> {
    let root = repo_root(&path).await?;
    git(args!["reset", "--soft", "HEAD~1"], root).await?;
    Ok(())
}

#[tauri::command]
pub async fn git_fetch(path: String, token: Option<String>) -> Result<(), String> {
    let root = repo_root(&path).await?;
    git_auth(
        args!["fetch", "--all"],
        root,
        token.or_else(crate::commands::credentials::stored_forge_token),
    )
    .await?;
    Ok(())
}

fn to_repo_rel(root: &str, file_path: &str) -> String {
    let root_path = Path::new(root);
    let file = Path::new(file_path);
    if let Ok(rel) = file.strip_prefix(root_path) {
        rel.to_string_lossy().to_string()
    } else {
        file_path.trim_start_matches('/').to_string()
    }
}

/// Creates a lightweight checkpoint commit on the private `refs/frontmatter/checkpoints` ref.
/// This stores version history in git's object database without touching HEAD or the user's branch.
#[tauri::command]
pub async fn git_create_checkpoint(
    path: String,
    file_path: String,
    label: Option<String>,
) -> Result<GitCommit, String> {
    let root = repo_root(&path).await?;
    let repo_rel = to_repo_rel(&root, &file_path);
    let ref_name = "refs/frontmatter/checkpoints";
    let parent = git(args!["rev-parse", "-q", "--verify", ref_name], root.clone())
        .await
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    let tmp_index = format!("{}/.git/fm_cp_index_{}", root, uuid::Uuid::new_v4());

    // 0. Seed the temporary index from the previous checkpoint tree so other
    //    files' checkpoints are not wiped out from the tip tree.
    if let Some(ref p) = parent {
        let mut read_tree_cmd = Command::new("git");
        read_tree_cmd
            .args(["read-tree", p])
            .current_dir(&root)
            .env("GIT_INDEX_FILE", &tmp_index)
            .env("GIT_TERMINAL_PROMPT", "0")
            .env("GIT_OPTIONAL_LOCKS", "0");
        let _ = tokio::task::spawn_blocking(move || read_tree_cmd.output())
            .await
            .map_err(|e| e.to_string())?;
    }

    // 1. Add file to temporary index (respecting .gitignore)
    let mut add_cmd = Command::new("git");
    add_cmd
        .args(["add", "--", &repo_rel])
        .current_dir(&root)
        .env("GIT_INDEX_FILE", &tmp_index)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_OPTIONAL_LOCKS", "0");
    let out = tokio::task::spawn_blocking(move || add_cmd.output())
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())?;
    if !out.status.success() {
        let _ = std::fs::remove_file(&tmp_index);
        return Err(String::from_utf8_lossy(&out.stderr).to_string());
    }

    // 2. Write tree from temporary index
    let mut tree_cmd = Command::new("git");
    tree_cmd
        .args(["write-tree"])
        .current_dir(&root)
        .env("GIT_INDEX_FILE", &tmp_index)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_OPTIONAL_LOCKS", "0");
    let tree_out = tokio::task::spawn_blocking(move || tree_cmd.output())
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())?;
    let _ = std::fs::remove_file(&tmp_index);
    if !tree_out.status.success() {
        return Err(String::from_utf8_lossy(&tree_out.stderr).to_string());
    }
    let tree_sha = String::from_utf8_lossy(&tree_out.stdout).trim().to_string();

    // 3. Create commit
    let msg = label.unwrap_or_else(|| "Checkpoint".to_string());
    let mut commit_args = args!["commit-tree", tree_sha];
    if let Some(p) = parent {
        commit_args.push("-p".to_string());
        commit_args.push(p);
    }
    commit_args.push("-m".to_string());
    commit_args.push(msg);
    let commit_sha = git(commit_args, root.clone()).await?.trim().to_string();

    // 5. Update ref
    git(args!["update-ref", ref_name, &commit_sha], root.clone()).await?;

    // 6. Return parsed commit
    let log_raw = git(
        args![
            "log",
            "-1",
            "-z",
            "--format=%H%x1f%h%x1f%s%x1f%an%x1f%aI",
            &commit_sha
        ],
        root,
    )
    .await?;
    let commits = parse_log(&log_raw);
    commits
        .into_iter()
        .next()
        .ok_or_else(|| "Failed to parse created checkpoint".to_string())
}

#[tauri::command]
pub async fn git_checkpoint_log(
    path: String,
    file_path: Option<String>,
) -> Result<Vec<GitCommit>, String> {
    let root = repo_root(&path).await?;
    let ref_name = "refs/frontmatter/checkpoints";
    if git(args!["rev-parse", "-q", "--verify", ref_name], root.clone())
        .await
        .is_err()
    {
        return Ok(vec![]);
    }
    let mut command = args![
        "log",
        "-z",
        "--format=%H%x1f%h%x1f%s%x1f%an%x1f%aI",
        ref_name
    ];
    if let Some(file) = file_path {
        let repo_rel = to_repo_rel(&root, &file);
        command.push("--follow".to_string());
        command.push("--".to_string());
        command.push(repo_rel);
    }
    match git(command, root).await {
        Ok(out) => Ok(parse_log(&out)),
        Err(e) if is_empty_history_error(&e) => Ok(vec![]),
        Err(e) => Err(e),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_log_records_with_separators_in_the_subject() {
        let raw = "aaa\u{1f}aa\u{1f}fix a|b\u{1f}Ada\u{1f}2024-01-02T03:04:05+01:00\0\
                   bbb\u{1f}bb\u{1f}second\u{1f}Bob\u{1f}2024-01-01T00:00:00+00:00\0";
        let commits = parse_log(raw);
        assert_eq!(commits.len(), 2);
        assert_eq!(commits[0].message, "fix a|b");
        assert_eq!(commits[0].date, "2024-01-02T03:04:05+01:00");
        assert_eq!(commits[1].short_hash, "bb");
    }

    #[test]
    fn empty_log_output_parses_to_no_commits() {
        assert!(parse_log("").is_empty());
    }

    #[test]
    fn recognises_the_empty_repository_errors() {
        assert!(is_empty_history_error(
            "fatal: your current branch 'main' does not have any commits yet"
        ));
        assert!(!is_empty_history_error("fatal: not a git repository"));
    }

    #[test]
    fn parses_branch_and_tracking_counts() {
        let raw = "## main...origin/main [ahead 2, behind 3]\0";
        let status = parse_status(raw);
        assert_eq!(status.branch, "main");
        assert_eq!(status.ahead, 2);
        assert_eq!(status.behind, 3);
    }

    #[test]
    fn parses_branch_before_first_commit() {
        let raw = "## No commits yet on main\0?? notes.md\0";
        let status = parse_status(raw);
        assert_eq!(status.branch, "main");
        assert_eq!(status.entries.len(), 1);
        assert!(!status.entries[0].staged);
    }

    #[test]
    fn keeps_non_ascii_paths_intact() {
        let raw = "## main\0 M caf\u{e9}.md\0";
        let status = parse_status(raw);
        assert_eq!(status.entries[0].path, "caf\u{e9}.md");
    }

    #[test]
    fn reads_rename_records_as_the_new_path() {
        // A rename emits the new path, then the old path as a separate record.
        let raw = "## main\0R  new.md\0old.md\0 M other.md\0";
        let status = parse_status(raw);
        let paths: Vec<&str> = status.entries.iter().map(|e| e.path.as_str()).collect();
        assert_eq!(paths, vec!["new.md", "other.md"]);
        assert!(status.entries[0].staged);
    }

    #[test]
    fn reports_a_file_staged_and_modified_twice() {
        let raw = "## main\0MM chapter.md\0";
        let status = parse_status(raw);
        assert_eq!(status.entries.len(), 2);
        assert!(status.entries.iter().any(|e| e.staged));
        assert!(status.entries.iter().any(|e| !e.staged));
    }

    #[test]
    fn adds_missing_ignore_entries_without_dropping_existing_ones() {
        let dir =
            std::env::temp_dir().join(format!("frontmatter_gitignore_{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join(".gitignore"), "node_modules/\n").unwrap();

        ensure_gitignore_entries(&dir.to_string_lossy()).unwrap();

        let content = std::fs::read_to_string(dir.join(".gitignore")).unwrap();
        assert!(content.contains("node_modules/"));
        assert!(content.contains(".app/"));
        // `.DS_Store` is deliberately not added. The workspace database is the
        // app's own artifact and must never be committed; whether a project
        // ignores macOS metadata is the project's decision, and adding it put
        // an unexplained diff in repositories this app merely opened.
        assert!(!content.contains(".DS_Store"));
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn does_not_duplicate_existing_ignore_entries() {
        let dir =
            std::env::temp_dir().join(format!("frontmatter_gitignore2_{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join(".gitignore"), ".app/\n.DS_Store\n").unwrap();

        ensure_gitignore_entries(&dir.to_string_lossy()).unwrap();

        let content = std::fs::read_to_string(dir.join(".gitignore")).unwrap();
        assert_eq!(content.matches(".app/").count(), 1);
        // An entry the project already chose is left exactly as it is.
        assert_eq!(content.matches(".DS_Store").count(), 1);
        std::fs::remove_dir_all(&dir).ok();
    }
}
