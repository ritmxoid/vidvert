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
        name: 'strip-external-analytics-for-offline',
        transformIndexHtml(html) {
          return html.replace(
            /\s*<!-- Google tag \(gtag\.js\) -->[\s\S]*?<\/script>\s*<script>[\s\S]*?<\/script>/m,
            ''
          );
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
