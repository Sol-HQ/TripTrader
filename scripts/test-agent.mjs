// Quick agent test — run on TEO: node test-agent.mjs
import http from 'node:http';

const KEY = process.env.AGENT_GATEWAY_KEY || '';
if (!KEY) { console.error('Set AGENT_GATEWAY_KEY env var'); process.exit(1); }
const HOST = '127.0.0.1';
const PORT = 4400;

async function testAgent(agent, message) {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify({ message, history: [] });
    const req = http.request(
      {
        hostname: HOST,
        port: PORT,
        path: `/api/${agent}`,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${KEY}`,
          'Content-Length': Buffer.byteLength(data),
        },
        timeout: 120000,
      },
      (res) => {
        let body = '';
        res.on('data', (c) => (body += c));
        res.on('end', () => {
          console.log(`\n=== ${agent.toUpperCase()} AGENT (${res.statusCode}) ===`);
          try {
            const parsed = JSON.parse(body);
            console.log(`Model: ${parsed.model}`);
            console.log(`Response: ${parsed.content}`);
            if (parsed.toolCalls) console.log(`Tools: ${parsed.toolCalls.join(', ')}`);
          } catch {
            console.log(body);
          }
          resolve();
        });
      },
    );
    req.on('error', (e) => {
      console.log(`\n=== ${agent.toUpperCase()} AGENT FAILED ===`);
      console.log(e.message);
      reject(e);
    });
    req.on('timeout', () => {
      console.log(`\n=== ${agent.toUpperCase()} AGENT TIMEOUT ===`);
      req.destroy();
      reject(new Error('Timeout'));
    });
    req.write(data);
    req.end();
  });
}

console.log('Testing Agent Gateway...');
const start = Date.now();

try {
  await testAgent('system', 'What is your hostname and how much RAM is free?');
} catch (e) {
  console.log('System agent failed:', e.message);
}

console.log(`\nSystem agent took ${((Date.now() - start) / 1000).toFixed(1)}s`);

const start2 = Date.now();
try {
  await testAgent('project', 'List the top-level directories in the project.');
} catch (e) {
  console.log('Project agent failed:', e.message);
}

console.log(`\nProject agent took ${((Date.now() - start2) / 1000).toFixed(1)}s`);
console.log(`\nTotal: ${((Date.now() - start) / 1000).toFixed(1)}s`);
