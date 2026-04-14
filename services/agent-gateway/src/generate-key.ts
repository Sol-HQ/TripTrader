import crypto from 'node:crypto';

// Generate a secure API key for the agent gateway
const key = `ktr_${crypto.randomBytes(32).toString('hex')}`;

console.log('\n╔══════════════════════════════════════════════════════════╗');
console.log('║  Agent Gateway API Key Generated                        ║');
console.log('╚══════════════════════════════════════════════════════════╝\n');
console.log(`  AGENT_GATEWAY_KEY=${key}\n`);
console.log('  Add this to .env on the headless machine (server).');
console.log('  Add this to .env.local on the primary machine (client).\n');
console.log('  This key authenticates ALL requests to the agent gateway.');
console.log('  Keep it secret. Rotate by running this script again.\n');
