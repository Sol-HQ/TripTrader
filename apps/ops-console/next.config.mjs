/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  eslint: {
    // eslint-config-next 16.x flat config conflicts with legacy .eslintrc.json
    // Lint locally with `pnpm lint`, skip during Vercel builds
    ignoreDuringBuilds: true,
  },
  // Include the LLM knowledge base in serverless function bundles so all
  // AI providers (Ollama, Groq, etc.) get full project context.
  outputFileTracingIncludes: {
    '/api/agent/chat': ['../../docs/llm/knightrader-knowledge-base.md'],
  },
};

export default nextConfig;
