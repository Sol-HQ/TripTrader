-- ─────────────────────────────────────────────────────────────
-- 018_watchlist_metadata_backfill.sql   (2026-04-21, Session 10)
--
-- One-off data backfill for rows that were inserted into
-- `watchlists` BEFORE migration 017 added the metadata columns.
-- Those rows still have NULL {name, decimals, logo_uri,
-- metadata_source}, which risks 1000x scaling errors on any rule
-- that sizes by decimals (fresh devices default to 9, wrong for
-- anything that isn't SOL).
--
-- Values below were verified live against Jupiter's
-- lite-api.jup.ag/tokens/v2/search at migration-author time. The
-- `where decimals is null` guards make every statement a no-op
-- on re-apply and leave any operator-set row alone.
-- ─────────────────────────────────────────────────────────────

update watchlists set
  name = 'Jupiter',
  decimals = 6,
  metadata_source = 'jupiter'
 where token_mint = 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN'
   and decimals is null;

update watchlists set
  name = 'Burnie Senders',
  decimals = 6,
  metadata_source = 'jupiter'
 where token_mint = 'CGEDT9QZDvvH5GmVkWJH2BXiMJqMJySC9ihWyr7Spump'
   and decimals is null;

-- ── Generic fallback: any seed token with a canonical symbol
-- but missing decimals gets a sensible default based on its
-- Solana convention. Keeps us safe on re-applies and future
-- imports. Covers the seed set from `lib/tokens.ts` KNOWN_TOKENS.
update watchlists set
  decimals = coalesce(decimals,
    case upper(symbol)
      when 'SOL'    then 9
      when 'WSOL'   then 9
      when 'USDC'   then 6
      when 'USDT'   then 6
      when 'JUP'    then 6
      when 'PYTH'   then 6
      when 'BONK'   then 5
      when 'WIF'    then 6
      when 'JTO'    then 9
      when 'RAY'    then 6
      else null
    end),
  metadata_source = coalesce(metadata_source, 'manual')
 where decimals is null
   and symbol is not null
   and upper(symbol) in ('SOL','WSOL','USDC','USDT','JUP','PYTH','BONK','WIF','JTO','RAY');
