import { defineConfig, type Plugin } from 'vite';

/**
 * Writes `audio/manifest.json` listing the real sound files in public/audio/ (dev: served live,
 * build: emitted into dist/). The game only requests files that are listed, so a missing sound never
 * causes a 404 — it just uses the built-in Web Audio synth instead (see src/audio/sfx.ts).
 */
function audioManifest(): Plugin {
  let dir = '';
  const list = async (): Promise<string[]> => {
    try {
      const fs = (await import('node:fs' as string)) as { readdirSync(p: string): string[] };
      return fs
        .readdirSync(dir)
        .filter((f) => /\.(mp3|wav)$/i.test(f))
        .sort();
    } catch {
      return [];
    }
  };
  return {
    name: 'audio-manifest',
    configResolved(c) {
      dir = `${c.publicDir}/audio`;
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = String((req as { url?: string }).url ?? '').split('?')[0];
        if (!url.endsWith('/audio/manifest.json')) return next();
        void list().then((files) => {
          res.setHeader('Content-Type', 'application/json');
          res.setHeader('Cache-Control', 'no-cache');
          res.end(JSON.stringify({ files }));
        });
      });
    },
    async generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'audio/manifest.json', source: JSON.stringify({ files: await list() }, null, 2) });
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [audioManifest()],
  build: {
    outDir: 'dist',
    chunkSizeWarningLimit: 1000,
  },
});
