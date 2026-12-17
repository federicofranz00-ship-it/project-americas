import { defineConfig, type Plugin } from 'vite';
import preact from '@preact/preset-vite';
import { resolve } from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';

/**
 * Dev-only endpoints. /dev/gallery publishes a chosen variant:
 *   POST /__assets/choose?id=<assetId>&n=<variant>
 * Runs tools/process.mjs choose + tools/atlas.mjs.
 */
function assetTools(): Plugin {
  const run = (args: string[]) =>
    new Promise<string>((ok, fail) =>
      execFile(process.execPath, args, { cwd: __dirname }, (err, out, errOut) =>
        err ? fail(new Error(errOut || err.message)) : ok(out),
      ),
    );
  return {
    name: 'asset-tools',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/__assets/choose', async (req, res) => {
        const url = new URL(req.url ?? '', 'http://x');
        const id = url.searchParams.get('id') ?? '';
        const n = url.searchParams.get('n') ?? '';
        if (req.method !== 'POST' || !/^[a-z0-9_]+$/.test(id) || !/^\d+$/.test(n)) {
          res.statusCode = 400;
          res.end('bad request');
          return;
        }
        try {
          const out = await run(['tools/process.mjs', 'choose', id, n]);
          await run(['tools/atlas.mjs']);
          res.end(out);
        } catch (e) {
          res.statusCode = 500;
          res.end(String(e));
        }
      });

      // /dev/rig: POST /__rig/save?id=<vehicle> with the model JSON -> public/vehicles/<id>.json
      server.middlewares.use('/__rig/save', (req, res) => {
        const id = new URL(req.url ?? '', 'http://x').searchParams.get('id') ?? '';
        if (req.method !== 'POST' || !/^[a-z0-9_]+$/.test(id)) {
          res.statusCode = 400;
          res.end('bad request');
          return;
        }
        const chunks: Buffer[] = [];
        req.on('data', (c: Buffer) => chunks.push(c));
        req.on('end', async () => {
          try {
            const text = Buffer.concat(chunks).toString('utf8');
            const data = JSON.parse(text);
            if (data.id !== id || !Array.isArray(data.doors) || !data.handling) throw new Error('not a vehicle');
            await writeFile(resolve(__dirname, 'public/vehicles', `${id}.json`), text);
            res.end('ok');
          } catch (e) {
            res.statusCode = 500;
            res.end(String(e));
          }
        });
      });

      // overhaulShots() in the game: POST /__shot?phase=<phase>&name=<spot> with a JPEG body
      // -> docs/review/overhaul/<phase>/<spot>.jpg (city overhaul test-spot pictures)
      server.middlewares.use('/__shot', (req, res) => {
        const q = new URL(req.url ?? '', 'http://x').searchParams;
        const phase = q.get('phase') ?? '', name = q.get('name') ?? '';
        if (req.method !== 'POST' || !/^[a-z0-9_-]+$/.test(phase) || !/^[a-z0-9_-]+$/.test(name)) {
          res.statusCode = 400;
          res.end('bad request');
          return;
        }
        const chunks: Buffer[] = [];
        req.on('data', (c: Buffer) => chunks.push(c));
        req.on('end', async () => {
          try {
            const body = Buffer.concat(chunks);
            if (body[0] !== 0xff || body[1] !== 0xd8) throw new Error('not a JPEG');
            const dir = resolve(__dirname, 'docs/review/overhaul', phase);
            await mkdir(dir, { recursive: true });
            await writeFile(resolve(dir, `${name}.jpg`), body);
            res.end(`docs/review/overhaul/${phase}/${name}.jpg`);
          } catch (e) {
            res.statusCode = 500;
            res.end(String(e));
          }
        });
      });

      // /dev/editor: POST /__map/save?name=<map> with the map JSON as body -> public/maps/<map>.json
      server.middlewares.use('/__map/save', (req, res) => {
        const name = new URL(req.url ?? '', 'http://x').searchParams.get('name') ?? '';
        if (req.method !== 'POST' || !/^[a-z0-9_-]+$/.test(name)) {
          res.statusCode = 400;
          res.end('bad request');
          return;
        }
        const chunks: Buffer[] = [];
        req.on('data', (c: Buffer) => chunks.push(c));
        req.on('end', async () => {
          try {
            const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
            if (data.version !== 1 || !Array.isArray(data.roads)) throw new Error('not a map');
            await writeFile(resolve(__dirname, 'public/maps', `${name}.json`), JSON.stringify(data));
            res.end('ok');
          } catch (e) {
            res.statusCode = 500;
            res.end(String(e));
          }
        });
      });
    },
  };
}

export default defineConfig({
  plugins: [preact(), assetTools()],
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 2000,
    rollupOptions: {
      input: {
        main: resolve(__dirname, 'index.html'),
        gallery: resolve(__dirname, 'dev/gallery/index.html'),
        editor: resolve(__dirname, 'dev/editor/index.html'),
        rig: resolve(__dirname, 'dev/rig/index.html'),
        lowpoly: resolve(__dirname, 'dev/lowpoly/index.html'),
      },
    },
  },
});
