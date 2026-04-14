/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  eslint: {
    // eslint-config-next 16.x flat config conflicts with legacy .eslintrc.json
    // Lint locally with `pnpm lint`, skip during Vercel builds
    ignoreDuringBuilds: true,
  },
};

export default nextConfig;
