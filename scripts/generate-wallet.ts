/**
 * generate-wallet.ts — One-time script to create a new Solana Keypair
 * for the trading bot's hot wallet.
 *
 * Usage:  npx ts-node --esm scripts/generate-wallet.ts
 *
 * Output: prints the public key and base58-encoded private key.
 * Copy the private key into your .env.local as TRADING_WALLET_PRIVATE_KEY.
 *
 * SECURITY:
 *   - Run this ONCE, then delete or ignore the output.
 *   - NEVER commit the private key to git.
 *   - .env.local is already in .gitignore.
 */

import { Keypair } from '@solana/web3.js';
import bs58 from 'bs58';

const keypair = Keypair.generate();

console.log('═══════════════════════════════════════════════════');
console.log('  SOLANA TRADING WALLET — GENERATED');
console.log('═══════════════════════════════════════════════════');
console.log('');
console.log('  Public Key (address):');
console.log(`  ${keypair.publicKey.toBase58()}`);
console.log('');
console.log('  Private Key (base58) — ADD TO .env.local:');
console.log(`  TRADING_WALLET_PRIVATE_KEY=${bs58.encode(keypair.secretKey)}`);
console.log('');
console.log('═══════════════════════════════════════════════════');
console.log('  IMPORTANT: Copy the private key above into your');
console.log('  .env.local file. NEVER commit it to git.');
console.log('═══════════════════════════════════════════════════');
