import { cloudflare } from '@cloudflare/vite-plugin';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { tanstackStart } from '@tanstack/react-start/plugin/vite';
import { defineConfig } from 'vite';
import { execSync } from 'node:child_process';
import { fumadocsMdx } from 'fumadocs-mdx/vite';

const buildDate = (() => {
  try {
    return execSync('git log -1 --format=%cs -- apps/site docs/adr docs/architecture.md', { encoding: 'utf8' }).trim();
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
})();

export default defineConfig({
  define: {
    __SITE_BUILD_DATE__: JSON.stringify(buildDate),
  },
  server: {
    port: 3000,
  },
  plugins: [
    cloudflare({ viteEnvironment: { name: 'ssr' } }),
    fumadocsMdx(),
    tailwindcss(),
    tanstackStart(),
    react(),
  ],
  resolve: {
    tsconfigPaths: true,
    alias: {
      tslib: 'tslib/tslib.es6.js',
    },
  },
});
