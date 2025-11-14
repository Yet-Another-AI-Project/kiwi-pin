import { resolve } from 'node:path';
import { mkdirSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { viteStaticCopy } from 'vite-plugin-static-copy';
import { build as esbuildBuild } from 'esbuild';

function buildContentScript(): Plugin {
  return {
    name: 'build-content-script',
    apply: 'build',
    enforce: 'post',
    async closeBundle() {
      const outDir = resolve(__dirname, 'dist/content');
      mkdirSync(outDir, { recursive: true });
      await esbuildBuild({
        entryPoints: [resolve(__dirname, 'src/content/main.tsx')],
        bundle: true,
        format: 'iife',
        outfile: resolve(outDir, 'index.js'),
        target: 'chrome115',
        define: {
          'process.env.NODE_ENV': '"production"'
        },
        jsx: 'automatic',
        loader: {
          '.ts': 'ts',
          '.tsx': 'tsx'
        }
      });
    }
  };
}

export default defineConfig({
  plugins: [
    react(),
    viteStaticCopy({
      targets: [
        {
          src: 'manifest.json',
          dest: '.'
        },
        {
          src: 'src/content/style.css',
          dest: 'content'
        }
      ]
    }),
    buildContentScript()
  ],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    rollupOptions: {
      input: {
        main: resolve(__dirname, 'index.html'),
        popup: resolve(__dirname, 'src/pages/popup/index.html'),
        options: resolve(__dirname, 'src/pages/options/index.html'),
        dashboard: resolve(__dirname, 'src/pages/dashboard/index.html'),
        background: resolve(__dirname, 'src/background/index.ts')
      },
      output: {
        entryFileNames: (chunkInfo) => {
          if (chunkInfo.name === 'background') {
            return 'background/index.js';
          }
          return 'assets/[name]-[hash].js';
        },
        chunkFileNames: 'assets/[name]-[hash].js',
        assetFileNames: 'assets/[name]-[hash][extname]'
      }
    }
  }
});
