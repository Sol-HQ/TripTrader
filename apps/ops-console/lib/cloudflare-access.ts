/**
 * Optional Cloudflare Access service-token headers for server-to-server calls
 * (for example: Vercel -> Cloudflare Tunnel -> TEO ops-console).
 *
 * Supports both explicit CLOUDFLARE_* names and short CF_* aliases.
 */
export function getCloudflareAccessServiceTokenHeaders(): Record<string, string> {
  const clientId =
    process.env.CLOUDFLARE_ACCESS_CLIENT_ID?.trim() ||
    process.env.CF_ACCESS_CLIENT_ID?.trim() ||
    '';
  const clientSecret =
    process.env.CLOUDFLARE_ACCESS_CLIENT_SECRET?.trim() ||
    process.env.CF_ACCESS_CLIENT_SECRET?.trim() ||
    '';

  if (!clientId || !clientSecret) return {};

  return {
    'CF-Access-Client-Id': clientId,
    'CF-Access-Client-Secret': clientSecret,
  };
}

