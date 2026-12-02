import { drizzle } from "drizzle-orm/d1";
import type { Env } from "../types";

/** Factory del client Drizzle sul binding D1 della richiesta corrente. */
export function getDb(env: Env) {
  return drizzle(env.DB);
}
