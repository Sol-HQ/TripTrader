# Solid, persistent HTTPS to this PC (Windows) — ops-console :3100

Use this on the **headless / Optimus** machine. Goal: a **stable** `https://…` that:

- **Survives reboots** (Windows service)
- Is what you put in Vercel as `TRADING_HOST_API_BASE` / `TEO_OPS_CONSOLE_URL`
- Serves the **Next.js ops-console** on **port 3100** (the UI, Knight / trading flows, signing proxy)

> **Reality check:** A “permanent, pretty” URL for **free** almost always needs **a domain you control** in Cloudflare (or Tailscale with Funnel). The quick `trycloudflare.com` test tunnel is **not** long-lived across reboots with the same name unless you move to a **named** tunnel (below).

---

## Path 1 — Named Cloudflare Tunnel + your own domain (recommended “solid”)

**You need:** a domain (e.g. `example.com`) whose **nameservers** are on **Cloudflare** (add site in [dash.cloudflare.com](https://dash.cloudflare.com) and point NS at Cloudflare, or buy there).

### 1) Install `cloudflared` on this Windows machine

PowerShell (Admin not required, but you can use it):

```powershell
winget install --id Cloudflare.cloudflared
```

Or download: [cloudflared Windows builds](https://github.com/cloudflare/cloudflared/releases) → put `cloudflared.exe` somewhere in `PATH` (e.g. `C:\cloudflared\`).

### 2) Log in to Cloudflare (once)

```powershell
cloudflared tunnel login
```

A browser window opens. Pick your **account** and the **zone** = your domain (e.g. `example.com`). This saves a **cert** under `%USERPROFILE%\.cloudflared\`.

### 3) Create a named tunnel

```powershell
cloudflared tunnel create ktrader-ops-console
```

Note the **Tunnel ID (UUID)** printed in the terminal. It also creates a `credentials` JSON file in `%USERPROFILE%\.cloudflared\`.

### 4) Route a hostname to the tunnel (pick a **sub**domain)

Use a name you will remember, e.g. `ops` → full host `ops.example.com` (replace with your real domain).

```powershell
cloudflared tunnel route dns ktrader-ops-console ops.example.com
```

(If the command name differs on your `cloudflared` version, use the [official DNS route](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/routing-to-tunnel/dns/) steps — same idea: **A/CNAME** for `ops` → this tunnel.)

### 5) Create the config file

Path: **`%USERPROFILE%\.cloudflared\config.yml`**

**Replace** `TUNNEL_UUID-HERE` with the UUID from step 3.  
**Replace** the `credentials-file` path with the **actual** `.json` name under `.cloudflared\`.  
**Replace** `ops.example.com` with your real hostname.

```yaml
tunnel: TUNNEL_UUID-HERE
credentials-file: C:\Users\YOUR_WINDOWS_USER\.cloudflared\TUNNEL_UUID-HERE.json

ingress:
  - hostname: ops.example.com
    service: http://127.0.0.1:3100
  - service: http_status:404
```

**If** you also need the **agent gateway** (port **4400**) for `HEADLESS_URL` from a browser outside the LAN, add a **second** hostname in Cloudflare and a second `ingress` block, e.g. `agent.example.com` → `http://127.0.0.1:4400`.

### 6) **Start** the ops-console on 3100 on this machine

(Your normal command: e.g. `pnpm dev` in `apps/ops-console`, or a production `node`/`pm2` start — whatever you already use.)  
The tunnel only forwards; it does not start Node.

### 7) Test the tunnel in the **foreground** (one quick check)

```powershell
cloudflared tunnel run ktrader-ops-console
```

On **another** device (phone on LTE, or laptop), open: **`https://ops.example.com`**  
You should see the ops-console. PIN as usual. **Ctrl+C** to stop the foreground test when happy.

### 8) Install as a **Windows service** (stays on after reboot)

```powershell
cloudflared service install
```

(Uses `config.yml` in `%USERPROFILE%\.cloudflared\` — the same user you installed with. For a true **system** service you may use `C:\Windows\System32\config\systemprofile\.cloudflared\` — for most single-user boxes, the user profile path is enough.)

**Start the service:**

```powershell
sc start cloudflared
```

Or **Services** (`services.msc`) → find **Cloudflared** → **Start** / **Automatic** startup.

### 9) Vercel env (what you “paste”)

- **`TRADING_HOST_API_BASE`** = `https://ops.example.com` (your real host, **no** trailing slash)  
- **`TEO_OPS_CONSOLE_URL`** = same if you use both  
- **`SITE_PIN`** = same as on this box  

Redeploy Vercel.

**That `https://ops.example.com` is the “solid, real” address** — not a phantom; you chose it in DNS + tunnel.

---

## Path 2 — You already use **Tailscale** on this box

If every device uses Tailscale, you can use **Funnel** or **serve** to expose 3100 with a stable `https` name. Exact flags change; follow: [Tailscale Funnel / Serve](https://tailscale.com/kb/1242/tailscale-serve).

High level:

1. `tailscale up` (logged in)  
2. Turn on Funnel in the **admin console** if your plan allows.  
3. `tailscale serve` (or Funnel) pointing at `http://127.0.0.1:3100`  
4. The dashboard shows the **https URL** to use; paste **that** origin into Vercel.

---

## If you have **no domain** yet and need something **today**

1. Use the **quick** tunnel to verify wiring (5 minutes):  
   `cloudflared tunnel --url http://127.0.0.1:3100`  
2. In parallel, **buy a cheap domain** and add it to Cloudflare, then do **Path 1** so the URL does not change when you restart.

---

## Checklist: “this machine + UI + Vercel + signing”

| Step | What |
|------|------|
| 1 | Ops-console **always** **listening** on 3100 (or your chosen port; match the YAML). |
| 2 | `cloudflared` **service** **running** (Path 1). |
| 3 | Browser test: `https://ops.yourdomain.com` from **cellular** = works. |
| 4 | Vercel: `TRADING_HOST_API_BASE` = that same **origin**. |
| 5 | Same `SITE_PIN` on Vercel and this box. |
| 6 | Redeploy Vercel. |

Knight1 / Knight2 in your stack are **API keys in env**; they are **not** this tunnel. The tunnel is only “how the **web UI** and **proxied** `/api/...` reach this PC from the public internet.”
