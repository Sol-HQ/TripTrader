'use client';

/**
 * AddTokenForm — inline "Quick-Add" control for the Tokens sidebar.
 *
 * Flow:
 *   1. Paste a mint address.
 *   2. We POST to /api/tokens/resolve (Jupiter → DexScreener → on-chain).
 *   3. Show a preview card with symbol / name / decimals / source.
 *   4. Operator picks a tier (default C) and clicks Add.
 *   5. We POST to /api/watchlist — on success, onAdded fires so the
 *      parent can refetch + switch to the new token.
 *
 * The form is intentionally defensive:
 *   - Mint is validated client-side before making any network call.
 *   - Resolve + Add both surface precise, human error text.
 *   - Resolved metadata is cached in localStorage under `kt.tokenMeta.<mint>`
 *     so later UI renders (symbol/decimals) don't require a re-resolve.
 */

import { useCallback, useEffect, useState } from 'react';
import { authHeaders } from '@/lib/auth-headers';

const MINT_PATTERN = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const META_CACHE_PREFIX = 'kt.tokenMeta.';

export interface ResolvedMeta {
  mint: string;
  symbol: string;
  name: string;
  decimals: number;
  logoURI?: string;
  source: 'jupiter' | 'dexscreener' | 'onchain';
  pairCount?: number;
}

export function readCachedMeta(mint: string): ResolvedMeta | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(META_CACHE_PREFIX + mint);
    return raw ? (JSON.parse(raw) as ResolvedMeta) : null;
  } catch {
    return null;
  }
}

function writeCachedMeta(meta: ResolvedMeta): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(META_CACHE_PREFIX + meta.mint, JSON.stringify(meta));
  } catch {
    // Quota / private-mode: silently drop the cache write.
  }
}

interface AddTokenFormProps {
  onAdded: (item: {
    token_mint: string;
    symbol: string;
    token_tier: string;
    auto_trade_allowed: boolean;
  }) => void;
  existingMints: string[];
}

export default function AddTokenForm({ onAdded, existingMints }: AddTokenFormProps) {
  const [mint, setMint] = useState('');
  const [tier, setTier] = useState<'A' | 'B' | 'C'>('C');
  const [resolving, setResolving] = useState(false);
  const [adding, setAdding] = useState(false);
  const [meta, setMeta] = useState<ResolvedMeta | null>(null);
  const [error, setError] = useState<string>('');
  const [info, setInfo] = useState<string>('');

  const existingSet = new Set(existingMints);
  const alreadyWatched = mint && existingSet.has(mint.trim());
  const mintLooksValid = MINT_PATTERN.test(mint.trim());

  const reset = useCallback(() => {
    setMint('');
    setMeta(null);
    setError('');
    setInfo('');
  }, []);

  const resolve = useCallback(async (m: string) => {
    setResolving(true);
    setError('');
    setInfo('');
    setMeta(null);
    try {
      const res = await fetch('/api/tokens/resolve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ mint: m }),
      });
      const j = await res.json();
      if (!res.ok || !j.ok) {
        setError(j?.error ?? `Resolve failed (${res.status})`);
        return;
      }
      const resolved: ResolvedMeta = {
        mint: j.mint,
        symbol: j.symbol,
        name: j.name,
        decimals: j.decimals,
        logoURI: j.logoURI,
        source: j.source,
        pairCount: j.pairCount,
      };
      setMeta(resolved);
      writeCachedMeta(resolved);
      if (resolved.decimals < 0) {
        setError(
          'Decimals could not be determined for this mint. Verify the address before adding.',
        );
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setError(msg);
    } finally {
      setResolving(false);
    }
  }, []);

  // Auto-resolve when the mint looks valid and hasn't been resolved yet.
  // Tiny debounce to avoid firing on every keystroke.
  useEffect(() => {
    const trimmed = mint.trim();
    if (!mintLooksValid) {
      setMeta(null);
      setError('');
      return;
    }
    if (existingSet.has(trimmed)) {
      setMeta(null);
      setError('');
      setInfo('Already in watchlist');
      return;
    }
    setInfo('');
    const id = setTimeout(() => {
      void resolve(trimmed);
    }, 250);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mint, mintLooksValid, resolve]);

  const addToWatchlist = useCallback(async () => {
    if (!meta) return;
    setAdding(true);
    setError('');
    try {
      const res = await fetch('/api/watchlist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({
          mint: meta.mint,
          symbol: meta.symbol,
          name: meta.name,
          decimals: meta.decimals,
          logoURI: meta.logoURI,
          metadataSource: meta.source,
          tier,
          auto_trade_allowed: false,
        }),
      });
      const j = await res.json();
      if (!res.ok) {
        setError(j?.error ?? `Add failed (${res.status})`);
        return;
      }
      onAdded(j.item);
      setInfo(`Added ${meta.symbol} to watchlist`);
      reset();
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setError(msg);
    } finally {
      setAdding(false);
    }
  }, [meta, tier, onAdded, reset]);

  return (
    <div
      style={{
        border: '1px solid rgba(120,134,156,0.3)',
        borderRadius: 8,
        padding: 10,
        margin: '8px 0 14px 0',
        background: 'rgba(15,18,26,0.6)',
      }}
    >
      <div
        style={{
          fontSize: 11,
          letterSpacing: 1.1,
          textTransform: 'uppercase',
          color: '#94a3b8',
          marginBottom: 6,
        }}
      >
        + Add Token
      </div>

      <input
        type="text"
        placeholder="Paste Solana mint address…"
        value={mint}
        onChange={(e) => setMint(e.target.value)}
        spellCheck={false}
        autoComplete="off"
        style={{
          width: '100%',
          background: 'rgba(10,12,18,0.9)',
          border: '1px solid rgba(120,134,156,0.28)',
          borderRadius: 6,
          color: '#e2e8f0',
          padding: '6px 8px',
          fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
          fontSize: 12,
          outline: 'none',
        }}
      />

      {mint.trim() && !mintLooksValid && (
        <div style={{ color: '#f87171', fontSize: 11, marginTop: 4 }}>
          Mint looks malformed — base58, 32-44 chars.
        </div>
      )}

      {resolving && (
        <div style={{ color: '#94a3b8', fontSize: 11, marginTop: 6 }}>
          Resolving metadata…
        </div>
      )}

      {meta && (
        <div
          style={{
            marginTop: 8,
            border: '1px dashed rgba(120,134,156,0.3)',
            borderRadius: 6,
            padding: 8,
            display: 'grid',
            gap: 4,
            fontSize: 12,
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <span style={{ color: '#22d3ee' }}>{meta.symbol}</span>
            <span style={{ color: '#64748b', fontSize: 10 }}>
              via {meta.source}
              {meta.pairCount ? ` · ${meta.pairCount} pair${meta.pairCount > 1 ? 's' : ''}` : ''}
            </span>
          </div>
          <div style={{ color: '#cbd5e1' }}>{meta.name}</div>
          <div style={{ color: '#94a3b8', fontSize: 11 }}>
            decimals:{' '}
            <span style={{ color: meta.decimals >= 0 ? '#cbd5e1' : '#f87171' }}>
              {meta.decimals >= 0 ? meta.decimals : 'unknown'}
            </span>
          </div>
          {alreadyWatched && (
            <div style={{ color: '#fbbf24', fontSize: 11 }}>
              Already in watchlist.
            </div>
          )}
        </div>
      )}

      {meta && !alreadyWatched && (
        <div style={{ display: 'flex', gap: 6, marginTop: 8, alignItems: 'center' }}>
          <label style={{ color: '#94a3b8', fontSize: 11 }}>
            Tier&nbsp;
            <select
              value={tier}
              onChange={(e) => setTier(e.target.value as 'A' | 'B' | 'C')}
              style={{
                background: 'rgba(10,12,18,0.9)',
                color: '#e2e8f0',
                border: '1px solid rgba(120,134,156,0.28)',
                borderRadius: 4,
                padding: '3px 6px',
                fontSize: 12,
              }}
            >
              <option value="A">A (blue-chip)</option>
              <option value="B">B (mid)</option>
              <option value="C">C (risky / memecoin)</option>
            </select>
          </label>
          <button
            type="button"
            onClick={addToWatchlist}
            disabled={adding || meta.decimals < 0}
            title={meta.decimals < 0 ? 'Decimals unknown — cannot add' : 'Add to watchlist'}
            style={{
              marginLeft: 'auto',
              background: meta.decimals < 0 ? '#475569' : '#10b981',
              color: 'white',
              border: 'none',
              borderRadius: 4,
              padding: '4px 10px',
              cursor: meta.decimals < 0 ? 'not-allowed' : 'pointer',
              fontSize: 12,
            }}
          >
            {adding ? 'Adding…' : 'Add'}
          </button>
        </div>
      )}

      {error && (
        <div style={{ color: '#f87171', fontSize: 11, marginTop: 6 }}>{error}</div>
      )}
      {info && !error && (
        <div style={{ color: '#34d399', fontSize: 11, marginTop: 6 }}>{info}</div>
      )}
    </div>
  );
}
