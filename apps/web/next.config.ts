import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  typedRoutes: false,
  serverExternalPackages: ['@react-pdf/renderer'],
  outputFileTracingIncludes: {
    '/api/docs/**': ['./lib/pdf/fonts/**/*'],
  },
  images: {
    unoptimized: true,
  },
};

export default nextConfig;
