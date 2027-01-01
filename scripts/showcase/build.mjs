import { createRequire } from "node:module";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { createHash } from "node:crypto";

// Use the esbuild installation locked with tsx, even under strict pnpm layouts.
const require = createRequire(import.meta.url);
const { build } = createRequire(require.resolve("tsx"))("esbuild");
const entry = resolve("scripts/showcase");
const target = resolve("dist", "OPC Pilot 演示.html");
const options = {
  bundle: true, minify: true, write: false, target: "es2022", charset: "utf8", legalComments: "inline",
};
const result = await build({
  ...options, entryPoints: [resolve(entry, "main.tsx")], platform: "browser",
  format: "iife", metafile: true, jsx: "automatic",
  alias: { "@/components/operations/platform": resolve(entry, "portable.tsx") },
  define: { "process.env.NODE_ENV": '"production"' },
});
for (const path of Object.keys(result.metafile.inputs)) {
  if (/\b(?:better-auth|@prisma|@next|next\/dist|@embedded-postgres)\b|src\/(?:generated|worker|providers|modules\/auth|lib\/database)/.test(path)) {
    throw new Error("Unexpected server dependency in demo: " + path);
  }
}
const css = await build({ ...options, entryPoints: [resolve(entry, "standalone.css")] });
const style = css.outputFiles[0].text;
const script = result.outputFiles[0].text.replace(/<\/script/gi, "<\\/script");
const digest = createHash("sha256").update(script).digest("base64");
const csp = "default-src 'none'; script-src 'sha256-" + digest + "'; style-src 'unsafe-inline'; img-src data: blob:; connect-src 'none'; form-action 'none'; base-uri 'none'; object-src 'none'";
const icon = Buffer.from(await readFile("src/app/icon.svg")).toString("base64");
const licenses = await Promise.all(["react", "react-dom", "scheduler", "lucide-react", "zod", "tailwindcss"].map(async (name) => {
  const root = name === "scheduler" ? createRequire(require.resolve("react-dom/client")) : require;
  const dir = resolve(root.resolve(name + "/package.json"), "..");
  const license = await readFile(resolve(dir, "LICENSE"), "utf8").catch(() => readFile(resolve(dir, "LICENSE.txt"), "utf8"));
  return name + "\n" + license;
}));
const html = `<!doctype html>
<html lang="zh-CN"><head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex">
<title>OPC Pilot · 一人公司经营演示</title>
<link rel="icon" type="image/svg+xml" href="data:image/svg+xml;base64,${icon}">
<style>${style}</style></head>
<body><main id="pilot" style="display:contents" role="presentation"><p>请使用新版 Chrome 或 Edge 打开此文件并启用 JavaScript。</p></main><script>${script}</script>
<!-- Third-party licenses
${licenses.join("\n\n").replaceAll("--", "—")}
--></body></html>`;
await mkdir(resolve("dist"), { recursive: true });
await writeFile(target, html);
console.log("Built offline demo · " + Buffer.byteLength(html) + " bytes · " + target);
