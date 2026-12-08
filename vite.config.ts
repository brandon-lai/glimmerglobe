import { readFileSync } from "node:fs"
import path from "node:path"
import { defineConfig, type Plugin } from "vite"

const here = (p: string) => path.resolve(import.meta.dirname, p)

// The boot script and the page CSS are inlined so the first light moves and
// the controls are styled before any request beyond the HTML completes.
function inlineBoot(): Plugin {
  return {
    name: "inline-boot",
    transformIndexHtml(html) {
      const boot = readFileSync(here("src/boot.js"), "utf8")
      const css = readFileSync(here("src/style.css"), "utf8")
      return html
        .replace("<!--boot-->", () => `<script>${boot}</script>`)
        .replace("<!--style-->", () => `<style>${css}</style>`)
    },
  }
}

export default defineConfig({
  plugins: [inlineBoot()],
  server: { port: 5210, strictPort: true },
  preview: { port: 5211, strictPort: true },
  build: {
    target: "es2022",
    assetsInlineLimit: 0,
    rollupOptions: {
      input: { main: here("index.html"), notFound: here("404.html") },
    },
  },
})
