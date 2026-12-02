import { defineConfig } from "vitest/config";

/**
 * Test unitari puri su Hono (app.request con binding Env finto), senza
 * runtime Workers/Miniflare. Non verifica il comportamento reale di D1/R2/
 * Queue: per quello serve `wrangler dev --local` e, in una fase successiva,
 * `@cloudflare/vitest-plugin` con migrazioni D1 applicate (vedi
 * references/deploy-debug-testing.md della skill cloudflare-development).
 */
export default defineConfig({
  test: {
    environment: "node",
    include: ["test/**/*.test.ts"],
  },
});
