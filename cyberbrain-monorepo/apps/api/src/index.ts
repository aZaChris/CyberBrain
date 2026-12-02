import { Hono } from "hono";
import { health } from "./routes/health";
import { search } from "./routes/search";
import { assistant } from "./routes/assistant";
import type { Env } from "./types";

export const app = new Hono<{ Bindings: Env }>();

app.route("/api/health", health);
app.route("/api/search", search);
app.route("/api/assistant", assistant);

app.notFound((c) => c.json({ error: "not_found" }, 404));
app.onError((err, c) => {
  console.error(
    JSON.stringify({ level: "error", msg: err.message, path: c.req.path }),
  );
  return c.json({ error: "internal_error" }, 500); // nessuno stack trace al client
});

export default {
  fetch: app.fetch,
} satisfies ExportedHandler<Env>;
