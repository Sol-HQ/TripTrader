<#
.SYNOPSIS
    Feeds project context into Ollama's knightrader model via conversation seeding.
.DESCRIPTION
    Reads key project files and sends them to Ollama as context, building the
    model's "working memory" of the codebase. Run this on the headless machine
    (or remotely via setup-headless.ps1) after Ollama is running.

    This does NOT fine-tune — it creates a long-context conversation that the
    model can reference for subsequent queries.
.EXAMPLE
    .\seed-ollama-context.ps1                     # Local run on headless
    .\seed-ollama-context.ps1 -OllamaUrl http://192.168.1.100:11434  # Remote
#>

param(
    [string]$OllamaUrl = "http://127.0.0.1:11434",
    [string]$Model = "knightrader",
    [string]$RepoPath = "F:\SOLANA2026\TRADINGASSIST\Asolana-trading-agent-stack\solana-trading-agent-stack"
)

$ErrorActionPreference = "Continue"

Write-Host "`n═══════════════════════════════════════" -ForegroundColor Cyan
Write-Host "  KnighTrader Context Seeder" -ForegroundColor Cyan
Write-Host "═══════════════════════════════════════`n" -ForegroundColor Cyan

# Check Ollama is reachable
try {
    $tags = Invoke-RestMethod -Uri "$OllamaUrl/api/tags" -TimeoutSec 5
    $modelExists = $tags.models | Where-Object { $_.name -match $Model }
    if (-not $modelExists) {
        Write-Host "  Model '$Model' not found. Available: $(($tags.models | ForEach-Object { $_.name }) -join ', ')" -ForegroundColor Red
        Write-Host "  Run 'ollama create knightrader -f scripts/Modelfile.knightrader' first." -ForegroundColor Yellow
        exit 1
    }
    Write-Host "  ✓ Ollama reachable, model '$Model' found" -ForegroundColor Green
} catch {
    Write-Host "  ✗ Cannot reach Ollama at $OllamaUrl" -ForegroundColor Red
    Write-Host "  Start it: ollama serve" -ForegroundColor Yellow
    exit 1
}

# Define the key files to feed — ordered by importance
$contextFiles = @(
    # Architecture & rules
    @{ Path = "AGENTS.md";                              Label = "Agent rules and forbidden behaviors" },
    @{ Path = "docs\architecture\service-boundaries.md"; Label = "Service architecture boundaries" },
    @{ Path = "docs\architecture\latency-budget.md";    Label = "Latency budget constraints" },

    # Shared types (the contract between all services)
    @{ Path = "packages\shared-types\src\index.ts";     Label = "Shared TypeScript types" },

    # Service entry points
    @{ Path = "services\execution-engine\src\index.ts"; Label = "Execution engine entry" },
    @{ Path = "services\ingest-worker\src\index.ts";    Label = "Ingest worker entry" },
    @{ Path = "services\market-engine\src\index.ts";    Label = "Market engine entry" },

    # Main UI
    @{ Path = "apps\ops-console\app\page.tsx";          Label = "Ops console main page" },

    # Supabase schema
    @{ Path = "supabase\migrations\001_initial_schema.sql"; Label = "Database schema" },
    @{ Path = "supabase\migrations\002_agent_tasks.sql";    Label = "Agent task queue schema" },

    # Config
    @{ Path = "package.json";                           Label = "Root package.json" },
    @{ Path = "supabase\config.toml";                   Label = "Supabase config" },
    @{ Path = "vercel.json";                            Label = "Vercel config" },

    # Key skill docs
    @{ Path = "docs\skills\00-system-architecture.md";  Label = "System architecture skill" },
    @{ Path = "docs\skills\05-jupiter-execution.md";    Label = "Jupiter execution skill" },
    @{ Path = "docs\skills\02-helius-streaming.md";     Label = "Helius streaming skill" },
    @{ Path = "docs\skills\04-rule-engine.md";          Label = "Rule engine skill" }
)

# Build a single combined context document
$contextDoc = @()
$contextDoc += "# KnighTrader Project Context"
$contextDoc += "# Generated $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')"
$contextDoc += "# Total files: $($contextFiles.Count)"
$contextDoc += ""

$loaded = 0
foreach ($file in $contextFiles) {
    $fullPath = Join-Path $RepoPath $file.Path
    if (Test-Path $fullPath) {
        $content = Get-Content $fullPath -Raw -ErrorAction SilentlyContinue
        if ($content) {
            # Truncate very large files to ~8K chars to stay within context window
            if ($content.Length -gt 8000) {
                $content = $content.Substring(0, 8000) + "`n... [truncated at 8000 chars]"
            }
            $contextDoc += "═══ FILE: $($file.Path) ═══"
            $contextDoc += "# $($file.Label)"
            $contextDoc += $content
            $contextDoc += ""
            $loaded++
            Write-Host "  ✓ Loaded: $($file.Path) ($($content.Length) chars)" -ForegroundColor Green
        }
    } else {
        Write-Host "  - Skipped: $($file.Path) (not found)" -ForegroundColor Gray
    }
}

Write-Host ""
Write-Host "  Loaded $loaded / $($contextFiles.Count) files" -ForegroundColor White

# Send to Ollama as a context-seeding message
$combinedContext = $contextDoc -join "`n"

Write-Host "  → Sending context to Ollama ($($combinedContext.Length) chars)..." -ForegroundColor Yellow
Write-Host "    This may take 30-60 seconds on first load..." -ForegroundColor Gray

$body = @{
    model = $Model
    messages = @(
        @{
            role = "user"
            content = @"
I'm loading you with the full KnighTrader project context. Study this carefully — you'll be asked questions about this codebase in future conversations.

$combinedContext

Confirm you've received and understood:
1. The project structure (monorepo layout)
2. The non-negotiable rules from AGENTS.md
3. The service boundaries and architecture
4. The database schema
5. The rate limiting strategy
"@
        }
    )
    stream = $false
} | ConvertTo-Json -Depth 10

try {
    $response = Invoke-RestMethod -Uri "$OllamaUrl/api/chat" -Method POST -Body $body -ContentType "application/json" -TimeoutSec 120
    Write-Host ""
    Write-Host "  ✓ Context loaded successfully!" -ForegroundColor Green
    Write-Host ""
    Write-Host "  Model response:" -ForegroundColor Cyan
    Write-Host "  $($response.message.content.Substring(0, [Math]::Min(500, $response.message.content.Length)))..." -ForegroundColor White
} catch {
    Write-Host "  ⚠ Context send failed: $($_.Exception.Message)" -ForegroundColor Yellow
    Write-Host "  The model may still be downloading. Try again later." -ForegroundColor Gray
}

Write-Host ""
Write-Host "  To query the model with project context:" -ForegroundColor Yellow
Write-Host "    ollama run knightrader" -ForegroundColor Cyan
Write-Host "    curl http://${OllamaUrl}/api/chat -d '{`"model`":`"knightrader`",`"messages`":[...]}'" -ForegroundColor Cyan
Write-Host ""
