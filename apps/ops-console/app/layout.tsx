import type { Metadata, Viewport } from 'next';
import SitePinGate from '@/components/SitePinGate';
import WalletProviderWrapper from '@/components/WalletProviderWrapper';
import './globals.css';

export const metadata: Metadata = {
  title: 'KnighTrader by I.o.',
  description: 'KnighTrader — Solana trading terminal by I.o.',
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body suppressHydrationWarning>
        <WalletProviderWrapper>
          <SitePinGate>{children}</SitePinGate>
        </WalletProviderWrapper>
      </body>
    </html>
  );
}
