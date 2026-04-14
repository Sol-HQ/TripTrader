# Jupiter Plugin (Swap Widget) — Integration Guide

> Source: https://developers.jup.ag/docs/tool-kits/plugin (verified 2026-04-14)
> Script: `https://plugin.jup.ag/plugin-v1.js`
> NPM: `@jup-ag/plugin`
> Playground: https://plugin.jup.ag/
> GitHub: https://github.com/jup-ag/plugin

---

## 1. WHAT IS JUPITER PLUGIN

Jupiter Plugin (formerly "Jupiter Terminal") is an embeddable swap widget that provides the full jup.ag swap experience inside any web app. It uses **Ultra Mode** — all routers compete (Metis, JupiterZ/RFQ, Dflow, OKX), gasless for low-SOL wallets, RTSE slippage, and Jupiter Beam transaction landing.

Key: **RPC-less**. Plugin handles transaction sending, wallet balances, and token info internally. No RPC endpoint needed.

---

## 2. INTEGRATION — NEXT.JS (APP ROUTER)

### Step 1: Load Script

In `app/layout.tsx`:
```tsx
import Script from "next/script";

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head>
        <Script
          src="https://plugin.jup.ag/plugin-v1.js"
          strategy="beforeInteractive"
          data-preload
          defer
        />
      </head>
      <body>{children}</body>
    </html>
  );
}
```

### Step 2: TypeScript Declaration

Create `src/types/plugin.d.ts`:
```typescript
declare global {
  interface Window {
    Jupiter: JupiterPlugin;
  }
}
export {};
```

### Step 3: Initialize Widget

```tsx
"use client";
import { useEffect } from "react";

export default function JupiterWidget() {
  useEffect(() => {
    if (typeof window !== "undefined") {
      window.Jupiter.init({
        displayMode: "integrated",
        integratedTargetId: "jupiter-plugin",
      });
    }
  }, []);

  return <div id="jupiter-plugin" />;
}
```

### Alternative: NPM Package

```bash
npm install @jup-ag/plugin
```

```tsx
"use client";
import { useEffect } from "react";
import "@jup-ag/plugin/css";

export default function JupiterWidget() {
  useEffect(() => {
    import("@jup-ag/plugin").then(({ init }) => {
      init({
        displayMode: "integrated",
        integratedTargetId: "jupiter-plugin",
      });
    });
  }, []);

  return <div id="jupiter-plugin" />;
}
```

**Warning**: NPM package requires you to maintain its dependencies.

---

## 3. DISPLAY MODES

### Integrated Mode
Embeds directly into your layout. Best for dedicated swap panels.
```typescript
{
  displayMode: "integrated",
  integratedTargetId: "jupiter-plugin",  // required: container element ID
  containerStyles: {
    width: "400px",
    height: "600px",
    borderRadius: "12px",
    overflow: "hidden",
  },
  containerClassName: "my-swap-panel",
}
```

### Widget Mode
Floating button in a screen corner. Click to expand swap form.
```typescript
{
  displayMode: "widget",
  widgetStyle: {
    position: "bottom-right",  // top-left | top-right | bottom-left | bottom-right
    size: "sm",                // "sm" | "default"
  },
}
```

### Modal Mode
Popup overlay. Show/hide programmatically.
```typescript
{
  displayMode: "modal",
}
```

---

## 4. FORM PROPS — PRE-CONFIGURE THE SWAP

```typescript
{
  formProps: {
    swapMode: "ExactIn",              // "ExactIn" | "ExactOut" | "ExactInOrOut"
    initialAmount: "100",             // Pre-fill amount
    initialInputMint: "So111...",     // Pre-select input token (mint address)
    initialOutputMint: "EPjFW...",    // Pre-select output token (mint address)
    fixedAmount: false,               // true = user cannot change amount
    fixedMint: "So111...",            // Lock one side to this mint
    referralAccount: "YOUR_ACCT",     // Referral account for fee collection
    referralFee: 50,                  // Fee in bps (50–255)
  },
}
```

### Examples

**Fixed SOL swap** (locked input):
```typescript
window.Jupiter.init({
  displayMode: "integrated",
  integratedTargetId: "jupiter-plugin",
  formProps: {
    initialInputMint: "So11111111111111111111111111111111111111112",
    initialOutputMint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
    fixedMint: "So11111111111111111111111111111111111111112",
  },
});
```

**Payment** (exact output = 10 tokens of your mint):
```typescript
window.Jupiter.init({
  displayMode: "modal",
  formProps: {
    swapMode: "ExactOut",
    initialAmount: "10",
    fixedAmount: true,
    initialOutputMint: "YOUR_TOKEN_MINT",
    fixedMint: "YOUR_TOKEN_MINT",
  },
});
```

---

## 5. WALLET INTEGRATION

### Built-in Wallet (default)

Plugin includes Unified Wallet Kit. Users connect via Plugin's own wallet selector.

```typescript
{
  enableWalletPassthrough: false,  // default — Plugin handles wallet
}
```

### Passthrough Wallet

If your app already has a wallet provider, pass it through:

```typescript
{
  enableWalletPassthrough: true,
  passthroughWalletContextState: walletContextState,  // optional initial state
  onRequestConnectWallet: () => {
    // Called when Plugin needs user to connect wallet
    openYourWalletDialog();
  },
}
```

**Sync wallet state**: Call `window.Jupiter.syncProps({ passthroughWalletContextState })` whenever wallet state changes (connect/disconnect/switch).

---

## 6. EVENT HANDLING

```typescript
{
  onSuccess: ({ txid, swapResult, quoteResponseMeta }) => {
    console.log("Swap successful:", txid);
    // Refresh balances, update positions, etc.
  },
  onSwapError: ({ error, quoteResponseMeta }) => {
    console.error("Swap failed:", error);
  },
}
```

---

## 7. BRANDING

```typescript
{
  branding: {
    logoUri: "https://your-app.com/logo.png",
    name: "KnighTrader",
  },
}
```

---

## 8. COLOR THEME

Override CSS variables in your global stylesheet:
```css
:root {
  --jupiter-plugin-primary: 199, 242, 132;
  --jupiter-plugin-background: 0, 0, 0;
  --jupiter-plugin-primaryText: 232, 249, 255;
  --jupiter-plugin-warning: 251, 191, 36;
  --jupiter-plugin-interactive: 33, 42, 54;
  --jupiter-plugin-module: 16, 23, 31;
}
```

---

## 9. OUR INTEGRATION IN KNIGHTRADER

### Current Setup (in `JupiterTerminal.tsx`)

```typescript
window.Jupiter.init({
  displayMode: "integrated",
  integratedTargetId: "jupiter-terminal",
  enableWalletPassthrough: false,  // Plugin handles browser wallet connect
  formProps: {
    initialInputMint: "So11111111111111111111111111111111111111112",
    initialOutputMint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  },
  onSuccess: ({ txid }) => console.log("[Jupiter] Swap OK:", txid),
  onSwapError: ({ error }) => console.error("[Jupiter] Swap error:", error),
});
```

### Rules for Our Codebase
1. **Plugin is for BROWSER WALLET ONLY** — manual swaps where user signs in their browser extension
2. **Server-signed swaps use `/order` + `/execute` API** — NOT the Plugin widget
3. **No RPC needed for Plugin** — it handles everything internally via Ultra Mode
4. **`enableWalletPassthrough: false`** — we don't use `@solana/wallet-adapter`, so Plugin manages its own wallet
5. **Do NOT set `endpoint`** — Plugin is RPC-less in Ultra Mode
6. **Branding**: set name to "KnighTrader" and logoUri to our brand assets

---

## 10. MIGRATION NOTE

Jupiter Plugin v1 (`plugin-v1.js`) replaced the old `@jup-ag/terminal` package. Key changes:
- Ultra Mode replaces old Metis-only routing
- RPC-less — no endpoint needed
- `window.Jupiter.init()` API is the same
- Script URL changed to `https://plugin.jup.ag/plugin-v1.js`
- NPM package changed to `@jup-ag/plugin`
