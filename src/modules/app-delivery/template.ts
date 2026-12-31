export const starterFiles: Record<string, string> = {
  "index.html": '<!doctype html>\n<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>新应用</title><link rel="stylesheet" href="./styles.css"></head><body><main id="app"><h1>正在创建你的应用</h1></main><script type="module" src="./app.js"></script></body></html>\n',
  "app.js": '// Implement the confirmed product specification here.\n',
  "styles.css": ':root{font-family:system-ui,sans-serif;color-scheme:light}body{margin:0;background:#f5f7fb;color:#172033}main{max-width:1000px;margin:auto;padding:32px}button,input{font:inherit}button{cursor:pointer}:focus-visible{outline:3px solid #2563eb;outline-offset:3px}\n',
  "package.json": JSON.stringify({ name: "opc-local-web-app", private: true, type: "module", scripts: { start: "node server.mjs", build: "node --check app.js", test: "node --test test/smoke.test.mjs" } }, null, 2) + '\n',
  "test/smoke.test.mjs": `import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
test('Web entry uses local assets and a responsive viewport',()=>{
 const html=readFileSync('index.html','utf8');
 assert.match(html, /name=["']viewport["']/);
 assert.match(html, /app\\.js/); assert.match(html, /styles\\.css/);
 assert.ok(readFileSync('app.js','utf8').length>30);
});\n`,
  "server.mjs": `// Local static server. No dependencies or API credentials required.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, extname, relative } from 'node:path';
const root=resolve('.'); const port=Number(process.env.PORT||4173);
const types={'.html':'text/html','.css':'text/css','.js':'text/javascript','.svg':'image/svg+xml','.json':'application/json'};
createServer(async(req,res)=>{try{
 const name=decodeURIComponent(new URL(req.url,'http://localhost').pathname); const file=resolve(root,'.'+(name==='/'?'/index.html':name));
 if(relative(root,file).startsWith('..')||!types[extname(file)]||!['GET','HEAD'].includes(req.method))throw Error();
 res.setHeader('Content-Type',types[extname(file)]+'; charset=utf-8');res.setHeader('X-Content-Type-Options','nosniff');
 res.end(req.method==='HEAD'?'':await readFile(file));
}catch{res.writeHead(404);res.end('Not found');}}).listen(port,'127.0.0.1',()=>console.log('Open http://127.0.0.1:'+port));\n`,
  "README.md": '# 本地 Web 应用\n\n需要 Node.js 24，无需安装依赖。\n\n1. 在本目录运行 `node server.mjs`。\n2. 打开 http://127.0.0.1:4173 。\n3. 使用 Ctrl+C 停止。\n\n构建检查 `node --check app.js`。自动测试 `node --test test/smoke.test.mjs`。\n业务验收由 OPC Pilot 对冻结版本独立运行。数据存储在当前浏览器的 localStorage，请勿把它用作重要数据的唯一备份。\n',
};
export const developmentRules = `Build the confirmed app using vanilla HTML/CSS/JavaScript modules and localStorage. No dependencies, network, backend, payment, credentials or deployment. Modify index.html, app.js, styles.css and optional local assets/modules. Keep server.mjs, package.json and test/smoke.test.mjs unchanged. Use accessible labels, responsive layout, empty/error states and data-testid attributes required by the acceptance checklist. Do not weaken or work around acceptance checks. Implement real behavior and persist data. All asset URLs must be relative (./app.js etc). No inline scripts, eval, CDN, external fonts or APIs. OPC runs the build and independent real-browser acceptance after you finish.`;
