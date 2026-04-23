# Extensions — Cursor (Optimus) vs VS Code (main IDE) parity

**Purpose:** The team uses **Visual Studio Code** on the main workstation and **Cursor** on **Optimus** (headless). Extension **identifiers** are the same in almost every case: `publisher.name` (one dot between publisher and extension name, e.g. `dbaeumer.vscode-eslint`). This doc tells you **where to get each one** and how to **match** installs across machines.

**Repo wiring:** The canonical ID list is [`.vscode/extensions.json`](../.vscode/extensions.json) (workspace recommendations) and `docs/PASTE-TEO-EXTENSIONS-INSTALL.ps1` (batch install). **Those IDs are not “VS Code only”** — they are the **public extension IDs** used by the Visual Studio Marketplace and (usually) by Open VSX, which **Cursor** uses to resolve installs.

---

## 1. How Cursor relates to the VS Code marketplace (read once)

| Topic | What to know |
|--------|----------------|
| **Same IDs** | In Cursor *Extensions* search, you can paste an ID (e.g. `dbaeumer.vscode-eslint`) or search by name. The **ID is identical** to VS Code’s, unless the publisher ships a different build under another ID. |
| **Marketplace source** | **Visual Studio Marketplace:** https://marketplace.visualstudio.com/ — the **authoritative** catalog (same as VS Code). **Open VSX** https://open-vsx.org/ is often what **Cursor** pulls from; many IDs match, but some Microsoft/GitHub extensions are **not** on Open VSX — use Marketplace or **VSIX** (§4). |
| **If install fails in Cursor** | Use **Install from VSIX** (`Ctrl+Shift+P` → *Extensions: Install from VSIX…*). Download the **.vsix** from the [Visual Studio Marketplace](https://marketplace.visualstudio.com/) (extension page → **Download Extension** or use the *Version History* / gear flow per browser), then install the file in Cursor. |
| **Import from VS Code** | If **both** VS Code and Cursor are on the same PC: in Cursor, **Extensions** → *…* menu → **Import from VS Code** (wording can vary by version) to copy installed extensions. On **Optimus** there is often **no** VS Code — use this doc + `extensions.json` + script instead. |
| **GitHub Copilot** | The IDs below are **Microsoft/GitHub Copilot** extensions. Cursor has its **own** chat/completion; Copilot is **optional** on Cursor (reduces overlap). You can still install the same IDs if you use Copilot. |
| **Anysphere (Cursor) forks** | Cursor sometimes lists extensions under publisher **Anysphere** (e.g. Python / Remote) as **alternatives** to Microsoft’s. For **parity with your main VS Code list**, prefer the **Microsoft / same IDs** in the table. If a Microsoft extension fails to install, see §4 (VSIX) or the Cursor forum; do not mix two Python language servers without knowing it. |

---

## 2. One-line install (CLI)

After [Cursor is on PATH](https://cursor.com) (*Shell Command: Install 'cursor' command in PATH*):

```powershell
cursor --install-extension <publisher.name>
```

Same pattern works in VS Code: `code --install-extension <publisher.name>`.

---

## 3. Full list — Extension ID, Visual Studio Marketplace, notes

**How to use this on Optimus (Cursor):** Use the **Extension ID** in the *Extensions* search box (paste the full id). The **authoritative** download and **.vsix** source is always the **Visual Studio Marketplace** link — that is the same catalog VS Code uses.

**Open VSX (optional check):** Cursor’s registry is often based on [Open VSX](https://open-vsx.org/). Try `https://open-vsx.org/extension/{publisher}/{name}` (split the ID on the **first** dot: `a.b` → `a` / `b`, `ms-vscode-remote.remote-ssh` → `ms-vscode-remote` / `remote-ssh`). **Not every** extension (especially **GitHub Copilot**) is published there — if Open VSX 404s, that is normal; use the Marketplace / VSIX.

| # | Extension ID | Visual Studio Marketplace (official `itemName`) | Notes |
|---|----------------|---------------------------------------------------|--------|
| 1 | `github.copilot-chat` | [marketplace](https://marketplace.visualstudio.com/items?itemName=github.copilot-chat) | Optional on Cursor (built-in AI). May need VSIX or Microsoft flow if not in Cursor search. |
| 2 | `github.vscode-pull-request-github` | [marketplace](https://marketplace.visualstudio.com/items?itemName=github.vscode-pull-request-github) | Parity with VS Code. |
| 3 | `github.vscode-github-actions` | [marketplace](https://marketplace.visualstudio.com/items?itemName=github.vscode-github-actions) | Parity with VS Code. |
| 4 | `ms-vscode.vscode-typescript-next` | [marketplace](https://marketplace.visualstudio.com/items?itemName=ms-vscode.vscode-typescript-next) | Nightly TS. Stable alternative: `vscode.typescript-language-features` (built into VS Code/Cursor). |
| 5 | `dbaeumer.vscode-eslint` | [marketplace](https://marketplace.visualstudio.com/items?itemName=dbaeumer.vscode-eslint) | Same ID in Cursor and VS Code. |
| 6 | `esbenp.prettier-vscode` | [marketplace](https://marketplace.visualstudio.com/items?itemName=esbenp.prettier-vscode) | Same ID. |
| 7 | `rust-lang.rust-analyzer` | [marketplace](https://marketplace.visualstudio.com/items?itemName=rust-lang.rust-analyzer) | Same ID. |
| 8 | `ms-python.python` | [marketplace](https://marketplace.visualstudio.com/items?itemName=ms-python.python) | **Use this ID** for parity with main VS Code. (Cursor may also show Anysphere’s Python; pick **one** stack.) |
| 9 | `ms-vscode.powershell` | [marketplace](https://marketplace.visualstudio.com/items?itemName=ms-vscode.powershell) | Same ID. |
| 10 | `tamasfe.even-better-toml` | [marketplace](https://marketplace.visualstudio.com/items?itemName=tamasfe.even-better-toml) | Same ID. |
| 11 | `redhat.vscode-yaml` | [marketplace](https://marketplace.visualstudio.com/items?itemName=redhat.vscode-yaml) | Same ID. |
| 12 | `ackeeblockchain.solana` | [marketplace](https://marketplace.visualstudio.com/items?itemName=ackeeblockchain.solana) | Solana. |
| 13 | `solana-developers.solana-vs-code-extension-pack` | [marketplace](https://marketplace.visualstudio.com/items?itemName=solana-developers.solana-vs-code-extension-pack) | Pack. |
| 14 | `ayushh.vscode-anchor` | [marketplace](https://marketplace.visualstudio.com/items?itemName=ayushh.vscode-anchor) | Anchor. |
| 15 | `supabase.vscode-supabase-extension` | [marketplace](https://marketplace.visualstudio.com/items?itemName=supabase.vscode-supabase-extension) | Same ID. |
| 16 | `supabase.postgrestools` | [marketplace](https://marketplace.visualstudio.com/items?itemName=supabase.postgrestools) | PostgRESTools. |
| 17 | `ms-vscode-remote.remote-ssh` | [marketplace](https://marketplace.visualstudio.com/items?itemName=ms-vscode-remote.remote-ssh) | If install fails, **VSIX** from Marketplace. |
| 18 | `ms-vscode-remote.remote-ssh-edit` | [marketplace](https://marketplace.visualstudio.com/items?itemName=ms-vscode-remote.remote-ssh-edit) | Companion. |
| 19 | `ms-vscode.remote-explorer` | [marketplace](https://marketplace.visualstudio.com/items?itemName=ms-vscode.remote-explorer) | Same ID. |
| 20 | `ms-vscode.remote-server` | [marketplace](https://marketplace.visualstudio.com/items?itemName=ms-vscode.remote-server) | Same ID. |
| 21 | `ms-azuretools.vscode-docker` | [marketplace](https://marketplace.visualstudio.com/items?itemName=ms-azuretools.vscode-docker) | Same ID. |
| 22 | `eamodio.gitlens` | [marketplace](https://marketplace.visualstudio.com/items?itemName=eamodio.gitlens) | Same ID. |
| 23 | `aaron-bond.better-comments` | [marketplace](https://marketplace.visualstudio.com/items?itemName=aaron-bond.better-comments) | Same ID. |
| 24 | `usernamehw.errorlens` | [marketplace](https://marketplace.visualstudio.com/items?itemName=usernamehw.errorlens) | Same ID. |
| 25 | `mikestead.dotenv` | [marketplace](https://marketplace.visualstudio.com/items?itemName=mikestead.dotenv) | Same ID. |
| 26 | `christian-kohler.path-intellisense` | [marketplace](https://marketplace.visualstudio.com/items?itemName=christian-kohler.path-intellisense) | Same ID. |
| 27 | `christian-kohler.npm-intellisense` | [marketplace](https://marketplace.visualstudio.com/items?itemName=christian-kohler.npm-intellisense) | Same ID. |
| 28 | `fill-labs.dependi` | [marketplace](https://marketplace.visualstudio.com/items?itemName=fill-labs.dependi) | Same ID. |
| 29 | `yzhang.markdown-all-in-one` | [marketplace](https://marketplace.visualstudio.com/items?itemName=yzhang.markdown-all-in-one) | Same ID. |
| 30 | `streetsidesoftware.code-spell-checker` | [marketplace](https://marketplace.visualstudio.com/items?itemName=streetsidesoftware.code-spell-checker) | Same ID. |
| 31 | `wallabyjs.console-ninja` | [marketplace](https://marketplace.visualstudio.com/items?itemName=wallabyjs.console-ninja) | License may be commercial. |
| 32 | `snyk-security.snyk-vulnerability-scanner` | [marketplace](https://marketplace.visualstudio.com/items?itemName=snyk-security.snyk-vulnerability-scanner) | Snyk account for full use. |
| 33 | `ms-windows-ai-studio.windows-ai-studio` | [marketplace](https://marketplace.visualstudio.com/items?itemName=ms-windows-ai-studio.windows-ai-studio) | Windows-specific; install only if you use that stack. |
| 34 | `ms-vscode.vscode-speech` | [marketplace](https://marketplace.visualstudio.com/items?itemName=ms-vscode.vscode-speech) | Copilot voice; optional. |
| 35 | `ms-vscode.vscode-websearchforcopilot` | [marketplace](https://marketplace.visualstudio.com/items?itemName=ms-vscode.vscode-websearchforcopilot) | Copilot; optional on Cursor. |

**Marketplace link pattern:** `https://marketplace.visualstudio.com/items?itemName=<Extension ID>`

---

## 4. When Cursor will not install an extension (VSIX)

1. Open the [Visual Studio Marketplace](https://marketplace.visualstudio.com/vscode) in the browser.  
2. Search by **name** or paste **`itemName`** (same as Extension ID) into:  
   `https://marketplace.visualstudio.com/items?itemName=YOUR.PUBLISHER-HERE`  
3. On the extension page, use **Download Extension** (or the gear / version list — UI varies) to get a **.vsix** file.  
4. Cursor: `Ctrl+Shift+P` → **Extensions: Install from VSIX…** → select the file.  

Official Cursor guidance also describes dragging a downloaded VSIX into the Extensions view: [How to install any VS Code extension in Cursor](https://www.cursor.com/how-to-install-extension) (if the URL changes, search the Cursor site for *install extension*).

---

## 5. Match your **main** VS Code install to this list

**On the machine that has VS Code and the “gold” set of extensions:**

```powershell
code --list-extensions | Sort-Object | Set-Content -Path .\my-vscode-extensions.txt
```

**Compare** that file to the IDs in [`.vscode/extensions.json`](../.vscode/extensions.json). Anything in `my-vscode-extensions.txt` that is **not** in the repo should be **added to `extensions.json` and this doc** in a follow-up commit so Optimus stays aligned.

**On Optimus (Cursor) after `git pull`:**

```powershell
cursor --list-extensions | Sort-Object | Set-Content -Path .\my-cursor-extensions.txt
```

Then diff `my-cursor-extensions.txt` against the repo list.

---

## 6. There is no separate “Cursor-only” pack required for this repo

Day-to-day work uses **the same** TypeScript, ESLint, Prettier, Solana, Supabase, etc. The **application** (Cursor) supplies AI features; the **extensions** in the table are still standard VS Code–compatible add-ons. Optional Copilot rows exist because the bootstrap and VS Code setup included them, not because Cursor *requires* them.

---

## See also

- [`docs/TEO-CURSOR-HEADLESS-INSTALL.md`](./TEO-CURSOR-HEADLESS-INSTALL.md) — install order and ports on Optimus.  
- [`.vscode/extensions.json`](../.vscode/extensions.json) — machine-readable recommendations.  
- [`docs/PASTE-TEO-EXTENSIONS-INSTALL.ps1`](./PASTE-TEO-EXTENSIONS-INSTALL.ps1) — batch `cursor --install-extension`.
