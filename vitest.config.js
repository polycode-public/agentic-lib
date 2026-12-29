import { defineConfig } from "vitest/config";
import { resolve } from "path";

// Alias @actions/core so vi.mock("@actions/core") intercepts the root node_modules
// resolution. Without this, the real @actions/core outputs ::warning:: annotations.
const actionsCorePath = resolve("node_modules/@actions/core/lib/core.js");

export default defineConfig({
  resolve: {
    alias: {
      "@actions/core": actionsCorePath,
    },
  },
  test: {
    environment: "node",
    include: ["tests/**/*.test.js"],
    fileParallelism: true,
    isolate: true,
    // Some tests start npm and git, which take more than the 5 seconds of vitest on a busy machine.
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
