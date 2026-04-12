'use client';

import { findToken, shortMint } from '@/lib/tokens';

export interface Position {
  id: string;
  token_mint: string;
  symbol: string;
  side: 'long' | 'short';
  entry_price: number;
  current_price: number | null;
  amount: number;
  amount_usd: number | null;
  status: 'open' | 'closed';
  opened_at: string;
  pnl_usd: number | null;
  pnl_pct: number | null;
}

interface Props {
  positions: Position[];
  prices: Record<string, { price: number }>;
}

export default function PositionsPanel({ positions, prices }: Props) {
  const openPositions = positions.filter((p) => p.status === 'open');
  const closedPositions = positions.filter((p) => p.status === 'closed').slice(-10);

  const calcPnl = (pos: Position) => {
    const current = prices[pos.token_mint]?.price ?? pos.current_price;
    if (!current || pos.entry_price <= 0) return { pnl: 0, pct: 0 };
    const diff = pos.side === 'long' ? current - pos.entry_price : pos.entry_price - current;
    const pnl = diff * pos.amount;
    const pct = (diff / pos.entry_price) * 100;
    return { pnl, pct };
  };

  const totalPnl = openPositions.reduce((sum, p) => sum + calcPnl(p).pnl, 0);

  return (
    <div className="positions-panel">
      <div className="positions-header">
        <span className="positions-title">Open Positions ({openPositions.length})</span>
        <span className={`positions-total-pnl ${totalPnl >= 0 ? 'positive' : 'negative'}`}>
          P/L: {totalPnl >= 0 ? '+' : ''}{totalPnl.toFixed(4)} USD
        </span>
      </div>

      {openPositions.length > 0 ? (
        <div className="positions-table">
          <div className="positions-row positions-row-header">
            <span>Token</span>
            <span>Side</span>
            <span>Entry</span>
            <span>Current</span>
            <span>Amount</span>
            <span>P/L</span>
          </div>
          {openPositions.map((pos) => {
            const tokenInfo = findToken(pos.token_mint);
            const symbol = tokenInfo?.symbol ?? pos.symbol ?? shortMint(pos.token_mint);
            const currentPrice = prices[pos.token_mint]?.price ?? pos.current_price ?? 0;
            const { pnl, pct } = calcPnl(pos);

            return (
              <div className="positions-row" key={pos.id}>
                <span className="positions-token">{symbol}</span>
                <span className={`positions-side ${pos.side}`}>{pos.side.toUpperCase()}</span>
                <span>${pos.entry_price.toFixed(4)}</span>
                <span>${currentPrice.toFixed(4)}</span>
                <span>{pos.amount.toFixed(4)}</span>
                <span className={`positions-pnl ${pnl >= 0 ? 'positive' : 'negative'}`}>
                  {pnl >= 0 ? '+' : ''}{pnl.toFixed(4)} ({pct >= 0 ? '+' : ''}{pct.toFixed(2)}%)
                </span>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="empty-state">No open positions</div>
      )}

      {closedPositions.length > 0 && (
        <>
          <div className="positions-header" style={{ marginTop: 12 }}>
            <span className="positions-title">Recent Closed</span>
          </div>
          <div className="positions-table">
            {closedPositions.map((pos) => {
              const symbol = findToken(pos.token_mint)?.symbol ?? pos.symbol;
              return (
                <div className="positions-row closed" key={pos.id}>
                  <span className="positions-token">{symbol}</span>
                  <span className={`positions-side ${pos.side}`}>{pos.side.toUpperCase()}</span>
                  <span>${pos.entry_price.toFixed(4)}</span>
                  <span>{pos.current_price?.toFixed(4) ?? '—'}</span>
                  <span>{pos.amount.toFixed(4)}</span>
                  <span className={`positions-pnl ${(pos.pnl_usd ?? 0) >= 0 ? 'positive' : 'negative'}`}>
                    {(pos.pnl_usd ?? 0) >= 0 ? '+' : ''}{(pos.pnl_usd ?? 0).toFixed(4)}
                  </span>
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
