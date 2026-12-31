import { test } from "node:test";
import assert from "node:assert/strict";
import { access, mkdir, mkdtemp, readFile } from "node:fs/promises";
import { resolve, join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { cleanEnvironment, runWindows } from "../../src/modules/software-factory/process";
import { checkWindowsScope, runIsolatedCommand } from "../../src/modules/software-factory/cli";

test("native supervisor preserves argv and stdin while stripping inherited credentials", { skip: process.platform !== "win32", timeout: 25_000 }, async () => {
  await mkdir(resolve(".local"), { recursive: true });
  const control = await mkdtemp(resolve(".local", "factory-native-"));
  const oldKey = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = "OPC_TEST_DO_NOT_INHERIT";
  const message = "带空格的 \"字串\" 和 \\";
  let out = "", err = "";
  try {
    const result = await runWindows({
      exe: process.execPath, cwd: control, control, env: cleanEnvironment(control),
      args: ["-e", "process.stdin.once('data', (b) => console.log(JSON.stringify([process.argv[1], b.toString(), process.env.OPENAI_API_KEY])))", message],
      input: "中文输入\r\n", timeout: 12_000, signal: new AbortController().signal,
      output: (stream, data) => { if (stream === "stdout") out += data.toString(); else err += data.toString(); },
    });
    assert.deepEqual(result, { reason: "exit", verified: true, started: true, code: 0, limited: false }, err);
    assert.deepEqual(JSON.parse(out.trim()), [message, "中文输入\r\n", null]);
  } finally {
    if (oldKey === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = oldKey;
  }
});

test("native interruption drains child and grandchild before returning a receipt", { skip: process.platform !== "win32", timeout: 25_000 }, async () => {
  const control = await mkdtemp(resolve(".local", "factory-stop-"));
  const started = join(control, "descendant-started");
  const late = join(control, "late");
  const descendant = `const fs=require('node:fs'); fs.writeFileSync(${JSON.stringify(started)}, String(process.pid)); setTimeout(()=>fs.writeFileSync(${JSON.stringify(late)},'escaped'),1300);`;
  const child = `require('node:child_process').spawn(process.execPath,['-e',${JSON.stringify(descendant)}],{stdio:'ignore',windowsHide:true}); setInterval(()=>{},1000);`;
  const abort = new AbortController();
  let err = "";
  const completion = runWindows({ exe: process.execPath, cwd: control, control, env: cleanEnvironment(control),
    args: ["-e", child], signal: abort.signal, timeout: 12_000, output: (stream, data) => { if (stream === "stderr") err += data.toString(); } });
  await Promise.race([completion, (async () => {
    while (!abort.signal.aborted && !await access(started).then(() => true, () => false)) await wait(30);
    abort.abort();
  })()]);
  abort.abort();
  const result = await completion;
  assert.deepEqual(result, { reason: "stopped", verified: true, started: true, code: 125, limited: false }, err);
  const pid = Number(await readFile(started, "utf8"));
  assert.throws(() => process.kill(pid, 0), { code: "ESRCH" });
  await assert.rejects(access(late), { code: "ENOENT" });
});

const installedCli = process.env.OPC_FACTORY_VERIFY_CLI_EXE;
async function nativeWorkspace() {
  const root = await mkdtemp(resolve(".local", "factory-cli-probe-"));
  const workspace = { root, control: join(root, "control"), scratch: join(root, "scratch"), work: join(root, "work"), admin: join(root, "git") };
  const home = join(root, "empty-codex-home");
  for (const folder of [home, workspace.control, workspace.scratch, workspace.work]) await mkdir(folder);
  return { workspace, home };
}
test("the installed Codex can enforce writable coding and read-only test scopes without a login", {
  skip: !installedCli || process.platform !== "win32", timeout: 50_000,
}, async () => {
  const { workspace, home } = await nativeWorkspace();
  const signal = new AbortController().signal;
  let diagnostic = "";
  for (const readOnly of [false, true]) {
    const result = await checkWindowsScope(installedCli!, workspace, workspace.work, readOnly, home, signal, (value) => { diagnostic = value; });
    assert.equal(result, null, `${readOnly ? "tests" : "coding"}: ${diagnostic}`);
  }
});

test("interrupting the installed Codex sandbox stops its descendant before it can make any further changes", {
  skip: !installedCli || process.platform !== "win32", timeout: 25_000,
}, async () => {
  const { workspace, home } = await nativeWorkspace();
  const entered = join(workspace.work, "entered.txt");
  const late = join(workspace.work, "late.txt");
  const child = `const fs=require('node:fs'); fs.writeFileSync('entered.txt','ready'); setTimeout(()=>fs.writeFileSync('late.txt','continued'),1600);`;
  const code = `require('node:child_process').spawn(process.execPath,['-e',${JSON.stringify(child)}],{stdio:'inherit',windowsHide:true}); setInterval(()=>{},1000);`;
  const abort = new AbortController();
  const done = new AbortController();
  let output = "";
  const completion = runIsolatedCommand(installedCli!, workspace, workspace.work, false, home, [process.execPath, "-e", code], {
    signal: abort.signal, timeout: 10_000,
    output: (_stream, data) => { output += data.toString(); },
  });
  await Promise.race([completion, (async () => {
    while (!done.signal.aborted && !await access(entered).then(() => true, () => false)) await wait(30);
    if (!done.signal.aborted) abort.abort();
  })()]);
  done.abort();
  const result = await completion;
  assert.equal(await readFile(entered, "utf8"), "ready", output);
  assert.deepEqual(result, { reason: "stopped", verified: true, started: true, code: 125, limited: false }, output);
  await wait(1700);
  await assert.rejects(access(late), { code: "ENOENT" });
});
