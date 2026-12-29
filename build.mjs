import { execFileSync } from 'node:child_process';
import { cpSync, globSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { build } from 'esbuild';

const OUT_DIR = join('dist', 'ribbon-shell@arb');

rmSync(OUT_DIR, { recursive: true, force: true });
mkdirSync(OUT_DIR, { recursive: true });

// One output file per module: PaperWM's modules import each other cyclically
// and reassign exported bindings in enable()/disable(), so keep them as ESM.
await build({
  entryPoints: globSync('src/**/*.ts', { exclude: ['src/**/*.d.ts'] }),
  outdir: OUT_DIR,
  outbase: 'src',
  format: 'esm',
  target: 'es2022',
  logLevel: 'warning',
});

for (const file of ['metadata.json', 'stylesheet.css', 'LICENSE']) {
  cpSync(file, join(OUT_DIR, file));
}
// prefs.js loads the .ui files from the extension root.
cpSync('ui', OUT_DIR, { recursive: true });
for (const dir of ['resources', 'config', 'schemas']) {
  cpSync(dir, join(OUT_DIR, dir), {
    recursive: true,
    filter: (source) => !source.endsWith('gschemas.compiled'),
  });
}

execFileSync('glib-compile-schemas', [join(OUT_DIR, 'schemas')]);
