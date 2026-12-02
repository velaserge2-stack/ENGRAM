import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string };

const SDK_RE = /node_modules[\\/](ai|@ai-sdk|zod|eventsource-parser|@standard-schema|@vercel|@workflow)[\\/]/;
// Mermaid (notas): su paquete y lo que solo él usa se descargan al primer diagrama y el SW los guarda entonces
const MERMAID_RE = /node_modules[\\/](mermaid|@mermaid-js|dagre-d3-es|d3|d3-[\w-]+|cytoscape[\w-]*|elkjs|khroma|stylis|roughjs|chevrotain[\w-]*|@chevrotain|langium|katex|@iconify|@upsetjs|es-toolkit|ts-dedent|lodash-es|dayjs|marked|delaunator|robust-predicates|internmap|layout-base|cose-base|vscode-[\w-]+|@braintree|uuid|points-on-curve|points-on-path|path-data-parser|hachure-fill|roughjs)[\\/]/;

/**
 * Genera `sw.js` con la lista exacta del "app shell" y una versión derivada
 * de su contenido: cualquier cambio de código produce un SW nuevo → aviso de actualización.
 */
function serviceWorker(): Plugin {
  return {
    name: 'engrama-sw',
    apply: 'build',
    generateBundle(_, bundle) {
      const files = Object.keys(bundle).filter((f) => !f.endsWith('.map'));
      // Asistente: los chunks del SDK se descargan al primer uso (el SW los guarda entonces), no en el precache
      const sdk = files.filter((f) => { const c = bundle[f]!; return c.type === 'chunk' && c.moduleIds.some((m) => SDK_RE.test(m)); });
      const mm = process.env.MMOFF ? [] : files.filter((f) => { const c = bundle[f]!; return c.type === 'chunk' && c.moduleIds.some((m) => MERMAID_RE.test(m)) && c.moduleIds.every((m) => MERMAID_RE.test(m) || /\\0|commonjsHelpers|vite[\\/]preload/.test(m)); });
      const publicFiles = ['manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png', 'icons/apple-touch-icon.png', 'icons/favicon-32.png', 'icons/favicon-16.png', 'brand/logo-256.png', 'brand/logo-64.png', 'brand/logo-mark.png'];
      const assets = ['./', ...files.filter((f) => !sdk.includes(f) && !mm.includes(f)), ...publicFiles].map((f) => (f === './' ? f : './' + f));
      const hash = createHash('sha256');
      for (const f of files) {
        const c = bundle[f]!;
        hash.update(f);
        hash.update(c.type === 'chunk' ? c.code : typeof c.source === 'string' ? c.source : Buffer.from(c.source));
      }
      // los archivos de public/ (íconos, logo) también cuentan: un ícono nuevo = versión nueva del SW
      for (const f of publicFiles) hash.update(readFileSync(new URL(`./public/${f}`, import.meta.url)));
      const version = `${pkg.version}-${hash.digest('hex').slice(0, 10)}`;
      const src = readFileSync(new URL('./src/sw.js', import.meta.url), 'utf8')
        .replace('__VERSION__', version)
        .replace('__ASSETS__', JSON.stringify(assets));
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: src });
    },
  };
}

export default defineConfig({
  // Rutas relativas: funciona en una subcarpeta (GitHub Pages) sin reconfigurar
  base: './',
  // ENGRAMA_PROD=1 (build de lanzamiento): sin #/design ni ?perf. Sin ella (e2e, dev) siguen activos.
  define: { __APP_VERSION__: JSON.stringify(pkg.version), __DEBUG_ROUTES__: String(process.env.ENGRAMA_PROD !== '1') },
  // Vite 8 (rolldown/oxc) ignora `esbuild.*`: se usa el minificador de oxc (abajo). `dropConsole` es booleano: quita TODA `console.*`, warn/error incluidos.
  worker: { format: 'es' },
  build: {
    target: 'safari15',
    sourcemap: false,
    // nombres ASCII: los ejemplos tienen acentos y espacios
    rollupOptions: { output: { chunkFileNames: 'assets/c-[hash].js', ...(process.env.ENGRAMA_PROD === '1' ? { minify: { compress: { dropConsole: true, dropDebugger: true } } } : {}) } },
  },
  plugins: [serviceWorker()],
  test: { include: ['tests/**/*.test.ts'], environment: 'node', setupFiles: ['tests/setup-i18n.ts'] },
} as never);
