import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

export default defineConfig(() => {
  return {
    base: './',
    publicDir: false,
    plugins: [
      react(),
      tailwindcss(),
      {
        name: 'clean-html-for-offline-singlefile',
        transformIndexHtml(html) {
          return html
            .replace(
              /\s*<!-- Google tag \(gtag\.js\) -->[\s\S]*?<\/script>\s*<script>[\s\S]*?<\/script>/m,
              ''
            )
            .replace(/\s*<link rel="(?:icon|shortcut icon|apple-touch-icon)"[^>]*>/gi, '');
        },
      },
      viteSingleFile(),
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    build: {
      outDir: 'dist-offline',
      emptyOutDir: true,
    },
  };
});
