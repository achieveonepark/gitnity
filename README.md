# Gitnity

Gitnity is a Tauri desktop MVP for managing Git repositories and Unity projects in one place.

## Current Features

- Add local projects and persist the project list in the app config directory.
- Detect Git repositories, active branch, upstream, ahead/behind, staged, changed, untracked, and conflicted files.
- Display the current branch, detached HEAD state, HEAD hash, and tags pointing at HEAD.
- List local branches, recent tags, changed files, and recent commits.
- Fetch, pull, push, checkout local branches, and commit all changes with a message.
- Fetch all registered repositories and mark repositories that are ahead, behind, dirty, or failed to fetch.
- Clone a Git repository into a selected parent folder.
- Clone Unity repositories and immediately open them when `Assets`, `Packages`, and `ProjectSettings` are present.
- Detect Unity projects from `Assets`, `Packages`, `ProjectSettings`, and `ProjectSettings/ProjectVersion.txt`.
- Detect installed Unity Editor versions from Unity Hub paths on Windows and macOS.
- Pick a Unity Editor version from a dropdown before opening a project.
- Open Unity projects with the selected editor, the newest detected editor, Unity Hub, or the file manager fallback.
- Settings tab for default clone parent folder, parent repository URL, and Git access token profiles.
- Git tokens are sent to `git credential approve`; Gitnity stores token metadata only, not the raw token.

## Development

```bash
npm install
npm run tauri:dev
```

PowerShell may block `npm` on Windows depending on execution policy. If that happens, use `npm.cmd` for direct terminal commands:

```powershell
npm.cmd install
npm.cmd run tauri:dev
```

## Build

Windows installer:

```powershell
npm.cmd run tauri:build:windows
```

The generated NSIS installer is written to:

```text
src-tauri/target/release/bundle/nsis/Gitnity_0.1.0_x64-setup.exe
```

Optional MSI:

```powershell
npm.cmd run tauri:build:windows:msi
```

macOS app and DMG, run on macOS with Xcode Command Line Tools installed:

```bash
npm run tauri:build:mac
```

## Planning Notes

The current code keeps the product shape intentionally small: project registry, Git command wrapper, Unity editor discovery, and a dense desktop UI. Good next steps are per-file staging, diff view, merge conflict helpers, Unity template/project creation, editor module management, and Git account/SSH diagnostics.
