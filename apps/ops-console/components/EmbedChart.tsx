'use client';

import { useMemo } from 'react';

export type ChartProvider = 'birdeye' | 'geckoterminal';

interface Props {
  mint: string;
  timeframe: string;
  provider: ChartProvider;
}

/** Birdeye TV widget intervals (minutes or period codes) */
const BIRDEYE_TF: Record<string, string> = {
  '1m': '1', '5m': '5', '15m': '15', '1H': '60', '4H': '240', '1D': '1D',
};

function buildEmbedUrl(provider: ChartProvider, mint: string, timeframe: string): string {

  switch (provider) {
    case 'birdeye': {
      const interval = BIRDEYE_TF[timeframe] ?? '15';
      return `https://birdeye.so/tv-widget/${encodeURIComponent(mint)}?chain=solana&viewMode=pair&chartInterval=${interval}&chartType=candle&chartLeftToolbar=show&theme=dark`;
    }

    case 'geckoterminal':
      return `https://www.geckoterminal.com/solana/tokens/${encodeURIComponent(mint)}?embed=1&info=0&swaps=0&grayscale=0&light_chart=0`;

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
      sandbox="allow-scripts allow-same-origin allow-popups allow-forms allow-popups-to-escape-sandbox"
      referrerPolicy="no-referrer"
    />
  );
}
