import mdx from "@astrojs/mdx";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "astro/config";

export default defineConfig({
  site: "https://jonlu.ca",
  outDir: "./out",
  prefetch: {
    prefetchAll: true,
    defaultStrategy: "hover",
  },
  build: {
    format: "file",
    // Avoid an extra render-blocking request on first visits.
    // MDX stylesheet imports still keep article-specific CSS on its own page.
    inlineStylesheets: "always",
  },
  integrations: [mdx()],
  vite: {
    plugins: [tailwindcss()],
    server: {
      watch: {
        ignored: ["**/out/**"],
      },
    },
  },
});
