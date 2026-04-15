/** Solscan URL builders — consistent links across the entire app */

type Network = 'devnet' | 'mainnet';

/** Transaction detail page */
export function solscanTx(sig: string, network: Network = 'devnet'): string {
  const base = network === 'mainnet' ? 'https://solscan.io' : 'https://solscan.io';
  const cluster = network === 'mainnet' ? '' : '?cluster=devnet';
  return `${base}/tx/${sig}${cluster}`;
}

/** Account / wallet page */
export function solscanAccount(addr: string, network: Network = 'devnet'): string {
  const cluster = network === 'mainnet' ? '' : '?cluster=devnet';
  return `https://solscan.io/account/${addr}${cluster}`;
}

/** Token page */
export function solscanToken(mint: string, network: Network = 'devnet'): string {
  const cluster = network === 'mainnet' ? '' : '?cluster=devnet';
  return `https://solscan.io/token/${mint}${cluster}`;
}
