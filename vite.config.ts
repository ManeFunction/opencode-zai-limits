// Builds the desktop part (src/gui.tsx) into one CommonJS file, dist/gui-experimental.cjs,
// which the ./gui-experimental export of package.json points at. OpenCode Desktop loads
// that file in every window and in its main process, and supplies solid-js, effect and
// @opencode/plugin/gui itself: they stay external.
//
// The same build as the `gui()` preset of @opencode/plugin/gui/vite (SDK 2.5.1), written
// out here so the SDK, and the 16 audit advisories of its dependency tree, stay out of the
// development install.
import { isBuiltin } from 'node:module'
import { defineConfig } from 'vite'
import solid from 'vite-plugin-solid'

/**
 * The modules the app provides to a plugin's GUI, each its own instance: a bundled copy
 * would not share it. From `pluginSharedModules` and `pluginWindowModules` of the SDK.
 */
const PROVIDED = new Set([
  'effect',
  '@opencode/plugin/gui',
  '@opencode/plugin/gui/main',
  '@opencode/plugin/rpc',
  '@opencode/schema/rpc',
  '@opencode/client',
  '@opencode/client/effect',
  'solid-js',
  'solid-js/web',
  'solid-js/store',
  '@opencode/plugin/gui/file',
  '@opencode/plugin/gui/review',
  '@opencode/plugin/gui/browser',
  '@opencode/client/solid'
])

export default defineConfig({
  plugins: [
    solid(),
    {
      name: 'opencode-gui',
      enforce: 'pre',
      resolveId(source) {
        if (PROVIDED.has(source) || source === 'electron' || isBuiltin(source)) return { id: source, external: true }
        // Another module of Effect, Solid or OpenCode would be bundled as a second copy: fail instead.
        if (/^(effect|solid-js|@opencode)\//.test(source)) {
          this.error(`${source} is not a module the OpenCode app provides to plugin GUIs: ${[...PROVIDED].join(', ')}`)
        }
      }
    }
  ],
  build: {
    outDir: 'dist',
    emptyOutDir: false,
    lib: {
      entry: 'src/gui.tsx',
      formats: ['cjs'],
      fileName: () => 'gui-experimental.cjs'
    },
    // The app loads no second chunk.
    rollupOptions: { output: { exports: 'named', inlineDynamicImports: true } }
  }
})
