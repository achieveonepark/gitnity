import "./styles.css";
import { invoke as tauriInvoke } from "@tauri-apps/api/core";
import { createIcons, icons } from "lucide";

type ViewName = "projects" | "settings";
type WorkTab = "changes" | "history";
type ResetMode = "soft" | "mixed" | "hard";

type CommitContextMenu = {
  hash: string;
  x: number;
  y: number;
};

type ProjectSummary = {
  id: string;
  name: string;
  path: string;
  isGit: boolean;
  isUnity: boolean;
  unityVersion: string | null;
  lastOpened: string | null;
  syncError: string | null;
  git: GitStatus | null;
};

type GitStatus = {
  branch: string | null;
  upstream: string | null;
  ahead: number;
  behind: number;
  staged: number;
  unstaged: number;
  untracked: number;
  conflicts: number;
  dirty: boolean;
  detached: boolean;
  headSha: string | null;
  tagsAtHead: string[];
};

type GitBranchRow = {
  name: string;
  current: boolean;
  upstream: string | null;
};

type GitTagRow = {
  name: string;
  pointsAtHead: boolean;
};

type GitCommitRow = {
  hash: string;
  shortHash: string;
  author: string;
  relativeTime: string;
  subject: string;
};

type GitCommitDetail = {
  hash: string;
  shortHash: string;
  author: string;
  authorEmail: string;
  authoredAt: string;
  relativeTime: string;
  subject: string;
  body: string;
  files: GitCommitFile[];
  additions: number;
  deletions: number;
};

type GitCommitFile = {
  path: string;
  additions: number | null;
  deletions: number | null;
};

type GitFileDiff = {
  path: string;
  title: string;
  patch: string;
};

type GitChangeRow = {
  path: string;
  status: string;
  staged: boolean;
};

type UnityEditor = {
  version: string;
  path: string;
};

type GitTokenProfile = {
  id: string;
  label: string;
  host: string;
  username: string;
  createdAt: string;
};

type AppSettings = {
  defaultCloneParent: string | null;
  parentRepoUrl: string | null;
  gitTokens: GitTokenProfile[];
};

type AppState = {
  view: ViewName;
  activeWorkTab: WorkTab;
  projects: ProjectSummary[];
  selectedProjectId: string | null;
  branches: GitBranchRow[];
  tags: GitTagRow[];
  commits: GitCommitRow[];
  selectedCommitHash: string | null;
  commitDetail: GitCommitDetail | null;
  commitDetailError: string | null;
  commitContextMenu: CommitContextMenu | null;
  resetDialogOpen: boolean;
  resetMode: ResetMode;
  branchDialogOpen: boolean;
  newBranchName: string;
  changes: GitChangeRow[];
  selectedChangePaths: string[];
  selectedChangePath: string | null;
  selectedChangeStaged: boolean;
  changeDiff: GitFileDiff | null;
  changeDiffError: string | null;
  selectedCommitFilePath: string | null;
  commitFileDiff: GitFileDiff | null;
  commitFileDiffError: string | null;
  patchEditorOpen: boolean;
  patchText: string;
  editors: UnityEditor[];
  settings: AppSettings;
  busy: boolean;
  busyLabel: string;
  error: string | null;
  commitDialogOpen: boolean;
  commitMessage: string;
  cloneUrl: string;
  cloneParent: string;
  selectedEditorPath: string;
  tokenLabel: string;
  tokenHost: string;
  tokenUsername: string;
  tokenValue: string;
};

const app = document.querySelector<HTMLDivElement>("#app");
const isTauriRuntime = "__TAURI_INTERNALS__" in window;

const emptySettings: AppSettings = {
  defaultCloneParent: null,
  parentRepoUrl: null,
  gitTokens: [],
};

const state: AppState = {
  view: "projects",
  activeWorkTab: "changes",
  projects: [],
  selectedProjectId: null,
  branches: [],
  tags: [],
  commits: [],
  selectedCommitHash: null,
  commitDetail: null,
  commitDetailError: null,
  commitContextMenu: null,
  resetDialogOpen: false,
  resetMode: "mixed",
  branchDialogOpen: false,
  newBranchName: "",
  changes: [],
  selectedChangePaths: [],
  selectedChangePath: null,
  selectedChangeStaged: false,
  changeDiff: null,
  changeDiffError: null,
  selectedCommitFilePath: null,
  commitFileDiff: null,
  commitFileDiffError: null,
  patchEditorOpen: false,
  patchText: "",
  editors: [],
  settings: emptySettings,
  busy: false,
  busyLabel: "",
  error: null,
  commitDialogOpen: false,
  commitMessage: "",
  cloneUrl: "",
  cloneParent: "",
  selectedEditorPath: "",
  tokenLabel: "",
  tokenHost: "github.com",
  tokenUsername: "",
  tokenValue: "",
};

async function invokeCommand<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  if (isTauriRuntime) {
    return tauriInvoke<T>(command, args);
  }

  if (
    command === "load_projects" ||
    command === "detect_unity_editors" ||
    command === "git_branches" ||
    command === "git_tags" ||
    command === "git_log" ||
    command === "git_changed_files"
  ) {
    return [] as T;
  }

  if (command === "load_settings" || command === "save_settings") {
    return (args?.settings ?? emptySettings) as T;
  }

  if (command === "pick_project_folder") {
    return null as T;
  }

  throw new Error("이 작업은 데스크톱 앱에서 사용할 수 있습니다.");
}

async function runTask<T>(label: string, task: () => Promise<T>): Promise<T | null> {
  state.busy = true;
  state.busyLabel = label;
  state.error = null;
  render();

  try {
    return await task();
  } catch (error) {
    state.error = error instanceof Error ? error.message : String(error);
    return null;
  } finally {
    state.busy = false;
    state.busyLabel = "";
    render();
  }
}

function selectedProject(): ProjectSummary | null {
  return state.projects.find((project) => project.id === state.selectedProjectId) ?? state.projects[0] ?? null;
}

function setSelected(id: string) {
  state.selectedProjectId = id;
  void hydrateProjectDetails();
  render();
}

async function initialize() {
  await Promise.all([loadSettings(), refreshEditors()]);
  await refreshProjects();
}

async function loadSettings() {
  const settings = await runTask("설정 불러오기", () => invokeCommand<AppSettings>("load_settings"));
  if (!settings) {
    return;
  }

  state.settings = settings;
  if (!state.cloneParent && settings.defaultCloneParent) {
    state.cloneParent = settings.defaultCloneParent;
  }
  if (!state.cloneUrl && settings.parentRepoUrl) {
    state.cloneUrl = settings.parentRepoUrl;
  }
}

async function saveSettings() {
  const defaultCloneParent = inputValue("#default-clone-parent").trim() || null;
  const parentRepoUrl = inputValue("#parent-repo-url").trim() || null;
  const settings: AppSettings = {
    ...state.settings,
    defaultCloneParent,
    parentRepoUrl,
  };

  const saved = await runTask("설정 저장", () => invokeCommand<AppSettings>("save_settings", { settings }));
  if (!saved) {
    return;
  }

  state.settings = saved;
  state.cloneParent = saved.defaultCloneParent ?? state.cloneParent;
  state.cloneUrl = saved.parentRepoUrl ?? state.cloneUrl;
}

async function saveToken() {
  const label = inputValue("#token-label").trim();
  const host = inputValue("#token-host").trim();
  const username = inputValue("#token-username").trim();
  const token = inputValue("#token-value").trim();

  if (!host || !username || !token) {
    state.error = "토큰 host, username, token을 입력하세요.";
    render();
    return;
  }

  const settings = await runTask("Git 토큰 저장", () =>
    invokeCommand<AppSettings>("save_git_token", {
      input: { label, host, username, token },
    })
  );

  if (!settings) {
    return;
  }

  state.settings = settings;
  state.tokenLabel = "";
  state.tokenValue = "";
  render();
}

async function deleteToken(id: string) {
  const settings = await runTask("Git 토큰 삭제", () => invokeCommand<AppSettings>("delete_git_token", { id }));
  if (settings) {
    state.settings = settings;
  }
}

async function refreshProjects() {
  const projects = await runTask("프로젝트 동기화", () => invokeCommand<ProjectSummary[]>("load_projects"));
  if (!projects) {
    return;
  }

  state.projects = projects;
  if (!state.selectedProjectId || !projects.some((project) => project.id === state.selectedProjectId)) {
    state.selectedProjectId = projects[0]?.id ?? null;
  }
  await hydrateProjectDetails();
}

async function fetchAllProjects() {
  const projects = await runTask("등록 저장소 Fetch", () => invokeCommand<ProjectSummary[]>("fetch_all_projects"));
  if (!projects) {
    return;
  }

  state.projects = projects;
  if (!state.selectedProjectId || !projects.some((project) => project.id === state.selectedProjectId)) {
    state.selectedProjectId = projects[0]?.id ?? null;
  }
  await hydrateProjectDetails();
}

async function hydrateProjectDetails() {
  const project = selectedProject();
  if (!project?.isGit) {
    state.branches = [];
    state.tags = [];
    state.commits = [];
    state.selectedCommitHash = null;
    state.commitDetail = null;
    state.commitDetailError = null;
    state.changes = [];
    state.selectedChangePaths = [];
    clearDiffState();
    render();
    return;
  }

  const [branches, tags, commits, changes] = await Promise.all([
    invokeCommand<GitBranchRow[]>("git_branches", { path: project.path }).catch(() => []),
    invokeCommand<GitTagRow[]>("git_tags", { path: project.path }).catch(() => []),
    invokeCommand<GitCommitRow[]>("git_log", { path: project.path, limit: 24 }).catch(() => []),
    invokeCommand<GitChangeRow[]>("git_changed_files", { path: project.path }).catch(() => []),
  ]);
  state.branches = branches;
  state.tags = tags;
  state.commits = commits;
  if (state.selectedCommitHash && !commits.some((commit) => commit.hash === state.selectedCommitHash)) {
    state.selectedCommitHash = null;
    state.commitDetail = null;
    state.commitDetailError = null;
  }
  state.changes = changes;
  state.selectedChangePaths = state.selectedChangePaths.filter((path) => changes.some((change) => change.path === path));
  if (state.selectedChangePath && !changes.some((change) => change.path === state.selectedChangePath && change.staged === state.selectedChangeStaged)) {
    state.selectedChangePath = null;
    state.changeDiff = null;
    state.changeDiffError = null;
  }
  render();
}

function clearDiffState() {
  state.selectedChangePath = null;
  state.changeDiff = null;
  state.changeDiffError = null;
  state.selectedCommitFilePath = null;
  state.commitFileDiff = null;
  state.commitFileDiffError = null;
  state.patchEditorOpen = false;
  state.patchText = "";
}

async function refreshEditors() {
  const editors = await runTask("Unity 설치 검색", () => invokeCommand<UnityEditor[]>("detect_unity_editors"));
  if (!editors) {
    return;
  }

  state.editors = editors;
  if (!state.selectedEditorPath && editors.length > 0) {
    state.selectedEditorPath = editors[0].path;
  }
}

async function addProject() {
  const path = await invokeCommand<string | null>("pick_project_folder");
  if (!path) {
    return;
  }

  const project = await runTask("프로젝트 등록", () => invokeCommand<ProjectSummary>("add_project", { path }));
  if (!project) {
    return;
  }

  await refreshProjects();
  state.selectedProjectId = project.id;
  await hydrateProjectDetails();
}

async function pickCloneParent() {
  const path = await invokeCommand<string | null>("pick_project_folder");
  if (path) {
    state.cloneParent = path;
    render();
  }
}

async function pickDefaultParent() {
  const path = await invokeCommand<string | null>("pick_project_folder");
  if (path) {
    state.settings = { ...state.settings, defaultCloneParent: path };
    state.cloneParent = path;
    render();
  }
}

async function cloneRepository() {
  if (!state.cloneUrl.trim() || !state.cloneParent.trim()) {
    state.error = "클론할 저장소 URL과 부모 폴더를 모두 입력하세요.";
    render();
    return;
  }

  const project = await runTask("저장소 클론", () =>
    invokeCommand<ProjectSummary>("git_clone", {
      url: state.cloneUrl.trim(),
      parentDirectory: state.cloneParent.trim(),
      launchUnity: true,
      editorPath: state.selectedEditorPath || null,
    })
  );

  if (!project) {
    return;
  }

  await refreshProjects();
  state.selectedProjectId = project.id;
  await hydrateProjectDetails();
}

async function refreshSelectedProject() {
  const project = selectedProject();
  if (!project) {
    return;
  }

  const refreshed = await runTask("상태 새로고침", () => invokeCommand<ProjectSummary>("refresh_project", { path: project.path }));
  if (!refreshed) {
    return;
  }

  state.projects = state.projects.map((candidate) => (candidate.id === refreshed.id ? refreshed : candidate));
  await hydrateProjectDetails();
}

async function removeSelectedProject() {
  const project = selectedProject();
  if (!project) {
    return;
  }

  const removed = await runTask("목록에서 제거", () => invokeCommand<ProjectSummary[]>("remove_project", { id: project.id }));
  if (removed) {
    state.projects = removed;
    state.selectedProjectId = removed[0]?.id ?? null;
    await hydrateProjectDetails();
  }
}

async function gitAction(command: "fetch" | "pull" | "push") {
  const project = selectedProject();
  if (!project) {
    return;
  }

  await runTask(`Git ${command}`, () => invokeCommand<string>("git_remote_action", { path: project.path, action: command }));
  await refreshSelectedProject();
}

async function openCommitDialog() {
  const project = selectedProject();
  if (!project?.isGit) {
    return;
  }

  state.commitDialogOpen = true;
  render();
  const changes = await runTask("변경 파일 확인", () => invokeCommand<GitChangeRow[]>("git_changed_files", { path: project.path }));
  if (changes) {
    state.changes = changes;
    state.selectedChangePaths = state.selectedChangePaths.filter((path) => changes.some((change) => change.path === path));
  }
}

async function stageSelectedFiles() {
  const project = selectedProject();
  const files = selectedChangePaths();
  if (!project?.isGit || files.length === 0) {
    state.error = "Stage할 파일을 선택하세요.";
    render();
    return;
  }

  await runTask("선택 파일 Stage", () => invokeCommand<string>("git_stage_files", { path: project.path, files }));
  await refreshSelectedProject();
}

async function unstageSelectedFiles() {
  const project = selectedProject();
  const files = selectedChangePaths();
  if (!project?.isGit || files.length === 0) {
    state.error = "Unstage할 파일을 선택하세요.";
    render();
    return;
  }

  await runTask("선택 파일 Unstage", () => invokeCommand<string>("git_unstage_files", { path: project.path, files }));
  await refreshSelectedProject();
}

async function commitStaged() {
  const project = selectedProject();
  const message = state.commitMessage.trim();
  if (!project || !message) {
    state.error = "커밋 메시지를 입력하세요.";
    render();
    return;
  }

  if (stagedChanges().length === 0) {
    state.error = "Stage된 파일이 없습니다.";
    render();
    return;
  }

  await runTask("Stage된 파일 커밋", () =>
    invokeCommand<string>("git_commit_staged", {
      path: project.path,
      message,
    })
  );
  state.commitMessage = "";
  state.commitDialogOpen = false;
  await refreshSelectedProject();
}

async function selectChangeFile(path: string, staged: boolean) {
  const project = selectedProject();
  if (!project?.isGit) {
    return;
  }

  state.selectedChangePath = path;
  state.selectedChangeStaged = staged;
  state.changeDiff = null;
  state.changeDiffError = null;
  state.patchEditorOpen = false;
  state.patchText = "";
  render();

  try {
    const diff = await invokeCommand<GitFileDiff>("git_file_diff", {
      path: project.path,
      file: path,
      staged,
    });
    if (state.selectedChangePath === path && state.selectedChangeStaged === staged) {
      state.changeDiff = diff;
      state.patchText = diff.patch;
      render();
    }
  } catch (error) {
    if (state.selectedChangePath === path && state.selectedChangeStaged === staged) {
      state.changeDiffError = error instanceof Error ? error.message : String(error);
      render();
    }
  }
}

async function selectCommitFile(path: string) {
  const project = selectedProject();
  const hash = state.selectedCommitHash;
  if (!project?.isGit || !hash) {
    return;
  }

  state.selectedCommitFilePath = path;
  state.commitFileDiff = null;
  state.commitFileDiffError = null;
  updateCommitDetailDom();

  try {
    const diff = await invokeCommand<GitFileDiff>("git_commit_file_diff", {
      path: project.path,
      hash,
      file: path,
    });
    if (state.selectedCommitFilePath === path && state.selectedCommitHash === hash) {
      state.commitFileDiff = diff;
      updateCommitDetailDom();
    }
  } catch (error) {
    if (state.selectedCommitFilePath === path && state.selectedCommitHash === hash) {
      state.commitFileDiffError = error instanceof Error ? error.message : String(error);
      updateCommitDetailDom();
    }
  }
}

async function applyPatchTextToIndex() {
  const project = selectedProject();
  if (!project?.isGit || !state.patchText.trim()) {
    state.error = "Stage할 patch 텍스트가 없습니다.";
    render();
    return;
  }

  await runTask("Patch를 Stage에 적용", () =>
    invokeCommand<string>("git_apply_patch_to_index", {
      path: project.path,
      patch: state.patchText,
    })
  );
  state.patchEditorOpen = false;
  await refreshSelectedProject();
}

function selectedChangePaths() {
  return state.selectedChangePaths.filter((path) => state.changes.some((change) => change.path === path));
}

function stagedChanges() {
  return state.changes.filter((change) => change.staged);
}

function unstagedChanges() {
  return state.changes.filter((change) => !change.staged);
}

function setChangeSelected(path: string, selected: boolean) {
  if (selected) {
    if (!state.selectedChangePaths.includes(path)) {
      state.selectedChangePaths = [...state.selectedChangePaths, path];
    }
  } else {
    state.selectedChangePaths = state.selectedChangePaths.filter((candidate) => candidate !== path);
  }
  render();
}

function selectAllChanges() {
  state.selectedChangePaths = state.changes.map((change) => change.path);
  render();
}

function clearSelectedChanges() {
  state.selectedChangePaths = [];
  render();
}

async function selectCommit(hash: string) {
  const project = selectedProject();
  if (!project?.isGit) {
    return;
  }

  state.selectedCommitHash = hash;
  state.commitDetail = null;
  state.commitDetailError = null;
  state.selectedCommitFilePath = null;
  state.commitFileDiff = null;
  state.commitFileDiffError = null;
  updateCommitSelectionDom();
  updateCommitDetailDom();

  try {
    const detail = await invokeCommand<GitCommitDetail>("git_commit_detail", {
      path: project.path,
      hash,
    });
    if (detail && state.selectedCommitHash === hash) {
      state.commitDetail = detail;
      updateCommitDetailDom();
    }
  } catch (error) {
    state.commitDetailError = error instanceof Error ? error.message : String(error);
    updateCommitDetailDom();
  }
}

function updateCommitSelectionDom() {
  document.querySelectorAll<HTMLElement>(".commit-row[data-hash]").forEach((row) => {
    row.classList.toggle("selected", row.dataset.hash === state.selectedCommitHash);
  });
}

function updateCommitDetailDom() {
  const slot = document.querySelector<HTMLElement>("#commit-detail-slot");
  if (!slot) {
    render();
    return;
  }

  slot.innerHTML = renderCommitDetail();
  bindControls();
  createIcons({ icons });
}

function openCommitContextMenu(hash: string, x: number, y: number) {
  state.commitContextMenu = { hash, x, y };
  if (state.selectedCommitHash !== hash) {
    void selectCommit(hash);
  } else {
    render();
  }
}

async function checkoutCommit(hash: string) {
  const project = selectedProject();
  if (!project?.isGit) {
    return;
  }

  state.commitContextMenu = null;
  await runTask("커밋 체크아웃", () => invokeCommand<string>("git_checkout_commit", { path: project.path, hash }));
  await refreshSelectedProject();
}

function openBranchDialog(hash: string) {
  state.commitContextMenu = null;
  state.selectedCommitHash = hash;
  state.branchDialogOpen = true;
  state.newBranchName = "";
  render();
}

async function createBranchAtCommit() {
  const project = selectedProject();
  const hash = state.selectedCommitHash;
  const branchName = state.newBranchName.trim();
  if (!project?.isGit || !hash || !branchName) {
    state.error = "브랜치 이름을 입력하세요.";
    render();
    return;
  }

  await runTask("커밋에서 브랜치 생성", () =>
    invokeCommand<string>("git_create_branch_at_commit", {
      path: project.path,
      hash,
      branchName,
    })
  );
  state.branchDialogOpen = false;
  state.newBranchName = "";
  await refreshSelectedProject();
}

function openResetDialog(hash: string) {
  state.commitContextMenu = null;
  state.selectedCommitHash = hash;
  state.resetDialogOpen = true;
  state.resetMode = "mixed";
  render();
}

async function resetCurrentBranchToCommit() {
  const project = selectedProject();
  const hash = state.selectedCommitHash;
  if (!project?.isGit || !hash) {
    return;
  }

  if (state.resetMode === "hard") {
    const ok = window.confirm("Hard reset은 커밋 이후 변경사항과 작업 트리 변경을 버릴 수 있습니다. 계속할까요?");
    if (!ok) {
      return;
    }
  }

  await runTask("브랜치 Reset", () =>
    invokeCommand<string>("git_reset_to_commit", {
      path: project.path,
      hash,
      mode: state.resetMode,
    })
  );
  state.resetDialogOpen = false;
  await refreshSelectedProject();
}

async function checkoutBranch(branchName: string) {
  const project = selectedProject();
  if (!project) {
    return;
  }

  await runTask("브랜치 전환", () => invokeCommand<string>("git_checkout", { path: project.path, branchName }));
  await refreshSelectedProject();
}

async function openProjectInUnity() {
  const project = selectedProject();
  if (!project) {
    return;
  }

  await runTask("Unity 프로젝트 열기", () =>
    invokeCommand<string>("open_unity_project", {
      path: project.path,
      editorPath: state.selectedEditorPath || null,
    })
  );
  await refreshSelectedProject();
}

async function openSelectedProject() {
  const project = selectedProject();
  if (!project) {
    return;
  }

  if (project.isUnity) {
    await openProjectInUnity();
    return;
  }

  await revealProject();
}

async function revealProject() {
  const project = selectedProject();
  if (!project) {
    return;
  }

  await runTask("폴더 열기", () => invokeCommand<string>("reveal_in_file_manager", { path: project.path }));
}

function metric(label: string, value: number, tone = "neutral") {
  return `<div class="metric metric-${tone}"><span>${label}</span><strong>${value}</strong></div>`;
}

function statusPill(project: ProjectSummary) {
  if (project.syncError) {
    return `<span class="pill error">Fetch</span>`;
  }
  if (!project.isGit) {
    return `<span class="pill muted">No Git</span>`;
  }
  if ((project.git?.behind ?? 0) > 0) {
    return `<span class="pill behind">Behind ${project.git?.behind}</span>`;
  }
  if ((project.git?.ahead ?? 0) > 0) {
    return `<span class="pill ahead">Ahead ${project.git?.ahead}</span>`;
  }
  if (!project.git?.dirty) {
    return `<span class="pill clean">Clean</span>`;
  }
  return `<span class="pill dirty">Dirty</span>`;
}

function projectIcon(project: ProjectSummary) {
  if (project.isUnity) {
    return "Boxes";
  }
  if (project.isGit) {
    return "FolderGit2";
  }
  return "FolderOpen";
}

function currentRefLabel(project: ProjectSummary) {
  const git = project.git;
  if (!git) {
    return "no repository";
  }
  const tagText = git.tagsAtHead.length > 0 ? ` @ ${git.tagsAtHead.join(", ")}` : "";
  if (git.detached) {
    return `detached ${git.headSha ?? "HEAD"}${tagText}`;
  }
  return `${git.branch ?? "no branch"}${tagText}`;
}

function selectedEditorValue(project: ProjectSummary | null) {
  if (state.selectedEditorPath) {
    return state.selectedEditorPath;
  }
  if (project?.unityVersion) {
    return state.editors.find((editor) => editor.version === project.unityVersion)?.path ?? state.editors[0]?.path ?? "";
  }
  return state.editors[0]?.path ?? "";
}

function renderProjectList() {
  if (state.projects.length === 0) {
    return `
      <div class="empty-list">
        <i data-lucide="PackagePlus"></i>
        <strong>등록된 프로젝트 없음</strong>
      </div>
    `;
  }

  return state.projects
    .map((project) => {
      const isSelected = project.id === selectedProject()?.id;
      return `
        <button class="project-row ${isSelected ? "selected" : ""}" data-action="select-project" data-id="${project.id}" title="${project.path}">
          <span class="project-row-icon"><i data-lucide="${projectIcon(project)}"></i></span>
          <span class="project-row-main">
            <span class="project-row-title">${escapeHtml(project.name)}</span>
            <span class="project-row-sub">${escapeHtml(currentRefLabel(project))}${project.unityVersion ? ` · Unity ${escapeHtml(project.unityVersion)}` : ""}</span>
          </span>
          ${statusPill(project)}
          <span class="project-row-open" data-action="open-project-from-row" data-id="${project.id}" title="프로젝트 열기"><i data-lucide="Rocket"></i></span>
        </button>
      `;
    })
    .join("");
}

function renderCloneBox() {
  return `
    <section class="clone-box">
      <div class="clone-fields">
        <label>
          <span>Repository URL</span>
          <input id="clone-url" value="${escapeHtml(state.cloneUrl)}" placeholder="https://github.com/org/repo.git" />
        </label>
        <label>
          <span>Parent Folder</span>
          <div class="input-with-button">
            <input id="clone-parent" value="${escapeHtml(state.cloneParent)}" placeholder="C:\\Projects" />
            <button data-action="pick-clone-parent" title="폴더 선택"><i data-lucide="FolderOpen"></i></button>
          </div>
        </label>
      </div>
      <button class="primary-action" data-action="clone-repository">
        <i data-lucide="GitFork"></i>
        Clone & Open
      </button>
    </section>
  `;
}

function renderProjectView() {
  const project = selectedProject();
  return `
    ${renderCloneBox()}
    ${renderOverview(project)}
    ${renderCommitDialog(project)}
    ${renderCommitContextMenu()}
    ${renderResetDialog()}
    ${renderBranchDialog()}
  `;
}

function renderOverview(project: ProjectSummary | null) {
  if (!project) {
    return `
      <section class="welcome-panel">
        <div>
          <p class="eyebrow">Gitnity</p>
          <h1>Git 저장소와 Unity 프로젝트를 한 화면에서 관리합니다.</h1>
        </div>
        <button class="primary-action" data-action="add-project">
          <i data-lucide="Plus"></i>
          프로젝트 추가
        </button>
      </section>
    `;
  }

  const git = project.git;
  return `
    <section class="project-head">
      <div class="project-title-block">
        <div class="project-badge">
          <i data-lucide="${projectIcon(project)}"></i>
        </div>
        <div>
          <p class="eyebrow">${project.isUnity ? "Unity Project" : project.isGit ? "Git Repository" : "Local Project"}</p>
          <h1>${escapeHtml(project.name)}</h1>
          <p class="project-path">${escapeHtml(project.path)}</p>
        </div>
      </div>
      <div class="head-actions">
        <button class="primary-action" data-action="open-project"><i data-lucide="${project.isUnity ? "Rocket" : "FolderOpen"}"></i>Open Project</button>
        <button class="icon-button" data-action="refresh-selected" title="새로고침"><i data-lucide="RefreshCw"></i></button>
        <button class="icon-button" data-action="reveal-project" title="폴더 열기"><i data-lucide="FolderOpen"></i></button>
        <button class="danger-button" data-action="remove-selected" title="목록에서 제거"><i data-lucide="Trash2"></i></button>
      </div>
    </section>

    <section class="dashboard-grid">
      <div class="panel git-panel">
        <div class="panel-head">
          <div>
            <p class="eyebrow">Git Ref</p>
            <h2>${escapeHtml(currentRefLabel(project))}</h2>
          </div>
          ${statusPill(project)}
        </div>
        <div class="metrics">
          ${metric("Staged", git?.staged ?? 0, "green")}
          ${metric("Changed", git?.unstaged ?? 0, "amber")}
          ${metric("New", git?.untracked ?? 0, "blue")}
          ${metric("Conflicts", git?.conflicts ?? 0, "red")}
        </div>
        <div class="sync-row">
          <button data-action="git-fetch" ${!project.isGit ? "disabled" : ""}><i data-lucide="Download"></i>Fetch</button>
          <button data-action="git-pull" ${!project.isGit ? "disabled" : ""}><i data-lucide="GitPullRequestArrow"></i>Pull</button>
          <button data-action="git-push" ${!project.isGit ? "disabled" : ""}><i data-lucide="Upload"></i>Push</button>
        </div>
        <div class="ahead-behind">
          <span>Ahead <strong>${git?.ahead ?? 0}</strong></span>
          <span>Behind <strong>${git?.behind ?? 0}</strong></span>
          <span>${escapeHtml(git?.upstream ?? "upstream 없음")}</span>
          <span>${escapeHtml(git?.headSha ?? "")}</span>
        </div>
        ${project.syncError ? `<div class="inline-error">${escapeHtml(project.syncError)}</div>` : ""}
      </div>

      <div class="panel unity-panel">
        <div class="panel-head">
          <div>
            <p class="eyebrow">Unity</p>
            <h2>${escapeHtml(project.unityVersion ?? "버전 미확인")}</h2>
          </div>
          <button data-action="refresh-editors"><i data-lucide="HardDriveDownload"></i>설치 검색</button>
        </div>
        ${renderUnitySelector(project)}
      </div>
    </section>

    ${renderRepoWorkspace(project)}
  `;
}

function renderRepoWorkspace(project: ProjectSummary) {
  return `
    <section class="panel repo-workspace">
      <div class="panel-head compact">
        <div>
          <p class="eyebrow">Repository</p>
          <h2>${state.activeWorkTab === "changes" ? "변경 파일" : "리비전 히스토리"}</h2>
        </div>
        <div class="work-tabs">
          <button class="${state.activeWorkTab === "changes" ? "selected" : ""}" data-action="work-tab-changes">
            <i data-lucide="ListChecks"></i>
            Changes
          </button>
          <button class="${state.activeWorkTab === "history" ? "selected" : ""}" data-action="work-tab-history">
            <i data-lucide="History"></i>
            History
          </button>
        </div>
      </div>
      ${state.activeWorkTab === "changes" ? renderChangesTab(project) : renderHistoryTab()}
    </section>
  `;
}

function renderChangesTab(project: ProjectSummary) {
  const selectedCount = selectedChangePaths().length;
  const stagedCount = stagedChanges().length;
  return `
    <div class="changes-toolbar">
      <div class="change-counts">
        <span>${state.changes.length} changed</span>
        <span>${stagedCount} staged</span>
        <span>${selectedCount} selected</span>
      </div>
      <div class="change-actions">
        <button data-action="git-pull" ${!project.isGit ? "disabled" : ""}><i data-lucide="GitPullRequestArrow"></i>Pull</button>
        <button data-action="stage-selected" ${selectedCount === 0 ? "disabled" : ""}><i data-lucide="Plus"></i>Stage</button>
        <button data-action="unstage-selected" ${selectedCount === 0 ? "disabled" : ""}><i data-lucide="Minus"></i>Unstage</button>
        <button class="primary-action" data-action="open-commit-dialog" ${stagedCount === 0 ? "disabled" : ""}><i data-lucide="GitCommitHorizontal"></i>Commit Staged</button>
        <button data-action="git-push" ${!project.isGit ? "disabled" : ""}><i data-lucide="Upload"></i>Push</button>
      </div>
    </div>
    <div class="selection-actions">
      <button data-action="select-all-changes" ${state.changes.length === 0 ? "disabled" : ""}>Select All</button>
      <button data-action="clear-selected-changes" ${selectedCount === 0 ? "disabled" : ""}>Clear</button>
    </div>
    <div class="changes-stage-layout">
      <div>
        <div class="mini-heading">Changes</div>
        ${renderChangeList(unstagedChanges(), false)}
        <div class="mini-heading staged-heading">Staged</div>
        ${renderChangeList(stagedChanges(), true)}
      </div>
      ${renderWorktreeDiffPanel()}
    </div>
  `;
}

function renderHistoryTab() {
  return `
    <div class="history-layout">
      <div class="revision-sidebar">
        <div class="branch-tag-grid">
          <div>
            <div class="mini-heading">Branches</div>
            <div class="branch-list">${renderBranches()}</div>
          </div>
          <div>
            <div class="mini-heading">Tags</div>
            <div class="tag-list">${renderTags()}</div>
          </div>
        </div>
      </div>
      <div class="commit-history-grid">
        <div class="commit-list">
          ${renderCommits()}
        </div>
        <div id="commit-detail-slot">
          ${renderCommitDetail()}
        </div>
      </div>
    </div>
  `;
}

function renderUnitySelector(project: ProjectSummary) {
  if (state.editors.length === 0) {
    return `
      <div class="editor-empty">
        <span>설치된 Unity Editor를 찾지 못했습니다.</span>
        <button data-action="open-unity" ${!project.isUnity ? "disabled" : ""}><i data-lucide="Rocket"></i>기본 실행</button>
      </div>
    `;
  }

  const currentValue = selectedEditorValue(project);
  return `
    <div class="editor-picker">
      <label>
        <span>Unity Version</span>
        <select id="unity-editor-select" ${!project.isUnity ? "disabled" : ""}>
          ${state.editors
            .map(
              (editor) => `
                <option value="${escapeHtml(editor.path)}" ${editor.path === currentValue ? "selected" : ""}>
                  ${escapeHtml(editor.version)}
                </option>
              `
            )
            .join("")}
        </select>
      </label>
      <button class="primary-action" data-action="open-unity" ${!project.isUnity ? "disabled" : ""}>
        <i data-lucide="Rocket"></i>
        Open
      </button>
    </div>
    <div class="editor-path">${escapeHtml(currentValue || "Unity Editor 없음")}</div>
  `;
}

function renderChangePreview() {
  if (state.changes.length === 0) {
    return `<div class="subtle-empty">변경된 파일 없음</div>`;
  }

  return `
    <div class="change-preview">
      ${state.changes
        .slice(0, 8)
        .map(
          (change) => `
            <div class="change-row">
              <code>${escapeHtml(change.status)}</code>
              <span>${escapeHtml(change.path)}</span>
            </div>
          `
        )
        .join("")}
      ${state.changes.length > 8 ? `<div class="more-row">+${state.changes.length - 8} files</div>` : ""}
    </div>
  `;
}

function renderChangeList(changes: GitChangeRow[], stagedSection: boolean) {
  if (changes.length === 0) {
    return `<div class="subtle-empty">변경된 파일 없음</div>`;
  }

  return `
    <div class="change-list">
      ${changes
        .map((change) => {
          const checked = state.selectedChangePaths.includes(change.path);
          const active = state.selectedChangePath === change.path && state.selectedChangeStaged === change.staged;
          return `
            <div class="change-item ${change.staged ? "staged" : ""} ${active ? "selected" : ""}">
              <input type="checkbox" data-action="toggle-change-selection" data-path="${escapeHtml(change.path)}" ${checked ? "checked" : ""} />
              <code>${escapeHtml(change.status)}</code>
              <button data-action="select-change-file" data-path="${escapeHtml(change.path)}" data-staged="${change.staged ? "true" : "false"}">${escapeHtml(change.path)}</button>
              <strong>${change.staged ? "Staged" : "Unstaged"}</strong>
            </div>
          `;
        })
        .join("")}
    </div>
  `;
}

function renderWorktreeDiffPanel() {
  if (!state.selectedChangePath) {
    return `<div class="diff-panel subtle-empty"><span>파일을 선택하면 변경 내용을 볼 수 있습니다.</span></div>`;
  }

  if (state.changeDiffError) {
    return `<div class="diff-panel inline-error">${escapeHtml(state.changeDiffError)}</div>`;
  }

  if (!state.changeDiff) {
    return `<div class="diff-panel subtle-empty"><span>diff를 불러오는 중입니다.</span></div>`;
  }

  return `
    <div class="diff-panel">
      <div class="diff-head">
        <div>
          <p class="eyebrow">${state.selectedChangeStaged ? "Staged Diff" : "Working Tree Diff"}</p>
          <h3>${escapeHtml(state.changeDiff.path)}</h3>
        </div>
        <button data-action="toggle-patch-editor" ${state.selectedChangeStaged ? "disabled" : ""}><i data-lucide="TextSelect"></i>Patch Text</button>
      </div>
      ${state.patchEditorOpen ? renderPatchEditor() : ""}
      ${renderPatch(state.changeDiff.patch)}
    </div>
  `;
}

function renderPatchEditor() {
  return `
    <div class="patch-editor">
      <label>
        <span>Stage할 patch 텍스트</span>
        <textarea id="patch-text" rows="8">${escapeHtml(state.patchText)}</textarea>
      </label>
      <div class="modal-actions">
        <button data-action="reset-patch-text">원본 diff로 되돌리기</button>
        <button class="primary-action" data-action="apply-patch-text"><i data-lucide="Plus"></i>Apply to Stage</button>
      </div>
    </div>
  `;
}

function renderStagedChangeList() {
  const staged = stagedChanges();
  if (staged.length === 0) {
    return `<div class="subtle-empty">Stage된 파일 없음</div>`;
  }

  return `
    <div class="change-preview">
      ${staged
        .map(
          (change) => `
            <div class="change-row">
              <code>${escapeHtml(change.status)}</code>
              <span>${escapeHtml(change.path)}</span>
            </div>
          `
        )
        .join("")}
    </div>
  `;
}

function renderBranches() {
  if (state.branches.length === 0) {
    return `<div class="subtle-empty">브랜치 정보 없음</div>`;
  }

  return state.branches
    .map(
      (branch) => `
      <button class="branch-row ${branch.current ? "current" : ""}" data-action="checkout-branch" data-branch="${escapeHtml(branch.name)}" ${branch.current ? "disabled" : ""}>
        <span><i data-lucide="GitBranch"></i>${escapeHtml(branch.name)}</span>
        <small>${escapeHtml(branch.upstream ?? "")}</small>
      </button>
    `
    )
    .join("");
}

function renderTags() {
  if (state.tags.length === 0) {
    return `<div class="subtle-empty">태그 정보 없음</div>`;
  }

  return state.tags
    .slice(0, 24)
    .map((tag) => `<span class="tag-chip ${tag.pointsAtHead ? "active" : ""}"><i data-lucide="Tag"></i>${escapeHtml(tag.name)}</span>`)
    .join("");
}

function renderCommits() {
  if (state.commits.length === 0) {
    return `<div class="subtle-empty">커밋 히스토리 없음</div>`;
  }

  return state.commits
    .map(
      (commit) => `
      <button class="commit-row ${state.selectedCommitHash === commit.hash ? "selected" : ""}" data-action="select-commit" data-hash="${escapeHtml(commit.hash)}">
        <code>${escapeHtml(commit.shortHash)}</code>
        <div>
          <strong>${escapeHtml(commit.subject)}</strong>
          <span>${escapeHtml(commit.author)} · ${escapeHtml(commit.relativeTime)}</span>
        </div>
      </button>
    `
    )
    .join("");
}

function renderCommitDetail() {
  if (!state.selectedCommitHash) {
    return `
      <div class="commit-detail subtle-empty">
        <span>커밋을 선택하면 상세 정보가 표시됩니다.</span>
      </div>
    `;
  }

  if (state.commitDetailError) {
    return `<div class="commit-detail inline-error">${escapeHtml(state.commitDetailError)}</div>`;
  }

  if (!state.commitDetail) {
    return `
      <div class="commit-detail subtle-empty">
        <span>커밋 상세를 불러오는 중입니다.</span>
      </div>
    `;
  }

  const detail = state.commitDetail;
  return `
    <div class="commit-detail">
      <div class="commit-detail-head">
        <code>${escapeHtml(detail.shortHash)}</code>
        <div>
          <strong>${escapeHtml(detail.subject)}</strong>
          <span>${escapeHtml(detail.author)} &lt;${escapeHtml(detail.authorEmail)}&gt;</span>
        </div>
      </div>
      <div class="commit-meta-grid">
        <span>Full hash</span><code>${escapeHtml(detail.hash)}</code>
        <span>Date</span><strong>${escapeHtml(detail.authoredAt)}</strong>
        <span>When</span><strong>${escapeHtml(detail.relativeTime)}</strong>
        <span>Stats</span><strong>+${detail.additions} / -${detail.deletions}</strong>
      </div>
      <div class="revision-actions">
        <button data-action="detail-checkout-commit" data-hash="${escapeHtml(detail.hash)}"><i data-lucide="GitCommitHorizontal"></i>Checkout</button>
        <button data-action="detail-create-branch" data-hash="${escapeHtml(detail.hash)}"><i data-lucide="GitBranch"></i>Branch</button>
        <button class="danger-button" data-action="detail-reset-branch" data-hash="${escapeHtml(detail.hash)}"><i data-lucide="RotateCcw"></i>Reset</button>
      </div>
      ${
        detail.body
          ? `<pre class="commit-body">${escapeHtml(detail.body)}</pre>`
          : `<div class="commit-body empty">본문 메시지 없음</div>`
      }
      <div class="commit-file-list">
        ${renderCommitFiles(detail.files)}
      </div>
      ${renderCommitFileDiffPanel()}
    </div>
  `;
}

function renderCommitFiles(files: GitCommitFile[]) {
  if (files.length === 0) {
    return `<div class="subtle-empty">변경 파일 없음</div>`;
  }

  return files
    .map(
      (file) => `
        <button class="commit-file-row ${state.selectedCommitFilePath === file.path ? "selected" : ""}" data-action="select-commit-file" data-path="${escapeHtml(file.path)}">
          <span>${escapeHtml(file.path)}</span>
          <code>${formatNumstat(file.additions, "+")}</code>
          <code>${formatNumstat(file.deletions, "-")}</code>
        </button>
      `
    )
    .join("");
}

function formatNumstat(value: number | null, prefix: string) {
  return value === null ? "-" : `${prefix}${value}`;
}

function renderCommitFileDiffPanel() {
  if (!state.selectedCommitFilePath) {
    return `<div class="commit-file-diff subtle-empty"><span>변경 파일을 선택하면 이 커밋의 diff가 표시됩니다.</span></div>`;
  }

  if (state.commitFileDiffError) {
    return `<div class="commit-file-diff inline-error">${escapeHtml(state.commitFileDiffError)}</div>`;
  }

  if (!state.commitFileDiff) {
    return `<div class="commit-file-diff subtle-empty"><span>파일 diff를 불러오는 중입니다.</span></div>`;
  }

  return `
    <div class="commit-file-diff">
      <div class="diff-head">
        <div>
          <p class="eyebrow">Commit File Diff</p>
          <h3>${escapeHtml(state.commitFileDiff.path)}</h3>
        </div>
      </div>
      ${renderPatch(state.commitFileDiff.patch)}
    </div>
  `;
}

function renderPatch(patch: string) {
  if (!patch.trim()) {
    return `<div class="subtle-empty">표시할 diff가 없습니다.</div>`;
  }

  return `
    <pre class="diff-view">${patch
      .split("\n")
      .map((line) => `<span class="${diffLineClass(line)}">${escapeHtml(line || " ")}</span>`)
      .join("")}</pre>
  `;
}

function diffLineClass(line: string) {
  if (line.startsWith("+++") || line.startsWith("---")) {
    return "diff-line diff-meta";
  }
  if (line.startsWith("+")) {
    return "diff-line diff-add";
  }
  if (line.startsWith("-")) {
    return "diff-line diff-del";
  }
  if (line.startsWith("@@")) {
    return "diff-line diff-hunk";
  }
  if (line.startsWith("diff ") || line.startsWith("index ") || line.startsWith("new file") || line.startsWith("deleted file")) {
    return "diff-line diff-meta";
  }
  return "diff-line";
}

function renderCommitContextMenu() {
  const menu = state.commitContextMenu;
  if (!menu) {
    return "";
  }

  const left = Math.max(8, Math.min(menu.x, window.innerWidth - 248));
  const top = Math.max(8, Math.min(menu.y, window.innerHeight - 162));
  return `
    <div class="context-menu-shield" data-action="close-context-menu"></div>
    <div class="context-menu" style="left: ${left}px; top: ${top}px;">
      <button data-action="context-checkout-commit" data-hash="${escapeHtml(menu.hash)}">
        <i data-lucide="GitCommitHorizontal"></i>
        Checkout commit
      </button>
      <button data-action="context-create-branch" data-hash="${escapeHtml(menu.hash)}">
        <i data-lucide="GitBranch"></i>
        Branch from commit
      </button>
      <button data-action="context-reset-branch" data-hash="${escapeHtml(menu.hash)}">
        <i data-lucide="RotateCcw"></i>
        Reset current branch
      </button>
    </div>
  `;
}

function renderResetDialog() {
  if (!state.resetDialogOpen || !state.selectedCommitHash) {
    return "";
  }

  const shortHash = state.selectedCommitHash.slice(0, 12);
  return `
    <div class="modal-backdrop">
      <section class="modal small-modal">
        <div class="panel-head compact">
          <div>
            <p class="eyebrow">Reset</p>
            <h2>현재 브랜치를 ${escapeHtml(shortHash)}로 이동</h2>
          </div>
          <button class="icon-button" data-action="close-reset-dialog" title="닫기"><i data-lucide="X"></i></button>
        </div>
        <div class="reset-options">
          ${renderResetOption("soft", "Soft", "HEAD만 이동하고 index와 작업 트리는 유지합니다.")}
          ${renderResetOption("mixed", "Mixed", "HEAD와 index를 이동하고 작업 트리는 유지합니다.")}
          ${renderResetOption("hard", "Hard", "HEAD, index, 작업 트리를 모두 되돌립니다. 변경사항이 사라질 수 있습니다.")}
        </div>
        <div class="modal-actions">
          <button data-action="close-reset-dialog">취소</button>
          <button class="danger-button" data-action="confirm-reset-branch"><i data-lucide="RotateCcw"></i>Reset</button>
        </div>
      </section>
    </div>
  `;
}

function renderResetOption(mode: ResetMode, title: string, description: string) {
  return `
    <label class="reset-option ${state.resetMode === mode ? "selected" : ""}">
      <input type="radio" name="reset-mode" value="${mode}" ${state.resetMode === mode ? "checked" : ""} />
      <span>
        <strong>${title}</strong>
        <small>${description}</small>
      </span>
    </label>
  `;
}

function renderBranchDialog() {
  if (!state.branchDialogOpen || !state.selectedCommitHash) {
    return "";
  }

  return `
    <div class="modal-backdrop">
      <section class="modal small-modal">
        <div class="panel-head compact">
          <div>
            <p class="eyebrow">Branch</p>
            <h2>선택 커밋에서 브랜치 생성</h2>
          </div>
          <button class="icon-button" data-action="close-branch-dialog" title="닫기"><i data-lucide="X"></i></button>
        </div>
        <label>
          <span>Branch Name</span>
          <input id="new-branch-name" value="${escapeHtml(state.newBranchName)}" placeholder="feature/new-work" />
        </label>
        <div class="modal-actions">
          <button data-action="close-branch-dialog">취소</button>
          <button class="primary-action" data-action="confirm-create-branch"><i data-lucide="GitBranch"></i>Create & Checkout</button>
        </div>
      </section>
    </div>
  `;
}

function renderCommitDialog(project: ProjectSummary | null) {
  if (!state.commitDialogOpen || !project) {
    return "";
  }

  return `
    <div class="modal-backdrop">
      <section class="modal">
        <div class="panel-head compact">
          <div>
            <p class="eyebrow">Commit</p>
            <h2>${escapeHtml(project.name)}</h2>
          </div>
          <button class="icon-button" data-action="close-commit-dialog" title="닫기"><i data-lucide="X"></i></button>
        </div>
        <div class="changed-files">
          ${renderStagedChangeList()}
        </div>
        <label>
          <span>Commit Message</span>
          <textarea id="commit-message" rows="4" placeholder="커밋 메시지">${escapeHtml(state.commitMessage)}</textarea>
        </label>
        <div class="modal-actions">
          <button data-action="close-commit-dialog">취소</button>
          <button class="primary-action" data-action="commit-staged" ${stagedChanges().length === 0 ? "disabled" : ""}>
            <i data-lucide="GitCommitHorizontal"></i>
            Commit Staged
          </button>
        </div>
      </section>
    </div>
  `;
}

function renderSettingsView() {
  return `
    <section class="project-head">
      <div class="project-title-block">
        <div class="project-badge"><i data-lucide="Settings"></i></div>
        <div>
          <p class="eyebrow">Settings</p>
          <h1>Git 설정</h1>
          <p class="project-path">클론 기본값과 Git Credential Manager 토큰을 관리합니다.</p>
        </div>
      </div>
      <button class="primary-action" data-action="save-settings"><i data-lucide="Save"></i>저장</button>
    </section>

    <section class="settings-grid">
      <div class="panel">
        <div class="panel-head compact">
          <div>
            <p class="eyebrow">Clone</p>
            <h2>부모 레포 / 폴더</h2>
          </div>
          <i class="panel-icon" data-lucide="Database"></i>
        </div>
        <div class="settings-form">
          <label>
            <span>Parent Repository URL</span>
            <input id="parent-repo-url" value="${escapeHtml(state.settings.parentRepoUrl ?? "")}" placeholder="https://github.com/org/parent.git" />
          </label>
          <label>
            <span>Default Parent Folder</span>
            <div class="input-with-button">
              <input id="default-clone-parent" value="${escapeHtml(state.settings.defaultCloneParent ?? "")}" placeholder="C:\\Projects" />
              <button data-action="pick-default-parent" title="폴더 선택"><i data-lucide="FolderOpen"></i></button>
            </div>
          </label>
        </div>
      </div>

      <div class="panel">
        <div class="panel-head compact">
          <div>
            <p class="eyebrow">Access Token</p>
            <h2>Git 토큰</h2>
          </div>
          <i class="panel-icon" data-lucide="KeyRound"></i>
        </div>
        <div class="settings-form">
          <input id="token-label" value="${escapeHtml(state.tokenLabel)}" placeholder="Label" />
          <input id="token-host" value="${escapeHtml(state.tokenHost)}" placeholder="github.com" />
          <input id="token-username" value="${escapeHtml(state.tokenUsername)}" placeholder="Username" />
          <input id="token-value" value="${escapeHtml(state.tokenValue)}" type="password" placeholder="Personal access token" />
          <button class="primary-action" data-action="save-token"><i data-lucide="KeyRound"></i>Credential 저장</button>
        </div>
        <div class="token-list">
          ${renderTokenList()}
        </div>
      </div>
    </section>
  `;
}

function renderTokenList() {
  if (state.settings.gitTokens.length === 0) {
    return `<div class="subtle-empty">저장된 토큰 없음</div>`;
  }

  return state.settings.gitTokens
    .map(
      (token) => `
        <div class="token-row">
          <div>
            <strong>${escapeHtml(token.label || token.host)}</strong>
            <span>${escapeHtml(token.username)} @ ${escapeHtml(token.host)}</span>
          </div>
          <button class="danger-button" data-action="delete-token" data-id="${escapeHtml(token.id)}"><i data-lucide="Trash2"></i>삭제</button>
        </div>
      `
    )
    .join("");
}

function render() {
  if (!app) {
    return;
  }

  app.innerHTML = `
    <main class="shell">
      <aside class="sidebar">
        <div class="brand">
          <div class="brand-mark"><i data-lucide="GitFork"></i></div>
          <div>
            <strong>Gitnity</strong>
            <span>Git + Unity Hub</span>
          </div>
        </div>
        <div class="nav-tabs">
          <button class="${state.view === "projects" ? "selected" : ""}" data-action="view-projects"><i data-lucide="FolderGit2"></i>Projects</button>
          <button class="${state.view === "settings" ? "selected" : ""}" data-action="view-settings"><i data-lucide="Settings"></i>Settings</button>
        </div>
        <div class="sidebar-actions">
          <button class="primary-action" data-action="add-project"><i data-lucide="Plus"></i>추가</button>
          <button data-action="fetch-all-projects"><i data-lucide="RefreshCw"></i>Fetch All</button>
        </div>
        <div class="project-list">
          ${renderProjectList()}
        </div>
      </aside>
      <section class="content">
        ${state.error ? `<div class="toast error"><i data-lucide="X"></i>${escapeHtml(state.error)}</div>` : ""}
        ${state.busy ? `<div class="toast busy"><i data-lucide="LoaderCircle"></i>${escapeHtml(state.busyLabel)}</div>` : ""}
        ${state.view === "settings" ? renderSettingsView() : renderProjectView()}
      </section>
    </main>
  `;

  bindControls();
  createIcons({ icons });
}

function bindControls() {
  document.querySelectorAll<HTMLElement>("[data-action]:not([data-bound='true'])").forEach((element) => {
    element.dataset.bound = "true";
    element.addEventListener("click", (event) => {
      const target = event.currentTarget as HTMLElement;
      const action = target.dataset.action;
      let shouldPreventDefault = true;

      switch (action) {
        case "view-projects":
          state.view = "projects";
          render();
          break;
        case "view-settings":
          state.view = "settings";
          render();
          break;
        case "work-tab-changes":
          state.activeWorkTab = "changes";
          render();
          break;
        case "work-tab-history":
          state.activeWorkTab = "history";
          render();
          break;
        case "add-project":
          void addProject();
          break;
        case "fetch-all-projects":
          void fetchAllProjects();
          break;
        case "select-project":
          if (target.dataset.id) {
            state.view = "projects";
            setSelected(target.dataset.id);
          }
          break;
        case "open-project":
          void openSelectedProject();
          break;
        case "open-project-from-row":
          event.stopPropagation();
          if (target.dataset.id) {
            state.view = "projects";
            state.selectedProjectId = target.dataset.id;
            void hydrateProjectDetails().then(() => openSelectedProject());
          }
          break;
        case "refresh-selected":
          void refreshSelectedProject();
          break;
        case "remove-selected":
          void removeSelectedProject();
          break;
        case "reveal-project":
          void revealProject();
          break;
        case "git-fetch":
          void gitAction("fetch");
          break;
        case "git-pull":
          void gitAction("pull");
          break;
        case "git-push":
          void gitAction("push");
          break;
        case "open-commit-dialog":
          void openCommitDialog();
          break;
        case "close-commit-dialog":
          state.commitDialogOpen = false;
          render();
          break;
        case "commit-staged":
          void commitStaged();
          break;
        case "stage-selected":
          void stageSelectedFiles();
          break;
        case "unstage-selected":
          void unstageSelectedFiles();
          break;
        case "select-all-changes":
          selectAllChanges();
          break;
        case "clear-selected-changes":
          clearSelectedChanges();
          break;
        case "toggle-change-selection":
          if (target.dataset.path) {
            const input = target as HTMLInputElement;
            setChangeSelected(target.dataset.path, input.checked);
          }
          shouldPreventDefault = false;
          break;
        case "select-change-file":
          if (target.dataset.path) void selectChangeFile(target.dataset.path, target.dataset.staged === "true");
          break;
        case "toggle-patch-editor":
          state.patchEditorOpen = !state.patchEditorOpen;
          if (state.patchEditorOpen && state.changeDiff) {
            state.patchText = state.changeDiff.patch;
          }
          render();
          break;
        case "reset-patch-text":
          state.patchText = state.changeDiff?.patch ?? "";
          render();
          break;
        case "apply-patch-text":
          void applyPatchTextToIndex();
          break;
        case "select-commit":
          if (target.dataset.hash) void selectCommit(target.dataset.hash);
          break;
        case "select-commit-file":
          if (target.dataset.path) void selectCommitFile(target.dataset.path);
          break;
        case "close-context-menu":
          state.commitContextMenu = null;
          render();
          break;
        case "context-checkout-commit":
          if (target.dataset.hash) void checkoutCommit(target.dataset.hash);
          break;
        case "context-create-branch":
          if (target.dataset.hash) openBranchDialog(target.dataset.hash);
          break;
        case "context-reset-branch":
          if (target.dataset.hash) openResetDialog(target.dataset.hash);
          break;
        case "detail-checkout-commit":
          if (target.dataset.hash) void checkoutCommit(target.dataset.hash);
          break;
        case "detail-create-branch":
          if (target.dataset.hash) openBranchDialog(target.dataset.hash);
          break;
        case "detail-reset-branch":
          if (target.dataset.hash) openResetDialog(target.dataset.hash);
          break;
        case "close-reset-dialog":
          state.resetDialogOpen = false;
          render();
          break;
        case "confirm-reset-branch":
          void resetCurrentBranchToCommit();
          break;
        case "close-branch-dialog":
          state.branchDialogOpen = false;
          render();
          break;
        case "confirm-create-branch":
          void createBranchAtCommit();
          break;
        case "checkout-branch":
          if (target.dataset.branch) void checkoutBranch(target.dataset.branch);
          break;
        case "refresh-editors":
          void refreshEditors();
          break;
        case "open-unity":
          void openProjectInUnity();
          break;
        case "pick-clone-parent":
          void pickCloneParent();
          break;
        case "clone-repository":
          void cloneRepository();
          break;
        case "pick-default-parent":
          void pickDefaultParent();
          break;
        case "save-settings":
          void saveSettings();
          break;
        case "save-token":
          void saveToken();
          break;
        case "delete-token":
          if (target.dataset.id) void deleteToken(target.dataset.id);
          break;
      }

      if (shouldPreventDefault) {
        event.preventDefault();
      }
    });
  });

  document.querySelectorAll<HTMLElement>(".commit-row[data-hash]:not([data-context-bound='true'])").forEach((element) => {
    element.dataset.contextBound = "true";
    element.addEventListener("contextmenu", (event) => {
      event.preventDefault();
      event.stopPropagation();
      const hash = element.dataset.hash;
      if (hash) {
        openCommitContextMenu(hash, event.clientX, event.clientY);
      }
    });
  });

  bindInput("#commit-message", (value) => {
    state.commitMessage = value;
  });
  bindInput("#clone-url", (value) => {
    state.cloneUrl = value;
  });
  bindInput("#clone-parent", (value) => {
    state.cloneParent = value;
  });
  bindInput("#token-label", (value) => {
    state.tokenLabel = value;
  });
  bindInput("#token-host", (value) => {
    state.tokenHost = value;
  });
  bindInput("#token-username", (value) => {
    state.tokenUsername = value;
  });
  bindInput("#token-value", (value) => {
    state.tokenValue = value;
  });
  bindInput("#new-branch-name", (value) => {
    state.newBranchName = value;
  });
  bindInput("#patch-text", (value) => {
    state.patchText = value;
  });

  const editorSelect = document.querySelector<HTMLSelectElement>("#unity-editor-select");
  editorSelect?.addEventListener("change", () => {
    state.selectedEditorPath = editorSelect.value;
    render();
  });

  document.querySelectorAll<HTMLInputElement>("input[name='reset-mode']").forEach((element) => {
    element.addEventListener("change", () => {
      state.resetMode = element.value as ResetMode;
      render();
    });
  });
}

function bindInput(selector: string, onChange: (value: string) => void) {
  const element = document.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector);
  element?.addEventListener("input", () => onChange(element.value));
}

function inputValue(selector: string) {
  return document.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector)?.value ?? "";
}

function escapeHtml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

render();
void initialize();
