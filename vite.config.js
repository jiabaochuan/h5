import { defineConfig } from 'vite';

// 单文件游戏：index.html 内联了全部 CSS/JS，无外部资源。
// base 用相对路径，构建产物可以放在任意子目录下托管。
export default defineConfig({
  base: './',
  build: {
    outDir: 'dist',
    assetsInlineLimit: 0,
    // 内联脚本很大，关闭 sourcemap 以免产物翻倍
    sourcemap: false,
  },
  server: {
    host: process.env.HOST || '127.0.0.1',
    port: Number(process.env.PORT) || 5173,
  },
});
