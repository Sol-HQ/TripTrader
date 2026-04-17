# 09 Metaplex Identity

## Role

Use Metaplex for token metadata, creator verification, and asset identity checks.
Metaplex is the authority on "what is this token?" — not on "what is it worth?"

## Use Cases

### Token Metadata Lookup

Before adding a token to the watchlist, verify its identity:

```typescript
// Fetch on-chain metadata via Metaplex DAS API
const asset = await helius.rpc.getAsset({ id: mintAddress });

// Verify:
// - Token name and symbol match expectations
// - Creator is verified (asset.creators[].verified === true)
// - Collection group is legitimate
// - Royalty/fee structure is known
```

### Creator Verification

| Check | How | Why |
|-------|-----|-----|
| Creator verified | `asset.creators[0].verified === true` | Prevents impersonator tokens |
| Collection membership | `asset.grouping` contains legit collection | Validates token family |
| Metadata URI | Fetch and verify JSON at `asset.content.json_uri` | Check for rug signals |
| Update authority | Compare against known project wallets | Detect transferred control |

### Token Tier Classification

Metaplex data feeds into token tier decisions:

| Signal | Tier Implication |
|--------|-----------------|
| Verified creator + established collection | Tier A candidate |
| Verified creator, new collection | Tier B |
| Unverified or anonymous creator | Tier C maximum |
| Mutable metadata + unverified | Do not add to watchlist |

## Do Not Use For

- Live price detection (use Jupiter Price API)
- Hot-path execution timing (Metaplex calls are slow, 200-500ms)
- Real-time candle generation (use Helius stream + candle engine)
- Trade execution (use Jupiter swap API)

## Integration Points

| KnighTrader Module | How It Uses Metaplex |
|-------------------|---------------------|
| Watchlist add API | Validates token identity before adding |
| Rule builder | Shows token name/symbol from metadata |
| Position display | Renders token icon from metadata URI |
| Agent research | Looks up creator history, collection stats |

## Caching

- Token metadata is mostly immutable — cache aggressively (24h TTL).
- Update authority changes should invalidate cache.
- Use Helius DAS API (included with Helius plan) rather than direct Metaplex RPC.
