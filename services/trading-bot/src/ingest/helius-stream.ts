import WebSocket from 'ws';
import type { StreamHealth, NormalizedTradeEvent, BotConfig } from '../types.js';

const RECONNECT_BASE_MS = 1_000;
const RECONNECT_MAX_MS = 30_000;
const HEARTBEAT_TIMEOUT_MS = 45_000;

type TradeHandler = (event: NormalizedTradeEvent) => void;
type HealthHandler = (health: StreamHealth) => void;

export class HeliusStream {
  private ws: WebSocket | null = null;
  private health: StreamHealth = 'starting';
  private reconnectAttempt = 0;
  private heartbeatTimer: ReturnType<typeof setTimeout> | null = null;
  private shouldRun = true;
  private onTrade: TradeHandler;
  private onHealth: HealthHandler;
  private url: string;
  private apiKey: string;
  private tokenMints: string[];

  constructor(
    config: BotConfig,
    tokenMints: string[],
    onTrade: TradeHandler,
    onHealth: HealthHandler,
  ) {
    this.url = config.heliusWsUrl;
    this.apiKey = config.heliusApiKey;
    this.tokenMints = tokenMints;
    this.onTrade = onTrade;
    this.onHealth = onHealth;
  }

  start(): void {
    this.shouldRun = true;
    this.connect();
  }

  stop(): void {
    this.shouldRun = false;
    this.clearHeartbeat();
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
    this.setHealth('down');
  }

  getHealth(): StreamHealth {
    return this.health;
  }

  private connect(): void {
    if (!this.shouldRun) return;

    const wsUrl = `${this.url}?api-key=${this.apiKey}`;
    this.setHealth('starting');
    console.log(`[helius] Connecting to ${this.url.replace(/\/\?.*/, '')}...`);

    this.ws = new WebSocket(wsUrl);

    this.ws.on('open', () => {
      console.log('[helius] WebSocket connected');
      this.reconnectAttempt = 0;
      this.setHealth('healthy');
      this.resetHeartbeat();
      this.subscribe();
    });

    this.ws.on('message', (data: WebSocket.RawData) => {
      this.resetHeartbeat();
      try {
        const msg = JSON.parse(data.toString());
        const normalized = this.normalize(msg);
        if (normalized) {
          this.onTrade(normalized);
        }
      } catch {
        // Drop unparseable messages silently — per skill 02 rules
      }
    });

    this.ws.on('close', (code: number) => {
      console.log(`[helius] WebSocket closed (code: ${code})`);
      this.setHealth('down');
      this.scheduleReconnect();
    });

    this.ws.on('error', (err: Error) => {
      console.error('[helius] WebSocket error:', err.message);
      this.setHealth('degraded');
    });
  }

  /**
   * Subscribe to Enhanced WSS transactionSubscribe for watched mints.
   * Helius Developer plan supports this method.
   */
  private subscribe(): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;

    // Enhanced WebSocket transactionSubscribe — filters for token transfers
    // involving our watched mints
    const subscribeMsg = {
      jsonrpc: '2.0',
      id: 1,
      method: 'transactionSubscribe',
      params: [
        {
          accountInclude: this.tokenMints,
        },
        {
          commitment: 'processed',
          encoding: 'jsonParsed',
          transactionDetails: 'full',
          maxSupportedTransactionVersion: 0,
        },
      ],
    };

    this.ws.send(JSON.stringify(subscribeMsg));
    console.log(`[helius] Subscribed to ${this.tokenMints.length} mint(s)`);
  }

  /**
   * Normalize raw Helius Enhanced WSS message into NormalizedTradeEvent.
   * Returns null for non-trade messages or messages we can't parse.
   * Per skill 02: never invent fields, drop ambiguous events.
   */
  private normalize(msg: Record<string, unknown>): NormalizedTradeEvent | null {
    // Helius Enhanced WSS sends notifications with params.result
    const params = msg['params'] as Record<string, unknown> | undefined;
    if (!params) return null;

    const result = params['result'] as Record<string, unknown> | undefined;
    if (!result) return null;

    const signature = result['signature'] as string | undefined;
    const slot = result['slot'] as number | undefined;

    if (!signature || slot === undefined) return null;

    // Extract token transfer info from the transaction
    // This is a simplified parser — will be expanded as we understand
    // the exact Helius Enhanced WSS response shape for swap transactions
    const transaction = result['transaction'] as Record<string, unknown> | undefined;
    if (!transaction) return null;

    const meta = transaction['meta'] as Record<string, unknown> | undefined;
    if (!meta) return null;

    // Look for token balance changes to detect swaps
    const postTokenBalances = meta['postTokenBalances'] as Array<Record<string, unknown>> | undefined;
    const preTokenBalances = meta['preTokenBalances'] as Array<Record<string, unknown>> | undefined;

    if (!postTokenBalances || !preTokenBalances) return null;

    // Find the first watched mint in the balance changes
    for (const postBal of postTokenBalances) {
      const mint = postBal['mint'] as string;
      if (!this.tokenMints.includes(mint)) continue;

      const postAmount = Number((postBal['uiTokenAmount'] as Record<string, unknown>)?.['uiAmount'] ?? 0);
      const preBal = preTokenBalances.find(
        (b) => b['mint'] === mint && b['accountIndex'] === postBal['accountIndex'],
      );
      const preAmount = preBal
        ? Number((preBal['uiTokenAmount'] as Record<string, unknown>)?.['uiAmount'] ?? 0)
        : 0;

      const delta = postAmount - preAmount;
      if (delta === 0) continue;

      return {
        source: 'helius-enhanced-wss',
        tokenMint: mint,
        quoteMint: 'So11111111111111111111111111111111', // SOL — will refine
        price: 0, // Requires DEX price extraction — Phase 1 will use Jupiter price API fallback
        baseSize: Math.abs(delta),
        quoteSize: 0,
        slot,
        signature,
        receivedAtMs: Date.now(),
      };
    }

    return null;
  }

  private setHealth(health: StreamHealth): void {
    if (this.health !== health) {
      this.health = health;
      this.onHealth(health);
    }
  }

  private resetHeartbeat(): void {
    this.clearHeartbeat();
    this.heartbeatTimer = setTimeout(() => {
      console.warn('[helius] No data for 45s — marking degraded');
      this.setHealth('degraded');
    }, HEARTBEAT_TIMEOUT_MS);
  }

  private clearHeartbeat(): void {
    if (this.heartbeatTimer) {
      clearTimeout(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  private scheduleReconnect(): void {
    if (!this.shouldRun) return;

    const delay = Math.min(
      RECONNECT_BASE_MS * Math.pow(2, this.reconnectAttempt),
      RECONNECT_MAX_MS,
    );
    this.reconnectAttempt++;
    console.log(`[helius] Reconnecting in ${delay}ms (attempt ${this.reconnectAttempt})`);

    setTimeout(() => this.connect(), delay);
  }
}
