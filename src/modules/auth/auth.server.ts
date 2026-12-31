import "server-only";
import { getDatabase } from "../../lib/db.server";
import { parseAuthConfig } from "./config";
import { createAuth } from "./auth";

let instance: ReturnType<typeof createAuth> | undefined;
export function getAuth() {
  return instance ??= createAuth(getDatabase(), parseAuthConfig(process.env));
}
