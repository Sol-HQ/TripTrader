import http from 'node:http';

const API_KEY = process.env.AGENT_GATEWAY_KEY || '';
if (!API_KEY) { console.error('Set AGENT_GATEWAY_KEY env var'); process.exit(1); }
const HOST = process.env.AGENT_HOST || '127.0.0.1';
const PORT = parseInt(process.env.AGENT_PORT || '4400', 10);

async function request(method, path, body = null, timeoutMs = 120000) {
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null;
    const opts = {
      hostname: HOST,
      port: PORT,
      path,
      method,
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${API_KEY}`,
      },
      timeout: timeoutMs,
    };
    if (data) opts.headers['Content-Length'] = Buffer.byteLength(data);

    const req = http.request(opts, (res) => {
      let buf = '';
      res.on('data', (c) => buf += c);
      res.on('end', () => {
        try { resolve({ status: res.statusCode, body: JSON.parse(buf) }); }
        catch { resolve({ status: res.statusCode, body: buf }); }
      });
    });
    req.on('timeout', () => { req.destroy(); reject(new Error(`Timeout after ${timeoutMs}ms`)); });
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}

console.log(`\nTesting agents at ${HOST}:${PORT}\n`);

// 1. Health check
console.log('=== HEALTH CHECK ===');
try {
  const h = await request('GET', '/api/health', null, 5000);
  console.log(`Status: ${h.status}`);
  console.log(JSON.stringify(h.body, null, 2));
} catch (e) {
  console.error('Health check FAILED:', e.message);
  process.exit(1);
}

// 2. Warm up model
console.log('\n=== WARM-UP (may take 30-90s on cold start) ===');
try {
  const w = await request('POST', '/api/warm', {}, 120000);
  console.log(`Warm-up: ${JSON.stringify(w.body)}`);
} catch (e) {
  console.warn('Warm-up failed (non-fatal):', e.message);
}

// 3. System Agent
console.log('\n=== SYSTEM AGENT TEST ===');
try {
  const sys = await request('POST', '/api/system', {
    message: 'What OS am I running on, what is your hostname, and what is your role? Be brief (2-3 sentences max).'
  }, 120000);
  console.log(`Status: ${sys.status}`);
  console.log(JSON.stringify(sys.body, null, 2));
} catch (e) {
  console.error('System agent FAILED:', e.message);
}

// 4. Project Agent
console.log('\n=== PROJECT AGENT TEST ===');
try {
  const proj = await request('POST', '/api/project', {
    message: 'What project do you manage? List the main services in 2-3 sentences max.'
  }, 120000);
  console.log(`Status: ${proj.status}`);
  console.log(JSON.stringify(proj.body, null, 2));
} catch (e) {
  console.error('Project agent FAILED:', e.message);
}

console.log('\n=== DONE ===');

