import { defineConfig, type Plugin } from 'vite';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = import.meta.dirname;

/** Replace `<!--#include partials/x.html -->` with the file's contents (shared header, sidebar, footer). */
function htmlIncludes(): Plugin {
  const re = /<!--#include\s+([\w./-]+)\s*-->/g;
  return {
    name: 'html-includes',
    transformIndexHtml: {
      order: 'pre',
      handler: (html) => html.replace(re, (_, file: string) => readFileSync(resolve(root, file), 'utf8')),
    },
    handleHotUpdate({ file, server }) {
      if (file.replace(/\\/g, '/').includes('/partials/')) server.ws.send({ type: 'full-reload' });
    },
  };
}

// User site served at https://jackyko1991.github.io/ — root base.
// Project sites (/catalyzer/, /world-models/, ...) live in their own repos;
// never create top-level folders with those names here.
export default defineConfig({
  base: '/',
  plugins: [htmlIncludes()],
  build: {
    outDir: 'dist',
    target: 'es2022',
    assetsInlineLimit: 0,
    rollupOptions: {
      input: {
        home: resolve(root, 'index.html'),
        projects: resolve(root, 'projects/index.html'),
        background: resolve(root, 'background/index.html'),
        gaming: resolve(root, 'gaming/index.html'),
      },
    },
  },
});
