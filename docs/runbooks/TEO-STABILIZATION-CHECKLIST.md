# TEO stabilization — ordered checklist

Use this document on **HP Pavilion Desktop 590-p0xxx (TEO)** in **exact step order**.  
Times are **realistic estimates**—Windows Update and BIOS flash can overrun.

Your known identifiers from inventory: **serial** `8CG8171RGR`, **BIOS** AMI **F.59** (2023-04-16), **CPU** Ryzen 3 2200G/Vega 8.

---

## Before anything (once, ~10 minutes)

| Step | Action | Detail |
|:---:|---|---|
| 1 | **AC power only** | No battery-only work for BIOS/driver updates or disk scans. Use a UPS if you have one. |
| 2 | **Save all work** | Close Cursor, browsers, wallets, terminals you care about losing. |
| 3 | **Optional backup checkpoint** | Copy anything under `C:\SOLANA2026\` you cannot afford to lose to another disk or repo push (you already use GitHub). |

Do **not** skip order below: **audit → backups → OEM drivers → chipset/audio fixes → AMD GPU optional → BIOS (only if OEM offers newer than F.59 and you understand risk) → Windows Update → repair scans → reboot → verification**.

---

## Phase 0 — Baseline snapshot (~15 minutes)

Run **two** inventories so you know “before vs after.”

| Step | Time | Action |
|:---:|---:|---|
| 0.1 | 5 min | **Right-click** `Start` → **Terminal (Admin)** or **PowerShell (Admin)** → accept UAC. |
| 0.2 | 5 min | `cd C:\SOLANA2026\TRADINGASSIST\solana-trading-agent-stack` then run: `powershell -ExecutionPolicy Bypass -File .\scripts\windows-teo-health-audit.ps1` Capture output or screenshot (**optional**: redirect to file: `...\teo-before.txt`). |
| 0.3 | 5 min | Open **Reliability Monitor**: `Win + R` → `perfmon /rel` → screenshot the last 7–14 days |

---

## Phase 1 — Repo and dev toolchain (already safe to repeat) (~15 minutes)

| Step | Time | Action |
|:---:|---:|---|
| 1.1 | 5 min | In a **normal** (non-admin) terminal: `cd C:\SOLANA2026\TRADINGASSIST\solana-trading-agent-stack` → `git pull origin main` |
| 1.2 | 5 min | `pnpm install` then `pnpm audit --prod` (expect clean or fix what it prints). |
| 1.3 | 5 min | `pnpm --filter ops-console build` (confirms Node + Next builds). |

---

## Phase 2 — `winget` dev tools (**Admin PowerShell only**, sequential) (~30–45 minutes)

**Why Admin:** Many MSIs invoke `msiexec`, which prompts UAC unless the shell is already elevated.  
**Never run two `winget` upgrades at once** — they deadlock on **“Waiting for another install…”**.

| Step | Time | Action |
|:---:|---:|---|
| 2.1 | 2 min | Open **PowerShell as Administrator** (exactly one elevated window). |
| 2.2 | 1 min | Optional: verify store: `winget --version`. |
| 2.3 | ~30 min total | Either run **one-shot script** from repo:**`powershell -ExecutionPolicy Bypass -File C:\SOLANA2026\TRADINGASSIST\solana-trading-agent-stack\scripts\winget-upgrade-teo-tools.ps1`** **or** run commands **below one at a time**, wait for each **`Successfully installed`** / exit **0**: |
| 2.3a | ~5–10 min | `winget upgrade --id OpenJS.NodeJS.LTS -e --silent --accept-package-agreements --accept-source-agreements` |
| 2.3b | ~3–5 min | `winget upgrade --id GitHub.cli -e --silent --accept-package-agreements --accept-source-agreements` |
| 2.3c | ~2 min | `winget upgrade --id junegunn.fzf -e --silent --accept-package-agreements --accept-source-agreements` |
| 2.3d | ~5–15 min | `winget upgrade --id Microsoft.VisualStudioCode -e --silent --accept-package-agreements --accept-source-agreements` |
| 2.3e | Optional / last | Teams can force reboot/sign-in churn: **`winget upgrade --id Microsoft.Teams -e --silent --accept-package-agreements --accept-source-agreements`** only if you actively use Teams on this machine. |
| 2.4 | 5 min | **Close Admin PowerShell**. Open new terminal → `node -v` → `pnpm --filter ops-console build` again. |

---

## Phase 3 — HP OEM drivers / Support Assistant (**before** raw AMD overlays) (~45–90 minutes)

Prefer **HP-provided bundles** *for HP Pavilion Desktop 590* so chipset/audio/firmware coexist.

| Step | Time | Action |
|:---:|---:|---|
| 3.1 | 15 min | Install **HP Support Assistant** from https://support.hp.com if missing. Launch it. |
| 3.2 | 30–60 min | Run **HP updates** listed for your serial (`8CG8171RGR`): apply **recommended** chipset / audio / network / BIOS (if Assistant offers BIOS newer than **F.59**, read Phase 6 first—you may consolidate BIOS there). Restart when Assistant says to. |

---

## Phase 4 — Fix **Device Manager** errors (PnP status not OK) (~20 minutes)

**Order:** chipset-related first, reboot, then confirm.

| Step | Time | Action |
|:---:|---:|---|
| 4.1 | 5 min | `Win + X` → **Device Manager**. |
| 4.2 | 15 min | For **Multimedia Controller** / **ACPI AMD*** errors: Right-click → **Update driver** → **Search automatically** first. If that fails → **Browse my computer** → point to folders from **HP chipset / AMD** packages you installed in Phase 3 (**not** random downloads). |
| 4.3 | 5 min | Reboot → reopen Device Manager → confirm yellow bangs gone. If still failing, snapshot **Hardware Ids** (Properties → Details) and match to HP forum or AMD B450/A320 package for Raven Ridge |

---

## Phase 5 — AMD graphics (only if Phase 4 did not refresh Vega) (~30 minutes)

Only if Vega driver date is still ~2023 or unstable.

| Step | Time | Action |
|:---:|---:|---|
| 5.1 | 10 min | https://www.amd.com/en/support — search for **Ryzen 3 2200G** (Raven Ridge — **Windows 11 — 64‑bit** pack). |
| 5.2 | 15 min | Download **correct Windows 11 64‑bit** full Adrenalin *or* standalone driver **only if** HP has no newer; install **minimal** (+ reboot). |
| 5.3 | 5 min | Device Manager → Display adapters → confirm driver date/version bumped |

---

## Phase 6 — BIOS / firmware (**only after** you read caveats) (~20 minutes + reboot)

**Risks:** Power loss mid-flash can brick the motherboard. Prefer **wired keyboard**, **AC**.

| Step | Time | Action |
|:---:|---:|---|
| 6.1 | 10 min | On https://support.hp.com search **your PC** or serial **8CG8171RGR** → **BIOS**. If **latest > F.59**, download HP’s **EXE** BIOS update (not unofficial). Read HP’s readme. |
| 6.2 | 5 min | Close all apps → run BIOS tool **exactly as HP instructs**, **AC plugged in**. |
| 6.3 | 5 min | Reboot cold once; enter BIOS (**Esc**/`F10` per HP)—confirm version string matches target. |

**If BIOS is already latest (F.59):** Skip flash; note HP may not publish newer for this SKU.

---

## Phase 7 — Windows Update (**full**) (~45–180 minutes unpredictable)

| Step | Time | Action |
|:---:|---:|---|
| 7.1 | 5 min | **Settings → Windows Update → Check for updates** |
| 7.2 | 30–120 min | Install **everything**, including **optional/driver** updates HP did not supersede. Restart when prompted. **Do not force power-off** unless stuck **over 45–60 minutes** after disk activity idle. |
| 7.3 | 15 min | **Settings → Windows Update → Update history** → note any failed codes (Google exact code next). |

---

## Phase 8 — OS repair (**Admin CMD or PowerShell**) (~45–120 minutes)

| Step | Time | Action |
|:---:|---:|---|
| 8.1 | 15–45 min | `DISM /Online /Cleanup-Image /RestoreHealth` |
| 8.2 | 20–45 min | `sfc /scannow` until **Verification 100% complete**. |
| 8.3 | Optional | Schedule `chkdsk C: /F` **only if** Event Viewer logs disk faults (requires reboot to run—it will—plan downtime). |

---

## Phase 9 — Power hygiene (recommended while stabilizing) (~5 minutes)

| Step | Time | Action |
|:---:|---:|---|
| 9.1 | 5 min | **Control Panel → Power Options → Choose what the power buttons do → Change unavailable settings → uncheck Fast startup → Save.** Reboot once. |

---

## Phase 10 — Memory verification (optional, overnight if unstable) (~8 hours offline)

Skip if phases 7–9 clean and Event Viewer shows **no** new Kernel 41/WHEA.

| Step | Time | Action |
|:---:|---:|---|
| 10.1 | 1 night | Boot **MemTest86** USB **or** `mdsched.exe` (Windows Memory Diagnostic)—full pass if you suspect RAM; **only run when machine can be idle** |

---

## Phase 11 — Final verification (~20 minutes)

| Step | Time | Action |
|:---:|---:|---|
| 11.1 | 10 min | Re-run **`windows-teo-health-audit.ps1`** → compare to Phase 0. |
| 11.2 | 5 min | `perfmon /rel` — week should gain **fewer** critical reds. |
| 11.3 | 5 min | Trading repo: `pnpm --filter ops-console build`; run `scripts\uptime-check.ps1` |

---

## If restart hangs again (decision tree)

1. Wait **≥ 45 minutes** with **SSD activity LED** blinking intermittently (= finish updates—**do nothing**).
2. If **no disk activity > 15 min**: note exact screen (“Working on updates”, “Restarting”, spinning dots only).
3. Only then **forced power-cycle** counts as abnormal—after boot, capture **Reliability Monitor** + **System log** Kernel-Power 41/WHEA.

---

## What automation in this repo **cannot** do

- BIOS flash / HP packages (needs **you** clicking trusted installers).
- UAC dialogs for MSI `winget` installers (needs **elevated interactive** session).

---

Last updated: aligns with scripts `windows-teo-health-audit.ps1` and `winget-upgrade-teo-tools.ps1` in-repo.
