-- ─────────────────────────────────────────────────────────────
-- 017_watchlist_token_metadata.sql   (2026-04-21, Session 10)
--
-- Persist full token metadata on `watchlists` so every client can
-- render a custom-added token (symbol, name, decimals, logo) from
-- a single Supabase round-trip — no dependency on localStorage
-- caches or re-hitting the Jupiter `/tokens/v2/search` endpoint.
--
-- Why this matters: the two-layer token registry introduced in
-- Session 4 (seed KNOWN_TOKENS + runtime from watchlists) was
-- defaulting `decimals = 9` when the local cache was empty. That's
-- correct for SOL but WRONG for USDC/USDT (6), PYTH (6), many
-- memecoins (6). Trading with a 9-decimals assumption when the
-- real value is 6 silently inflates or shrinks amounts by 1000x.
-- This migration removes that failure mode by making Supabase the
-- authoritative source.
--
-- All columns are nullable and additive; older code paths that
-- only read `token_mint, symbol, token_tier, auto_trade_allowed`
-- continue to work unchanged.
-- ─────────────────────────────────────────────────────────────

alter table watchlists
  add column if not exists name text;

alter table watchlists
  add column if not exists decimals integer
    check (decimals is null or (decimals >= 0 and decimals <= 18));

alter table watchlists
  add column if not exists logo_uri text;

alter table watchlists
  add column if not exists metadata_source text
    check (metadata_source is null or metadata_source in ('jupiter','dexscreener','onchain','manual'));

alter table watchlists
  add column if not exists updated_at timestamptz not null default now();

-- ── Backfill the seed tokens so live reads always resolve cleanly
-- even before the first UI write rotates through the insert path.
-- Uses `update` rather than `insert on conflict` so we don't stomp
-- on any manually-curated rows the operator may have added.
update watchlists set
  name = coalesce(name, 'Wrapped SOL'),
  decimals = coalesce(decimals, 9),
  metadata_source = coalesce(metadata_source, 'manual')
 where token_mint = 'So11111111111111111111111111111111111111112';

update watchlists set
  name = coalesce(name, 'USD Coin'),
  decimals = coalesce(decimals, 6),
  metadata_source = coalesce(metadata_source, 'manual')
 where token_mint = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';

update watchlists set
  name = coalesce(name, 'Tether USD'),
  decimals = coalesce(decimals, 6),
  metadata_source = coalesce(metadata_source, 'manual')
 where token_mint = 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB';

-- ── Automatic updated_at touch. Kept simple — any write bumps it.
-- Idempotent: drop + recreate so re-running this migration (or a
-- future one) doesn't duplicate the trigger.
create or replace function watchlists_touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists trg_watchlists_touch on watchlists;
create trigger trg_watchlists_touch
  before update on watchlists
  for each row
  execute function watchlists_touch_updated_at();

-- ── Lookup accelerator. token_mint is already unique (and therefore
-- indexed), but the client reads the full row by mint on every page
-- load — keep that planner-obvious with an explicit index on the
-- b-tree form, cheap insurance.
create index if not exists idx_watchlists_mint_live
  on watchlists (token_mint)
  where auto_trade_allowed = true;
