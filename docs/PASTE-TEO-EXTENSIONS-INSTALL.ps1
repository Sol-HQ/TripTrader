# Install recommended extensions on Optimus (Cursor) — same Extension IDs as VS Code + Marketplace
# Source: scripts/bootstrap-headless.ps1 Phase 5 + .vscode/extensions.json
# Parity / links / VSIX: docs/EXTENSIONS-CURSOR-AND-VSCODE.md
# Run in PowerShell 7+:  pwsh -File .\docs\PASTE-TEO-EXTENSIONS-INSTALL.ps1
# Prerequisite: "Shell Command: Install 'cursor' command in PATH" (Cursor) — or set $CursorExe below.
#   Optional:  $env:CursorExe = "C:\Users\...\AppData\Local\Programs\cursor\Cursor.exe"
$ErrorActionPreference = "Continue"

$bin = $null
if ($env:CursorExe -and (Test-Path $env:CursorExe)) { $bin = $env:CursorExe }
# Prefer Cursor; fall back to code / code-insiders
if (-not $bin) {
foreach ($c in @("cursor", "code", "code-insiders")) {
    if (Get-Command $c -ErrorAction SilentlyContinue) { $bin = $c; break }
}
}
if (-not $bin) {
    $candidates = @(
        "$env:LOCALAPPDATA\Programs\cursor\Cursor.exe",
        "$env:LOCALAPPDATA\Programs\Cursor\Cursor.exe"
    )
    foreach ($p in $candidates) {
        if (Test-Path $p) { $bin = $p; break }
    }
}
if (-not $bin) {
    Write-Error "Could not find cursor/code. Set env var CursorExe to the full path of Cursor.exe, or install the shell command (Cursor) / add VS Code to PATH."
    exit 1
}

$extensions = @(
    "github.copilot-chat",
    "github.vscode-pull-request-github",
    "github.vscode-github-actions",
    "ms-vscode.vscode-typescript-next",
    "dbaeumer.vscode-eslint",
    "esbenp.prettier-vscode",
    "rust-lang.rust-analyzer",
    "ms-python.python",
    "ms-vscode.powershell",
    "tamasfe.even-better-toml",
    "redhat.vscode-yaml",
    "ackeeblockchain.solana",
    "solana-developers.solana-vs-code-extension-pack",
    "ayushh.vscode-anchor",
    "supabase.vscode-supabase-extension",
    "supabase.postgrestools",
    "ms-vscode-remote.remote-ssh",
    "ms-vscode-remote.remote-ssh-edit",
    "ms-vscode.remote-explorer",
    "ms-vscode.remote-server",
    "ms-azuretools.vscode-docker",
    "eamodio.gitlens",
    "aaron-bond.better-comments",
    "usernamehw.errorlens",
    "mikestead.dotenv",
    "christian-kohler.path-intellisense",
    "christian-kohler.npm-intellisense",
    "fill-labs.dependi",
    "yzhang.markdown-all-in-one",
    "streetsidesoftware.code-spell-checker",
    "wallabyjs.console-ninja",
    "snyk-security.snyk-vulnerability-scanner",
    "ms-windows-ai-studio.windows-ai-studio",
    "ms-vscode.vscode-speech",
    "ms-vscode.vscode-websearchforcopilot"
)

Write-Host "Using: $bin" -ForegroundColor Cyan
foreach ($ext in $extensions) {
    Write-Host "Installing $ext ..."
    & $bin --install-extension $ext --force
}
Write-Host "Done. $($extensions.Count) extensions requested." -ForegroundColor Green
