import assert from "node:assert/strict";
import { mkdir, mkdtemp } from "node:fs/promises";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { saveLocalBinding } from "../../scripts/factory/local-binding";
import { canRun, factoryConfig } from "../../src/modules/software-factory/config";
import { inspectBinding } from "../../src/modules/software-factory/workspace";
import { sourceFixture } from "./fixtures";

test("local operator authorizations apply only to the specific owner, project and checkout", async () => {
  const directory = resolve(".local");
  await mkdir(directory, { recursive: true });
  const file = join(await mkdtemp(join(directory, "bindings-test-")), "repositories.json");
  const repository = { id: "sample", projectId: "project", path: directory, testEntry: "test.mjs", name: "sample" };
  const otherRepository = { ...repository, id: "other" };
  const env = { ...process.env, OPC_FACTORY_MODE: "codex", OPC_WORKBENCH_BINDINGS_FILE: file,
    OPC_FACTORY_CODEX_EXE: process.execPath, OPC_FACTORY_CODEX_HOME: directory, OPC_FACTORY_CODEX_VERSION: "1.0.0",
    OPC_FACTORY_CODEX_USER_IDS: "", OPC_FACTORY_REPOSITORIES: JSON.stringify([otherRepository]) };
  assert.equal(canRun(factoryConfig(env), "owner", "codex", repository.projectId, repository.id), false);
  await saveLocalBinding(file, { ownerId: "owner", repository });
  await saveLocalBinding(file, { ownerId: "owner", repository });
  const config = factoryConfig(env);
  assert.equal(config.repositories.length, 2);
  assert.equal(canRun(config, "owner", "codex", repository.projectId, repository.id), process.platform === "win32");
  assert.equal(canRun(config, "someone-else", "codex", repository.projectId, repository.id), false);
  assert.equal(canRun(config, "owner", "codex", "another-project", repository.id), false);
  assert.equal(canRun(config, "owner", "codex", repository.projectId, otherRepository.id), false);
  await assert.rejects(saveLocalBinding(file, { ownerId: "someone-else", repository }), { code: "BINDING_CONFLICT" });
});

test("binding checks the test entry in the committed snapshot", async () => {
  const { repository, runtime } = await sourceFixture();
  const snapshot = await inspectBinding(repository, runtime);
  assert.match(snapshot.commit, /^[0-9a-f]{40}$/);
  await assert.rejects(inspectBinding({ ...repository, testEntry: "test/not-committed.mjs" }, runtime), { code: "TEST_ENTRY_MISSING" });
});
