/// <reference types="vitest/config" />
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// Excalidraw looks for its fonts at a fixed address. All but Xiaolai: that one is 12 MB
// of Chinese characters, which the system's own font draws instead.
const FONTS = 'node_modules/@excalidraw/excalidraw/dist/prod/fonts';
const fonts = () => readdirSync(FONTS, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.woff2') && !f.startsWith('Xiaolai'));
const excalidrawFonts: Plugin = {
  name: 'excalidraw-fonts',
  configureServer(server) {
    const known = new Set(fonts());
    server.middlewares.use('/excalidraw/fonts', (req, res, next) => {
      const f = (req.url ?? '').slice(1);
      if (known.has(f)) res.end(readFileSync(join(FONTS, f)));
      else next();
    });
  },
  generateBundle() {
    for (const f of fonts()) this.emitFile({ type: 'asset', fileName: `excalidraw/fonts/${f}`, source: readFileSync(join(FONTS, f)) });
  },
};

// Tauri expects a fixed port and no screen clearing, so its own logs stay visible.
export default defineConfig({
  plugins: [react(), excalidrawFonts],
  clearScreen: false,
  server: { port: 1420, strictPort: true },
  envPrefix: ['VITE_', 'TAURI_ENV_'],
  build: {
    target: 'es2022',
    sourcemap: false,
  },
  test: {
    environment: 'node',
    // `npm run coverage` counts every file under src, so screens without tests
    // show up as uncovered instead of being left out. The mock files are the
    // sample data behind `npm run dev`, not part of the app.
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{ts,tsx}'],
      exclude: ['src/**/*.test.{ts,tsx}', 'src/**/*.d.ts', 'src/lib/mock*.ts'],
      reporter: ['text-summary', 'lcov'],
    },
  },
});
