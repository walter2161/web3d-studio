import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react-swc";
import path from "path";

export default defineConfig({
  plugins: [react()],
  resolve: { alias: { "@": path.resolve(__dirname, "./src") } },
  test: {
    environment: "jsdom",
    globals: true,
    include: ["src/**/*.{test,spec}.{ts,tsx}"],
    setupFiles: ["./src/test/setup.ts"],
    testTimeout: 60000,
    poolOptions: { forks: { minForks: 1, maxForks: 2 } },
    server: { deps: { inline: ["three-bvh-csg", "three-mesh-bvh"] } },
  },
});
