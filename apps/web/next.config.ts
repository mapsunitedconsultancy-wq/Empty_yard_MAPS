import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  compress: true,
  typedRoutes: false,
  serverExternalPackages: ['@react-pdf/renderer', 'pdfkit', 'fontkit'],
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
    '/api/docs/**': [
      './lib/pdf/fonts/**/*',
      './node_modules/pdfkit/js/standard-fonts/**/*',
      './node_modules/pdfkit/js/data/**/*',
      './node_modules/.pnpm/pdfkit@*/node_modules/pdfkit/js/standard-fonts/**/*',
      './node_modules/.pnpm/pdfkit@*/node_modules/pdfkit/js/data/**/*',
      '../../node_modules/pdfkit/js/standard-fonts/**/*',
      '../../node_modules/pdfkit/js/data/**/*',
      '../../node_modules/.pnpm/pdfkit@*/node_modules/pdfkit/js/standard-fonts/**/*',
      '../../node_modules/.pnpm/pdfkit@*/node_modules/pdfkit/js/data/**/*',
    ],
    '/api/continuity/**': [
      './lib/pdf/fonts/**/*',
      './node_modules/pdfkit/js/standard-fonts/**/*',
      './node_modules/pdfkit/js/data/**/*',
      './node_modules/.pnpm/pdfkit@*/node_modules/pdfkit/js/standard-fonts/**/*',
      './node_modules/.pnpm/pdfkit@*/node_modules/pdfkit/js/data/**/*',
      '../../node_modules/pdfkit/js/standard-fonts/**/*',
      '../../node_modules/pdfkit/js/data/**/*',
      '../../node_modules/.pnpm/pdfkit@*/node_modules/pdfkit/js/standard-fonts/**/*',
      '../../node_modules/.pnpm/pdfkit@*/node_modules/pdfkit/js/data/**/*',
    ],
  },
  images: {
    unoptimized: true,
  },
};

export default nextConfig;
