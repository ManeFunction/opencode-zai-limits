// Builds the desktop part (src/gui.tsx) into one CommonJS file, dist/gui-experimental.cjs,
// which the ./gui-experimental export of package.json points at. OpenCode Desktop loads
// that file in every window and in its main process, and supplies solid-js, effect and
// @opencode/plugin/gui itself: the preset keeps them external.
import { defineConfig } from 'vite'
import { gui } from '@opencode/plugin/gui/vite'

export default defineConfig({ plugins: [gui()] })
