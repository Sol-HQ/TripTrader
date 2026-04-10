# 01 Solana Runtime

## Use addresses, not symbols
Key all strategy logic by mint, quote mint, pool/market, and wallet account.

## Commitment
Use `processed` for speed-sensitive signal intake, with awareness that early observations are noisier than finalized state.

## Wallet policy
Use a dedicated constrained bot wallet for automated execution. Keep treasury and long-term holdings separate.
