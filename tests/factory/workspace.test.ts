import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { JsonLines } from "../../src/modules/software-factory/cli";
import { assertTestSnapshot, freezeCandidate, git, inspectRepository, makeTestSnapshot, openWorkspace, prepareWorkspace, validRepoPath } from "../../src/modules/software-factory/workspace";
import type { ExecutionEvent } from "../../src/modules/software-factory/provider";
import { sourceFixture } from "./fixtures";

test("reads exactly the selected commit, leaves source changes alone, and freezes independently verifiable test bytes", async () => {
  const { repository, runtime } = await sourceFixture();
  const original = await inspectRepository(repository, runtime);
  await writeFile(join(repository.path, "value.mjs"), "// 用户自己的未提交改动\n");
  const status = await git(["-C", repository.path, "status", "--porcelain"]);
  const work = await openWorkspace(runtime, randomUUID(), true);
  await prepareWorkspace(work, repository, runtime, original.commit, original.tree);
  assert.equal(await readFile(join(work.work, "value.mjs"), "utf8"), "export const value = 1;\n");
  await assert.rejects(readFile(join(work.work, ".git"), "utf8"), { code: "ENOENT" });
  assert.match(await readFile(join(work.admin, "HEAD"), "utf8"), /^ref: refs\/heads\//);
  await writeFile(join(work.work, "value.mjs"), "export const value = 2;\n");
  await writeFile(join(work.work, "new.mjs"), "// new\n");
  const version = await freezeCandidate(work, original.tree);
  assert.deepEqual(version.files, [{ status: "A", path: "new.mjs" }, { status: "M", path: "value.mjs" }]);
  assert.match(version.patch, /-export const value = 1;\n\+export const value = 2;/);
  await git(["-C", repository.path, "apply", "--stat", "-"], version.patch);
  assert.deepEqual(await git(["-C", repository.path, "status", "--porcelain"]), status);
  assert.equal((await inspectRepository(repository, runtime)).commit, original.commit);
  assert.match(await readFile(join(repository.path, "value.mjs"), "utf8"), /用户自己的未提交改动/);
  const snapshot = await makeTestSnapshot(work, version.tree, randomUUID(), repository.testEntry);
  await writeFile(join(work.work, "value.mjs"), "export const value = -1;\n");
  await assertTestSnapshot(work, snapshot, version.tree);
  assert.equal(await readFile(join(snapshot, "value.mjs"), "utf8"), "export const value = 2;\n");
  await writeFile(join(snapshot, "value.mjs"), "export const value = 3;\n");
  await assert.rejects(assertTestSnapshot(work, snapshot, version.tree), { code: "UNSAFE_REPOSITORY" });
});

test("denies repository overlap, Git object alternates, device names and traversal", async () => {
  for (const path of ["../other", "src\\git", "src/CON.txt", "src/a.", ".codex/config.toml", "nested/.git", "git~1/config", ".env", "credentials/test.pem"]) {
    assert.equal(validRepoPath(path), false, path);
  }
  assert.equal(validRepoPath("src/中文.mjs"), true);
  assert.equal(validRepoPath(".env.example"), true);
  const { repository, runtime } = await sourceFixture();
  await assert.rejects(inspectRepository(repository, join(repository.path, "runtime")), { code: "UNSAFE_REPOSITORY" });
  const info = join(repository.path, ".git", "objects", "info");
  await mkdir(info, { recursive: true });
  await writeFile(join(info, "alternates"), "synthetic-only\n");
  await assert.rejects(inspectRepository(repository, runtime), { code: "UNSAFE_REPOSITORY" });
});

test("JSONL captures the explicit session and terminal state across UTF-8 chunks and rejects a different resumed session", () => {
  const events: ExecutionEvent[] = [];
  const id = randomUUID();
  const parser = new JsonLines((event) => events.push(event), id);
  const data = Buffer.from([
    JSON.stringify({ type: "thread.started", thread_id: id }),
    JSON.stringify({ type: "item.completed", item: { type: "agent_message", text: "修改完成。" } }),
    JSON.stringify({ type: "turn.completed" }),
  ].join("\r\n"));
  for (const byte of data) parser.feed(Buffer.from([byte]));
  parser.end();
  assert.equal(parser.invalid, false);
  assert.equal(parser.completed, true);
  assert.equal(events[0]?.sessionId, id);
  assert.equal(events[1]?.message, "修改完成。");
  const wrong = new JsonLines(() => assert.fail("wrong session"), id);
  wrong.feed(Buffer.from(JSON.stringify({ type: "thread.started", thread_id: randomUUID() }) + "\n"));
  assert.equal(wrong.invalid, true);
  assert.equal(wrong.lastSession, undefined);
});
