import { defineConfig } from "vitest/config";

export default defineConfig({
    test: {
        include: ["src/*/src/**/*.{test,spec}.{js,ts}", "src/wyrm-hunt/**/*.test.js", "scripts/**/*.test.mjs"],
        environment: "node",
    },
});
