'use client';

import { useMemo } from 'react';

export type ChartProvider = 'geckoterminal' | 'dexscreener';

interface Props {
  mint: string;
  timeframe: string;
  provider: ChartProvider;
}

/**
 * Timeframe mapping per provider.
 * DexScreener: interval param in minutes
 */

const DEXSCREENER_TF: Record<string, string> = {
  '1m': '1', '5m': '5', '15m': '15', '1H': '60', '4H': '240', '1D': '1440',
};

function buildEmbedUrl(provider: ChartProvider, mint: string, timeframe: string): string {
  switch (provider) {
    case 'geckoterminal':
      return `https://www.geckoterminal.com/solana/tokens/${encodeURIComponent(mint)}?embed=1&info=0&swaps=0&grayscale=0&light_chart=0`;

    case 'dexscreener':
      return `https://dexscreener.com/solana/${encodeURIComponent(mint)}?embed=1&theme=dark&trades=0&info=0&interval=${DEXSCREENER_TF[timeframe] ?? '15'}`;

    default:
      return '';
  }
}

export default function EmbedChart({ mint, timeframe, provider }: Props) {
  const src = useMemo(
    () => buildEmbedUrl(provider, mint, timeframe),
    [provider, mint, timeframe],
  );

  if (!mint || !src) {
    return (
      <div className="chart-loading">
        Select a token to view chart
      </div>
    );
  }

  return (
    <iframe
      key={`${provider}-${mint}-${timeframe}`}
      src={src}
      className="embed-chart-iframe"
      title={`${provider} chart`}
      sandbox="allow-scripts allow-same-origin allow-popups"
      referrerPolicy="no-referrer"
      loading="lazy"
    />
  );
}
