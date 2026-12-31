import { readFile, writeFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";

export async function ensureAuthSecret() {
  const content = await readFile(".env", "utf8");
  const existing = content.match(/^AUTH_SECRET\s*=([^\r\n]*)/m);
  const value = existing?.[1].trim().replace(/^["']|["']$/g, "");
  if (!value || value.startsWith("replace-")) {
    const line = `AUTH_SECRET=${randomBytes(48).toString("hex")}`;
    await writeFile(".env", existing ? content.replace(existing[0], line) : `${content}\n${line}\n`, { mode: 0o600 });
    console.info("Generated AUTH_SECRET in ignored .env. Existing configuration was preserved.");
  }
}
