import type { Metadata } from 'next';
import SitePinGate from '@/components/SitePinGate';
import WalletProviderWrapper from '@/components/WalletProviderWrapper';
import './globals.css';

export const metadata: Metadata = {
  title: 'KnighTrader by I.o.',
  description: 'KnighTrader — Solana trading terminal by I.o.',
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
