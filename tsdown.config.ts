import { defineConfig } from 'tsdown'

export default defineConfig({
  entry: ['src/index.ts', 'src/config.ts', 'src/text.ts'],
  dts: true,
  format: 'esm',
  // Self-contained transpile only: no project references or type checking, so
  // a git install's `prepare` script works outside this checkout (the same
  // policy as the upstream turtle-ui bundle example).
  target: 'node20',
  outDir: 'lib',
  // Stable artifact names (lib/index.js + lib/index.d.ts) so package.json
  // exports can reference them without content hashes.
  hash: false,
})
