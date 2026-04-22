import type { Metadata, Viewport } from 'next';
import SitePinGate from '@/components/SitePinGate';
import WalletProviderWrapper from '@/components/WalletProviderWrapper';
import UiPreferencesRoot from '@/components/UiPreferencesRoot';
import './globals.css';

export const metadata: Metadata = {
  title: 'KnighTrader by I.o.',
  description: 'KnighTrader — Solana trading terminal by I.o.',
  formatDetection: { telephone: false },
  appleWebApp: {
    capable: true,
    statusBarStyle: 'black-translucent',
  },
};

/** Proper scaling on phones + safe-area (notch) for fixed chrome; theme matches terminal bg. */
export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: '#131722',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning data-theme="dark" data-tooltips="on">
      <body suppressHydrationWarning>
        <UiPreferencesRoot />
        <WalletProviderWrapper>
          <SitePinGate>{children}</SitePinGate>
        </WalletProviderWrapper>
      </body>
    </html>
  );
}
