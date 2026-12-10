import { fileURLToPath, URL } from 'node:url';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import vue from '@vitejs/plugin-vue';
import { defineConfig } from 'vite';

const root = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig({
  plugins: [
    vue(),
    {
      // 仅开发环境：把 /user/images/xxx 映射到 public/mock，方便假 ST 页面验证真实路径。
      name: 'album-mock-user-images',
      apply: 'serve',
      configureServer(server) {
        // 原样吐出构建产物：Vite 会把根目录下的 .js 当模块转换，导致测的不是真正要发布的字节。
        server.middlewares.use(async (req, res, next) => {
          if (!req.url?.startsWith('/raw-bundle.js')) return next();
          try {
            const code = await readFile(path.join(root, 'dist/st-baibai-album.js'), 'utf8');
            res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
            res.setHeader('Cache-Control', 'no-store');
            res.end(code);
          } catch {
            res.statusCode = 404;
            res.end('bundle not built');
          }
        });
        server.middlewares.use(async (req, res, next) => {
          if (!req.url?.startsWith('/raw-loader.js')) return next();
          try {
            const code = await readFile(path.join(root, 'loader/loader.js'), 'utf8');
            res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
            res.setHeader('Cache-Control', 'no-store');
            res.end(code);
          } catch {
            res.statusCode = 404;
            res.end('loader missing');
          }
        });
        server.middlewares.use((req, _res, next) => {
          const url = req.url || '';
          if (url.startsWith('/user/images/')) {
            const file = decodeURIComponent(url.split('/').pop() || '');
            const num = (file.match(/\d+/) || ['1'])[0];
            req.url = `/mock/${num.padStart(2, '0')}.jpg`;
          }
          next();
        });
      },
    },
  ],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  server: {
    watch: {
      // 编辑器的临时文件会触发 EBUSY，直接忽略
      ignored: ['**/*.tmpdir/**', '**/*.tmp'],
    },
  },
  define: {
    'process.env.NODE_ENV': JSON.stringify('production'),
    __VUE_OPTIONS_API__: 'true',
    __VUE_PROD_DEVTOOLS__: 'false',
    __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: 'false',
  },
  build: {
    lib: {
      entry: fileURLToPath(new URL('./src/main.ts', import.meta.url)),
      name: 'STBaiBaiAlbum',
      formats: ['iife'],
      fileName: () => 'st-baibai-album.js',
    },
    cssCodeSplit: false,
    copyPublicDir: false,
    minify: 'esbuild',
    target: 'es2020',
    sourcemap: false,
    reportCompressedSize: false,
  },
});
