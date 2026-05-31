use serde::{Deserialize, Serialize};
use std::{
    collections::HashSet,
    env,
    fs,
    io::Write,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    time::{SystemTime, UNIX_EPOCH},
};
use tauri::{AppHandle, Manager};

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

const PROJECTS_FILE: &str = "projects.json";
const SETTINGS_FILE: &str = "settings.json";
#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x08000000;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ManagedProject {
    id: String,
    name: String,
    path: String,
    last_opened: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ProjectSummary {
    id: String,
    name: String,
    path: String,
    is_git: bool,
    is_unity: bool,
    unity_version: Option<String>,
    last_opened: Option<String>,
    sync_error: Option<String>,
    git: Option<GitStatus>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct GitStatus {
    branch: Option<String>,
    upstream: Option<String>,
    ahead: u32,
    behind: u32,
    staged: u32,
    unstaged: u32,
    untracked: u32,
    conflicts: u32,
    dirty: bool,
    detached: bool,
    head_sha: Option<String>,
    tags_at_head: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct GitBranchRow {
    name: String,
    current: bool,
    upstream: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct GitTagRow {
    name: String,
    points_at_head: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct GitCommitRow {
    hash: String,
    short_hash: String,
    author: String,
    relative_time: String,
    subject: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct GitCommitDetail {
    hash: String,
    short_hash: String,
    author: String,
    author_email: String,
    authored_at: String,
    relative_time: String,
    subject: String,
    body: String,
    files: Vec<GitCommitFile>,
    additions: u32,
    deletions: u32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct GitCommitFile {
    path: String,
    additions: Option<u32>,
    deletions: Option<u32>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct GitFileDiff {
    path: String,
    title: String,
    patch: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct GitChangeRow {
    path: String,
    status: String,
    staged: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct UnityEditor {
    version: String,
    path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct AppSettings {
    default_clone_parent: Option<String>,
    parent_repo_url: Option<String>,
    #[serde(default)]
    git_tokens: Vec<GitTokenProfile>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct GitTokenProfile {
    id: String,
    label: String,
    host: String,
    username: String,
    created_at: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct GitTokenInput {
    label: String,
    host: String,
    username: String,
    token: String,
}

#[tauri::command]
fn pick_project_folder() -> Result<Option<String>, String> {
    Ok(rfd::FileDialog::new()
        .set_title("Select project folder")
        .pick_folder()
        .map(|path| path.to_string_lossy().to_string()))
}

#[tauri::command]
fn load_projects(app: AppHandle) -> Result<Vec<ProjectSummary>, String> {
    let projects = read_projects(&app)?;
    projects
        .iter()
        .map(|project| summarize_project_path(Path::new(&project.path), project.last_opened.clone(), None))
        .collect()
}

#[tauri::command]
fn add_project(app: AppHandle, path: String) -> Result<ProjectSummary, String> {
    let canonical = canonical_project_path(&path)?;
    let id = project_id(&canonical);
    let mut projects = read_projects(&app)?;

    if !projects.iter().any(|project| project.id == id) {
        projects.push(ManagedProject {
            id,
            name: project_name(&canonical),
            path: canonical.to_string_lossy().to_string(),
            last_opened: None,
        });
        write_projects(&app, &projects)?;
    }

    summarize_project_path(&canonical, None, None)
}

#[tauri::command]
fn remove_project(app: AppHandle, id: String) -> Result<Vec<ProjectSummary>, String> {
    let mut projects = read_projects(&app)?;
    projects.retain(|project| project.id != id);
    write_projects(&app, &projects)?;

    projects
        .iter()
        .map(|project| summarize_project_path(Path::new(&project.path), project.last_opened.clone(), None))
        .collect()
}

#[tauri::command]
fn refresh_project(path: String) -> Result<ProjectSummary, String> {
    let canonical = canonical_project_path(&path)?;
    summarize_project_path(&canonical, None, None)
}

#[tauri::command]
fn fetch_all_projects(app: AppHandle) -> Result<Vec<ProjectSummary>, String> {
    let projects = read_projects(&app)?;
    projects
        .iter()
        .map(|project| {
            let path = Path::new(&project.path);
            let sync_error = if is_git_repo(path) {
                run_git(&project.path, &["fetch", "--all", "--prune"]).err()
            } else {
                None
            };
            summarize_project_path(path, project.last_opened.clone(), sync_error)
        })
        .collect()
}

#[tauri::command]
fn load_settings(app: AppHandle) -> Result<AppSettings, String> {
    read_settings(&app)
}

#[tauri::command]
fn save_settings(app: AppHandle, settings: AppSettings) -> Result<AppSettings, String> {
    let normalized = AppSettings {
        default_clone_parent: non_empty(settings.default_clone_parent),
        parent_repo_url: non_empty(settings.parent_repo_url),
        git_tokens: settings.git_tokens,
    };
    write_settings(&app, &normalized)?;
    Ok(normalized)
}

#[tauri::command]
fn save_git_token(app: AppHandle, input: GitTokenInput) -> Result<AppSettings, String> {
    let host = normalize_host(&input.host)?;
    let username = input.username.trim().to_string();
    let token = input.token.trim().to_string();

    if username.is_empty() {
        return Err("Git token username is empty.".to_string());
    }
    if token.is_empty() {
        return Err("Git token is empty.".to_string());
    }

    approve_git_credential(&host, &username, &token)?;

    let mut settings = read_settings(&app)?;
    let id = token_profile_id(&host, &username);
    settings.git_tokens.retain(|profile| profile.id != id);
    settings.git_tokens.push(GitTokenProfile {
        id,
        label: if input.label.trim().is_empty() {
            format!("{username}@{host}")
        } else {
            input.label.trim().to_string()
        },
        host,
        username,
        created_at: current_timestamp(),
    });
    write_settings(&app, &settings)?;
    Ok(settings)
}

#[tauri::command]
fn delete_git_token(app: AppHandle, id: String) -> Result<AppSettings, String> {
    let mut settings = read_settings(&app)?;
    if let Some(profile) = settings.git_tokens.iter().find(|profile| profile.id == id) {
        let _ = reject_git_credential(&profile.host, &profile.username);
    }
    settings.git_tokens.retain(|profile| profile.id != id);
    write_settings(&app, &settings)?;
    Ok(settings)
}

#[tauri::command]
fn git_branches(path: String) -> Result<Vec<GitBranchRow>, String> {
    let output = run_git(
        &path,
        &[
            "branch",
            "--format=%(refname:short)%1f%(HEAD)%1f%(upstream:short)",
        ],
    )?;

    Ok(output
        .lines()
        .filter_map(|line| {
            let parts: Vec<&str> = line.split('\u{1f}').collect();
            let name = parts.first()?.trim();
            if name.is_empty() {
                return None;
            }

            Some(GitBranchRow {
                name: name.to_string(),
                current: parts.get(1).map(|value| value.trim() == "*").unwrap_or(false),
                upstream: parts
                    .get(2)
                    .map(|value| value.trim())
                    .filter(|value| !value.is_empty())
                    .map(ToOwned::to_owned),
            })
        })
        .collect())
}

#[tauri::command]
fn git_tags(path: String) -> Result<Vec<GitTagRow>, String> {
    let points_at_head: HashSet<String> = run_git(&path, &["tag", "--points-at", "HEAD"])?
        .lines()
        .map(|line| line.trim().to_string())
        .filter(|line| !line.is_empty())
        .collect();
    let output = run_git(&path, &["tag", "--sort=-creatordate", "--format=%(refname:short)"])?;

    Ok(output
        .lines()
        .take(80)
        .map(|line| line.trim().to_string())
        .filter(|line| !line.is_empty())
        .map(|name| GitTagRow {
            points_at_head: points_at_head.contains(&name),
            name,
        })
        .collect())
}

#[tauri::command]
fn git_changed_files(path: String) -> Result<Vec<GitChangeRow>, String> {
    let output = run_git(&path, &["status", "--porcelain=v1"])?;
    let mut rows = Vec::new();

    for line in output.lines() {
        if let Some(row) = parse_change_row(line) {
            rows.extend(row);
        }
    }

    Ok(rows)
}

fn parse_change_row(line: &str) -> Option<Vec<GitChangeRow>> {
            if line.len() < 3 {
                return None;
            }

            let status = line.get(0..2).unwrap_or("  ").to_string();
            let raw_path = line.get(3..).unwrap_or("").trim();
            let path = raw_path.rsplit(" -> ").next().unwrap_or(raw_path).to_string();
            let mut chars = status.chars();
            let index = chars.next().unwrap_or(' ');
            let worktree = chars.next().unwrap_or(' ');
            let mut rows = Vec::new();

            if status == "??" {
                rows.push(GitChangeRow {
                    path,
                    status,
                    staged: false,
                });
                return Some(rows);
            }

            if index != ' ' {
                rows.push(GitChangeRow {
                    path: path.clone(),
                    status: format!("{index} "),
                    staged: true,
                });
            }

            if worktree != ' ' {
                rows.push(GitChangeRow {
                    path,
                    status: format!(" {worktree}"),
                    staged: false,
                });
            }

            Some(rows)
}

#[tauri::command]
fn git_file_diff(path: String, file: String, staged: Option<bool>) -> Result<GitFileDiff, String> {
    let file = normalize_file_arg(&file)?;
    let is_staged = staged.unwrap_or(false);
    let args = if is_staged {
        vec![
            "diff".to_string(),
            "--cached".to_string(),
            "--no-ext-diff".to_string(),
            "--".to_string(),
            file.clone(),
        ]
    } else {
        vec![
            "diff".to_string(),
            "--no-ext-diff".to_string(),
            "--".to_string(),
            file.clone(),
        ]
    };
    let mut patch = run_git_owned(&path, args)?;

    if patch.trim().is_empty() && !is_staged {
        patch = untracked_file_patch(&path, &file).unwrap_or_default();
    }

    Ok(GitFileDiff {
        title: if is_staged {
            format!("Staged: {file}")
        } else {
            format!("Changes: {file}")
        },
        path: file,
        patch,
    })
}

#[tauri::command]
fn git_log(path: String, limit: Option<u32>) -> Result<Vec<GitCommitRow>, String> {
    let count = limit.unwrap_or(24).clamp(1, 100).to_string();
    let output = run_git(
        &path,
        &[
            "log",
            "-n",
            &count,
            "--pretty=format:%H%x1f%h%x1f%an%x1f%ar%x1f%s",
        ],
    )?;

    Ok(output
        .lines()
        .filter_map(|line| {
            let parts: Vec<&str> = line.split('\u{1f}').collect();
            if parts.len() < 5 {
                return None;
            }
            Some(GitCommitRow {
                hash: parts[0].to_string(),
                short_hash: parts[1].to_string(),
                author: parts[2].to_string(),
                relative_time: parts[3].to_string(),
                subject: parts[4].to_string(),
            })
        })
        .collect())
}

fn git_commit_files(path: &str, hash: &str) -> Result<Vec<GitCommitFile>, String> {
    let output = run_git(
        path,
        &["show", "--numstat", "--format=", "--find-renames", hash],
    )?;

    Ok(output
        .lines()
        .filter_map(|line| {
            let mut parts = line.split('\t');
            let additions = parse_numstat(parts.next()?);
            let deletions = parse_numstat(parts.next()?);
            let file_path = parts.collect::<Vec<&str>>().join("\t");
            if file_path.trim().is_empty() {
                return None;
            }

            Some(GitCommitFile {
                path: file_path,
                additions,
                deletions,
            })
        })
        .collect())
}

fn parse_numstat(value: &str) -> Option<u32> {
    value.parse().ok()
}

#[tauri::command]
fn git_commit_detail(path: String, hash: String) -> Result<GitCommitDetail, String> {
    let hash = hash.trim();
    if hash.is_empty() {
        return Err("Commit hash is empty.".to_string());
    }

    let output = run_git(
        &path,
        &[
            "show",
            "--quiet",
            "--date=iso-strict",
            "--format=%H%x1f%h%x1f%an%x1f%ae%x1f%ad%x1f%ar%x1f%s%x1f%b",
            hash,
        ],
    )?;
    let parts: Vec<&str> = output.splitn(8, '\u{1f}').collect();
    if parts.len() < 8 {
        return Err("Failed to parse commit detail.".to_string());
    }

    let files = git_commit_files(&path, hash)?;
    let additions = files.iter().filter_map(|file| file.additions).sum();
    let deletions = files.iter().filter_map(|file| file.deletions).sum();

    Ok(GitCommitDetail {
        hash: parts[0].trim().to_string(),
        short_hash: parts[1].trim().to_string(),
        author: parts[2].trim().to_string(),
        author_email: parts[3].trim().to_string(),
        authored_at: parts[4].trim().to_string(),
        relative_time: parts[5].trim().to_string(),
        subject: parts[6].trim().to_string(),
        body: parts[7].trim().to_string(),
        files,
        additions,
        deletions,
    })
}

#[tauri::command]
fn git_commit_file_diff(path: String, hash: String, file: String) -> Result<GitFileDiff, String> {
    let hash = normalize_commit_hash(&hash)?;
    let file = normalize_file_arg(&file)?;
    let patch = run_git_owned(
        &path,
        vec![
            "show".to_string(),
            "--format=".to_string(),
            "--patch".to_string(),
            "--find-renames".to_string(),
            "--no-ext-diff".to_string(),
            hash.clone(),
            "--".to_string(),
            file.clone(),
        ],
    )?;

    Ok(GitFileDiff {
        title: format!("{hash}: {file}"),
        path: file,
        patch,
    })
}

#[tauri::command]
fn git_remote_action(path: String, action: String) -> Result<String, String> {
    match action.as_str() {
        "fetch" => run_git(&path, &["fetch", "--all", "--prune"]),
        "pull" => run_git(&path, &["pull", "--ff-only"]),
        "push" => run_git(&path, &["push"]),
        _ => Err(format!("Unsupported Git action: {action}")),
    }
}

#[tauri::command]
fn git_stage_all_and_commit(path: String, message: String) -> Result<String, String> {
    if message.trim().is_empty() {
        return Err("Commit message is empty.".to_string());
    }

    run_git(&path, &["add", "-A"])?;
    run_git(&path, &["commit", "-m", message.trim()])
}

#[tauri::command]
fn git_stage_files(path: String, files: Vec<String>) -> Result<String, String> {
    let files = normalize_file_args(files)?;
    let mut args = vec!["add".to_string(), "--".to_string()];
    args.extend(files);
    run_git_owned(&path, args)
}

#[tauri::command]
fn git_unstage_files(path: String, files: Vec<String>) -> Result<String, String> {
    let files = normalize_file_args(files)?;
    let mut args = vec!["restore".to_string(), "--staged".to_string(), "--".to_string()];
    args.extend(files);
    run_git_owned(&path, args)
}

#[tauri::command]
fn git_commit_staged(path: String, message: String) -> Result<String, String> {
    if message.trim().is_empty() {
        return Err("Commit message is empty.".to_string());
    }

    run_git(&path, &["commit", "-m", message.trim()])
}

#[tauri::command]
fn git_apply_patch_to_index(path: String, patch: String) -> Result<String, String> {
    if patch.trim().is_empty() {
        return Err("Patch text is empty.".to_string());
    }

    run_git_owned_with_stdin(
        &path,
        vec![
            "apply".to_string(),
            "--cached".to_string(),
            "--whitespace=nowarn".to_string(),
            "-".to_string(),
        ],
        &patch,
    )
}

#[tauri::command]
fn git_checkout(path: String, branch_name: String) -> Result<String, String> {
    if branch_name.trim().is_empty() {
        return Err("Branch name is empty.".to_string());
    }

    run_git(&path, &["checkout", branch_name.trim()])
}

#[tauri::command]
fn git_checkout_commit(path: String, hash: String) -> Result<String, String> {
    let hash = normalize_commit_hash(&hash)?;
    run_git(&path, &["checkout", &hash])
}

#[tauri::command]
fn git_create_branch_at_commit(path: String, branch_name: String, hash: String) -> Result<String, String> {
    let hash = normalize_commit_hash(&hash)?;
    let branch_name = branch_name.trim();
    if branch_name.is_empty() {
        return Err("Branch name is empty.".to_string());
    }

    run_git(&path, &["checkout", "-b", branch_name, &hash])
}

#[tauri::command]
fn git_reset_to_commit(path: String, hash: String, mode: String) -> Result<String, String> {
    let hash = normalize_commit_hash(&hash)?;
    let mode_arg = match mode.trim() {
        "soft" => "--soft",
        "mixed" => "--mixed",
        "hard" => "--hard",
        value => return Err(format!("Unsupported reset mode: {value}")),
    };

    run_git(&path, &["reset", mode_arg, &hash])
}

#[tauri::command]
fn git_clone(
    app: AppHandle,
    url: String,
    parent_directory: String,
    launch_unity: Option<bool>,
    editor_path: Option<String>,
) -> Result<ProjectSummary, String> {
    if url.trim().is_empty() {
        return Err("Repository URL is empty.".to_string());
    }

    let parent = canonical_project_path(&parent_directory)?;
    if !parent.is_dir() {
        return Err("Parent folder does not exist.".to_string());
    }

    let mut command = Command::new("git");
    hide_console_window(&mut command);
    let output = command
        .arg("clone")
        .arg(url.trim())
        .current_dir(&parent)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .output()
        .map_err(|error| format!("git clone failed: {error}"))?;

    if !output.status.success() {
        return Err(command_error("git clone", output));
    }

    let repo_name = repo_name_from_url(url.trim())?;
    let cloned_path = parent.join(repo_name);
    let summary = add_project(app.clone(), cloned_path.to_string_lossy().to_string())?;

    if launch_unity.unwrap_or(true) && is_unity_project(&cloned_path) {
        open_unity_project_internal(&app, &cloned_path, editor_path.as_deref())?;
    }

    Ok(summary)
}

#[tauri::command]
fn detect_unity_editors() -> Result<Vec<UnityEditor>, String> {
    let mut editors = Vec::new();

    for root in unity_editor_roots() {
        if !root.exists() {
            continue;
        }

        if let Ok(entries) = fs::read_dir(&root) {
            for entry in entries.flatten() {
                let version = entry.file_name().to_string_lossy().to_string();
                let editor_path = unity_executable_for_version(&entry.path());
                if editor_path.exists() {
                    editors.push(UnityEditor {
                        version,
                        path: editor_path.to_string_lossy().to_string(),
                    });
                }
            }
        }
    }

    editors.sort_by(|left, right| right.version.cmp(&left.version));
    editors.dedup_by(|left, right| left.path == right.path);
    Ok(editors)
}

#[tauri::command]
fn open_unity_project(app: AppHandle, path: String, editor_path: Option<String>) -> Result<String, String> {
    let project = canonical_project_path(&path)?;
    open_unity_project_internal(&app, &project, editor_path.as_deref())?;
    Ok("ok".to_string())
}

#[tauri::command]
fn reveal_in_file_manager(path: String) -> Result<String, String> {
    let canonical = canonical_project_path(&path)?;
    reveal_path(&canonical)?;
    Ok("ok".to_string())
}

pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            pick_project_folder,
            load_projects,
            add_project,
            remove_project,
            refresh_project,
            fetch_all_projects,
            load_settings,
            save_settings,
            save_git_token,
            delete_git_token,
            git_branches,
            git_tags,
            git_changed_files,
            git_file_diff,
            git_log,
            git_commit_detail,
            git_commit_file_diff,
            git_remote_action,
            git_stage_all_and_commit,
            git_stage_files,
            git_unstage_files,
            git_commit_staged,
            git_apply_patch_to_index,
            git_checkout,
            git_checkout_commit,
            git_create_branch_at_commit,
            git_reset_to_commit,
            git_clone,
            detect_unity_editors,
            open_unity_project,
            reveal_in_file_manager
        ])
        .run(tauri::generate_context!())
        .expect("error while running Gitnity");
}

fn read_projects(app: &AppHandle) -> Result<Vec<ManagedProject>, String> {
    let path = projects_file_path(app)?;
    if !path.exists() {
        return Ok(Vec::new());
    }

    let content = fs::read_to_string(&path).map_err(|error| format!("Failed to read project list: {error}"))?;
    serde_json::from_str(&content).map_err(|error| format!("Project list JSON error: {error}"))
}

fn write_projects(app: &AppHandle, projects: &[ManagedProject]) -> Result<(), String> {
    let path = projects_file_path(app)?;
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|error| format!("Failed to create config folder: {error}"))?;
    }

    let mut unique_paths = HashSet::new();
    let projects: Vec<&ManagedProject> = projects
        .iter()
        .filter(|project| unique_paths.insert(project.path.to_lowercase()))
        .collect();
    let content = serde_json::to_string_pretty(&projects).map_err(|error| format!("Failed to serialize projects: {error}"))?;

    fs::write(path, content).map_err(|error| format!("Failed to write project list: {error}"))
}

fn projects_file_path(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_config_dir()
        .map(|path| path.join(PROJECTS_FILE))
        .map_err(|error| format!("Failed to find app config path: {error}"))
}

fn settings_file_path(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_config_dir()
        .map(|path| path.join(SETTINGS_FILE))
        .map_err(|error| format!("Failed to find app config path: {error}"))
}

fn read_settings(app: &AppHandle) -> Result<AppSettings, String> {
    let path = settings_file_path(app)?;
    if !path.exists() {
        return Ok(AppSettings::default());
    }

    let content = fs::read_to_string(&path).map_err(|error| format!("Failed to read settings: {error}"))?;
    serde_json::from_str(&content).map_err(|error| format!("Settings JSON error: {error}"))
}

fn write_settings(app: &AppHandle, settings: &AppSettings) -> Result<(), String> {
    let path = settings_file_path(app)?;
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|error| format!("Failed to create config folder: {error}"))?;
    }

    let content = serde_json::to_string_pretty(settings).map_err(|error| format!("Failed to serialize settings: {error}"))?;
    fs::write(path, content).map_err(|error| format!("Failed to write settings: {error}"))
}

fn summarize_project_path(
    path: &Path,
    last_opened: Option<String>,
    sync_error: Option<String>,
) -> Result<ProjectSummary, String> {
    let canonical = canonical_project_path(&path.to_string_lossy())?;
    let is_git = is_git_repo(&canonical);
    let unity_version = unity_project_version(&canonical);
    let is_unity = is_unity_project(&canonical);
    let git = if is_git {
        git_status(&canonical.to_string_lossy()).ok()
    } else {
        None
    };

    Ok(ProjectSummary {
        id: project_id(&canonical),
        name: project_name(&canonical),
        path: canonical.to_string_lossy().to_string(),
        is_git,
        is_unity,
        unity_version,
        last_opened,
        sync_error,
        git,
    })
}

fn git_status(path: &str) -> Result<GitStatus, String> {
    let output = run_git(path, &["status", "--porcelain=v1", "-b"])?;
    let mut status = GitStatus {
        branch: None,
        upstream: None,
        ahead: 0,
        behind: 0,
        staged: 0,
        unstaged: 0,
        untracked: 0,
        conflicts: 0,
        dirty: false,
        detached: false,
        head_sha: run_git(path, &["rev-parse", "--short", "HEAD"])
            .ok()
            .map(|value| value.trim().to_string())
            .filter(|value| !value.is_empty()),
        tags_at_head: run_git(path, &["tag", "--points-at", "HEAD"])
            .unwrap_or_default()
            .lines()
            .map(|line| line.trim().to_string())
            .filter(|line| !line.is_empty())
            .collect(),
    };

    for line in output.lines() {
        if let Some(header) = line.strip_prefix("## ") {
            parse_branch_header(header, &mut status);
            continue;
        }

        if line.starts_with("??") {
            status.untracked += 1;
            continue;
        }

        if line.len() < 2 {
            continue;
        }

        let mut chars = line.chars();
        let index = chars.next().unwrap_or(' ');
        let worktree = chars.next().unwrap_or(' ');

        if matches!((index, worktree), ('U', _) | (_, 'U') | ('A', 'A') | ('D', 'D')) {
            status.conflicts += 1;
            continue;
        }

        if index != ' ' {
            status.staged += 1;
        }
        if worktree != ' ' {
            status.unstaged += 1;
        }
    }

    if let Ok(branch) = run_git(path, &["rev-parse", "--abbrev-ref", "HEAD"]) {
        let branch = branch.trim();
        if branch == "HEAD" {
            status.detached = true;
            status.branch = None;
        } else if !branch.is_empty() {
            status.branch = Some(branch.to_string());
        }
    }

    status.dirty = status.staged + status.unstaged + status.untracked + status.conflicts > 0;
    Ok(status)
}

fn parse_branch_header(header: &str, status: &mut GitStatus) {
    let mut parts = header.split("...");
    let branch = parts.next().unwrap_or(header).trim();
    if branch != "HEAD (no branch)" && !branch.is_empty() {
        status.branch = Some(branch.to_string());
    }

    if let Some(rest) = parts.next() {
        let mut upstream_parts = rest.split(' ');
        if let Some(upstream) = upstream_parts.next() {
            status.upstream = Some(upstream.trim().to_string());
        }

        if let Some(counters) = rest.split('[').nth(1).and_then(|value| value.split(']').next()) {
            for counter in counters.split(',') {
                let counter = counter.trim();
                if let Some(value) = counter.strip_prefix("ahead ") {
                    status.ahead = value.parse().unwrap_or(0);
                }
                if let Some(value) = counter.strip_prefix("behind ") {
                    status.behind = value.parse().unwrap_or(0);
                }
            }
        }
    }
}

fn run_git(path: &str, args: &[&str]) -> Result<String, String> {
    let mut command = Command::new("git");
    hide_console_window(&mut command);
    let output = command
        .arg("-C")
        .arg(path)
        .args(args)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .output()
        .map_err(|error| format!("Failed to run Git: {error}"))?;

    if output.status.success() {
        String::from_utf8(output.stdout).map_err(|error| format!("Git output encoding error: {error}"))
    } else {
        Err(command_error(&format!("git {}", args.join(" ")), output))
    }
}

fn run_git_owned(path: &str, args: Vec<String>) -> Result<String, String> {
    let mut command = Command::new("git");
    hide_console_window(&mut command);
    let output = command
        .arg("-C")
        .arg(path)
        .args(&args)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .output()
        .map_err(|error| format!("Failed to run Git: {error}"))?;

    if output.status.success() {
        String::from_utf8(output.stdout).map_err(|error| format!("Git output encoding error: {error}"))
    } else {
        Err(command_error(&format!("git {}", args.join(" ")), output))
    }
}

fn run_git_owned_with_stdin(path: &str, args: Vec<String>, input: &str) -> Result<String, String> {
    let mut command = Command::new("git");
    hide_console_window(&mut command);
    let mut child = command
        .arg("-C")
        .arg(path)
        .args(&args)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|error| format!("Failed to run Git: {error}"))?;

    if let Some(stdin) = child.stdin.as_mut() {
        stdin
            .write_all(input.as_bytes())
            .map_err(|error| format!("Failed to write Git stdin: {error}"))?;
    }

    let output = child
        .wait_with_output()
        .map_err(|error| format!("Failed to wait for Git: {error}"))?;

    if output.status.success() {
        String::from_utf8(output.stdout).map_err(|error| format!("Git output encoding error: {error}"))
    } else {
        Err(command_error(&format!("git {}", args.join(" ")), output))
    }
}

fn normalize_file_args(files: Vec<String>) -> Result<Vec<String>, String> {
    let files: Vec<String> = files
        .into_iter()
        .map(|file| file.trim().to_string())
        .filter(|file| !file.is_empty())
        .collect();

    if files.is_empty() {
        Err("No files selected.".to_string())
    } else {
        Ok(files)
    }
}

fn normalize_file_arg(file: &str) -> Result<String, String> {
    let file = file.trim();
    if file.is_empty() {
        Err("File path is empty.".to_string())
    } else {
        Ok(file.to_string())
    }
}

fn untracked_file_patch(repo_path: &str, file: &str) -> Result<String, String> {
    let full_path = Path::new(repo_path).join(file);
    let content = fs::read_to_string(&full_path)
        .map_err(|error| format!("Failed to read untracked file for diff: {error}"))?;
    let escaped = file.replace('\\', "/");
    let mut patch = format!(
        "diff --git a/{0} b/{0}\nnew file mode 100644\n--- /dev/null\n+++ b/{0}\n@@ -0,0 +1,{1} @@\n",
        escaped,
        content.lines().count()
    );
    for line in content.lines() {
        patch.push('+');
        patch.push_str(line);
        patch.push('\n');
    }
    Ok(patch)
}

fn command_error(label: &str, output: std::process::Output) -> String {
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    let detail = if !stderr.is_empty() { stderr } else { stdout };
    if detail.is_empty() {
        format!("{label} failed")
    } else {
        detail
    }
}

fn approve_git_credential(host: &str, username: &str, token: &str) -> Result<(), String> {
    run_git_credential(
        "approve",
        &format!("protocol=https\nhost={host}\nusername={username}\npassword={token}\n\n"),
    )
}

fn reject_git_credential(host: &str, username: &str) -> Result<(), String> {
    run_git_credential("reject", &format!("protocol=https\nhost={host}\nusername={username}\n\n"))
}

fn run_git_credential(action: &str, input: &str) -> Result<(), String> {
    let mut command = Command::new("git");
    hide_console_window(&mut command);
    let mut child = command
        .args(["credential", action])
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|error| format!("Failed to run git credential {action}: {error}"))?;

    if let Some(stdin) = child.stdin.as_mut() {
        stdin
            .write_all(input.as_bytes())
            .map_err(|error| format!("Failed to write git credential input: {error}"))?;
    }

    let output = child
        .wait_with_output()
        .map_err(|error| format!("Failed to wait for git credential {action}: {error}"))?;

    if output.status.success() {
        Ok(())
    } else {
        Err(command_error(&format!("git credential {action}"), output))
    }
}

fn canonical_project_path(path: &str) -> Result<PathBuf, String> {
    let path = PathBuf::from(path.trim());
    fs::canonicalize(&path).map_err(|error| format!("Failed to resolve path: {error}"))
}

fn project_name(path: &Path) -> String {
    path.file_name()
        .map(|value| value.to_string_lossy().to_string())
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| path.to_string_lossy().to_string())
}

fn project_id(path: &Path) -> String {
    hash_text(&path.to_string_lossy().to_lowercase())
}

fn token_profile_id(host: &str, username: &str) -> String {
    hash_text(&format!("{}:{}", host.to_lowercase(), username.to_lowercase()))
}

fn hash_text(value: &str) -> String {
    let mut hash = 0xcbf29ce484222325_u64;
    for byte in value.as_bytes() {
        hash ^= u64::from(*byte);
        hash = hash.wrapping_mul(0x100000001b3);
    }
    format!("{hash:016x}")
}

fn is_git_repo(path: &Path) -> bool {
    path.join(".git").exists()
}

fn is_unity_project(path: &Path) -> bool {
    path.join("Assets").exists() && path.join("Packages").exists() && path.join("ProjectSettings").exists()
}

fn unity_project_version(path: &Path) -> Option<String> {
    let version_file = path.join("ProjectSettings").join("ProjectVersion.txt");
    let content = fs::read_to_string(version_file).ok()?;
    content.lines().find_map(|line| {
        line.trim()
            .strip_prefix("m_EditorVersion:")
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .map(ToOwned::to_owned)
    })
}

fn repo_name_from_url(url: &str) -> Result<String, String> {
    let trimmed = url.trim_end_matches('/').trim_end_matches(".git");
    let name = trimmed
        .rsplit(['/', ':'])
        .next()
        .filter(|value| !value.trim().is_empty())
        .ok_or_else(|| "Failed to extract repository name from URL.".to_string())?;
    Ok(name.to_string())
}

fn normalize_host(host: &str) -> Result<String, String> {
    let host = host
        .trim()
        .trim_start_matches("https://")
        .trim_start_matches("http://")
        .trim_end_matches('/')
        .to_string();
    if host.is_empty() {
        Err("Git token host is empty.".to_string())
    } else {
        Ok(host)
    }
}

fn normalize_commit_hash(hash: &str) -> Result<String, String> {
    let hash = hash.trim();
    if hash.is_empty() {
        Err("Commit hash is empty.".to_string())
    } else {
        Ok(hash.to_string())
    }
}

fn non_empty(value: Option<String>) -> Option<String> {
    value.and_then(|value| {
        let value = value.trim().to_string();
        if value.is_empty() {
            None
        } else {
            Some(value)
        }
    })
}

fn current_timestamp() -> String {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_secs().to_string())
        .unwrap_or_else(|_| "0".to_string())
}

fn unity_editor_roots() -> Vec<PathBuf> {
    let mut roots = Vec::new();

    #[cfg(target_os = "windows")]
    {
        if let Some(program_files) = env::var_os("ProgramFiles") {
            roots.push(PathBuf::from(program_files).join("Unity").join("Hub").join("Editor"));
        }
        if let Some(program_files_x86) = env::var_os("ProgramFiles(x86)") {
            roots.push(
                PathBuf::from(program_files_x86)
                    .join("Unity")
                    .join("Hub")
                    .join("Editor"),
            );
        }
    }

    #[cfg(target_os = "macos")]
    {
        roots.push(PathBuf::from("/Applications/Unity/Hub/Editor"));
    }

    #[cfg(all(unix, not(target_os = "macos")))]
    {
        if let Some(home) = env::var_os("HOME") {
            roots.push(PathBuf::from(home).join("Unity").join("Hub").join("Editor"));
        }
    }

    roots
}

fn unity_executable_for_version(version_dir: &Path) -> PathBuf {
    #[cfg(target_os = "windows")]
    {
        version_dir.join("Editor").join("Unity.exe")
    }

    #[cfg(target_os = "macos")]
    {
        version_dir
            .join("Unity.app")
            .join("Contents")
            .join("MacOS")
            .join("Unity")
    }

    #[cfg(all(unix, not(target_os = "macos")))]
    {
        version_dir.join("Editor").join("Unity")
    }
}

fn unity_hub_path() -> Option<PathBuf> {
    #[cfg(target_os = "windows")]
    {
        let candidates = [
            env::var_os("LOCALAPPDATA")
                .map(PathBuf::from)
                .map(|path| path.join("Programs").join("Unity Hub").join("Unity Hub.exe")),
            env::var_os("ProgramFiles")
                .map(PathBuf::from)
                .map(|path| path.join("Unity Hub").join("Unity Hub.exe")),
        ];
        return candidates.into_iter().flatten().find(|path| path.exists());
    }

    #[cfg(target_os = "macos")]
    {
        let candidate = PathBuf::from("/Applications/Unity Hub.app/Contents/MacOS/Unity Hub");
        return candidate.exists().then_some(candidate);
    }

    #[cfg(all(unix, not(target_os = "macos")))]
    {
        None
    }
}

fn open_unity_project_internal(app: &AppHandle, project: &Path, editor_path: Option<&str>) -> Result<(), String> {
    if !is_unity_project(project) {
        return Err("This folder is not a Unity project with Assets, Packages, and ProjectSettings.".to_string());
    }

    if let Some(editor) = editor_path.filter(|value| !value.trim().is_empty()) {
        let mut command = Command::new(editor);
        command.arg("-projectPath").arg(project);
        spawn_detached(command)?;
    } else if let Some(editor) = detect_unity_editors()?.first() {
        let mut command = Command::new(&editor.path);
        command.arg("-projectPath").arg(project);
        spawn_detached(command)?;
    } else if let Some(hub) = unity_hub_path() {
        let mut command = Command::new(hub);
        command.arg("--").arg("--projectPath").arg(project);
        spawn_detached(command)?;
    } else {
        reveal_path(project)?;
    }

    mark_project_opened(app, project)?;
    Ok(())
}

fn reveal_path(path: &Path) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    let command = {
        let mut command = Command::new("explorer");
        command.arg(path);
        command
    };

    #[cfg(target_os = "macos")]
    let command = {
        let mut command = Command::new("open");
        command.arg(path);
        command
    };

    #[cfg(all(unix, not(target_os = "macos")))]
    let command = {
        let mut command = Command::new("xdg-open");
        command.arg(path);
        command
    };

    spawn_detached(command)
}

fn spawn_detached(mut command: Command) -> Result<(), String> {
    hide_console_window(&mut command);
    command
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|error| format!("Failed to start program: {error}"))?;
    Ok(())
}

fn hide_console_window(command: &mut Command) {
    #[cfg(target_os = "windows")]
    {
        command.creation_flags(CREATE_NO_WINDOW);
    }
}

fn mark_project_opened(app: &AppHandle, project_path: &Path) -> Result<(), String> {
    let mut projects = read_projects(app)?;
    let id = project_id(project_path);
    if let Some(project) = projects.iter_mut().find(|project| project.id == id) {
        project.last_opened = Some(current_timestamp());
        write_projects(app, &projects)?;
    }
    Ok(())
}
