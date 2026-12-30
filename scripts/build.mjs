import { build } from "esbuild"
import { build as web } from "vite"
import react from "@vitejs/plugin-react"
import tailwind from "@tailwindcss/vite"
import { rm, copyFile, chmod } from "node:fs/promises"
await rm("dist", { recursive: true, force: true })
await build({
  entryPoints: ["src/cli.ts", "src/server.ts", "src/tui.ts", "src/rpc.ts"],
  bundle: true,
  format: "esm",
  platform: "node",
  target: "node22",
  packages: "external",
  outdir: "dist",
})
await chmod("dist/cli.js", 0o755)
await web({
  root: "src/web",
  plugins: [react(), tailwind()],
  build: {
    outDir: "../../dist/web",
    emptyOutDir: true,
    rollupOptions: {
      output: {
        manualChunks: {
          controls: ["@radix-ui/react-select", "@radix-ui/react-tooltip", "@base-ui/react/combobox"],
        },
      },
    },
  },
})
await copyFile("src/web/fonts/OFL.txt", "dist/web/OFL.txt")
