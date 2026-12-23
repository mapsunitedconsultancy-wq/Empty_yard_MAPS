import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  compress: true,
  typedRoutes: false,
  serverExternalPackages: ['@react-pdf/renderer'],
  compiler: {
    removeConsole: process.env.NODE_ENV === 'production' ? { exclude: ['error', 'warn'] } : false,
  },
  experimental: {
    optimizePackageImports: [
      'lucide-react',
      '@tanstack/react-query',
      '@supabase/supabase-js',
      'dexie',
      'zod',
    ],
  },
  outputFileTracingIncludes: {
    '/api/docs/**': ['./lib/pdf/fonts/**/*'],
  },
  images: {
    unoptimized: true,
  },
};

export default nextConfig;
