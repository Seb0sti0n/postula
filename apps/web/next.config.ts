import { fileURLToPath } from 'node:url';
import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  // The Docker image runs .next/standalone/server.js; tracing starts at the monorepo root.
  output: 'standalone',
  outputFileTracingRoot: fileURLToPath(new URL('../..', import.meta.url)),
  cacheComponents: true,
  partialPrefetching: true,
  // The API waits up to 120 s for the LLM; the default proxy timeout is 30 s.
  experimental: { proxyTimeout: 130_000 },
  turbopack: {
    rules: {
      '*.css': {
        loaders: ['@tailwindcss/turbopack'],
        as: '*.css',
      },
    },
  },
  // Read at build time and baked into the server, so Docker passes API_URL as a build argument.
  async rewrites() {
    return [
      {
        source: '/api/:path*',
        destination: `${process.env.API_URL ?? 'http://localhost:3000'}/api/:path*`,
      },
    ];
  },
};

export default nextConfig;
