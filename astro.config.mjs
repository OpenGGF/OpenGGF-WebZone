import { defineConfig } from 'astro/config';
import yaml from '@rollup/plugin-yaml';
import { holdSonicCd } from './scripts/hold-sonic-cd.mjs';
export default defineConfig({
  site: 'https://openggf.com',
  build: { format: 'directory' },
  vite: {
    plugins: [yaml(), holdSonicCd()],
    build: { rollupOptions: { external: [/^\/pagefind\//] } },
  },
});
