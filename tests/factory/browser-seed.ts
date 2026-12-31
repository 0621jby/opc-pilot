import { randomUUID } from "node:crypto";
import { createDatabase } from "../../src/lib/database";
import { createAuth } from "../../src/modules/auth/auth";
import { parseAuthConfig } from "../../src/modules/auth/config";
import { registerAgents } from "../../src/modules/agents/registry";
import { approvedPlan, sourceFixture } from "./fixtures";

const url = process.env.TEST_DATABASE_URL;
if (!url || !/^\/opc_factory_test_[a-f0-9]{32}$/.test(new URL(url).pathname)) throw new Error("Use the isolated Factory test runner.");
const db = createDatabase(url);
try {
  await db.$transaction(registerAgents);
  const email = randomUUID() + "@opc.invalid";
  const password = "Factory-QA-" + randomUUID();
  const auth = createAuth(db, parseAuthConfig(process.env));
  const session = await auth.api.signUpEmail({ body: { name: "代码验收用户", email, password } });
  if (process.argv.includes("--tryout")) {
    process.stdout.write(JSON.stringify({ userId: session.user.id, email, password, repositories: "[]" }));
  } else {
    const { projectId } = await approvedPlan(db, session.user.id);
    const { repository } = await sourceFixture(projectId);
    process.stdout.write(JSON.stringify({ projectId, email, password, repositories: JSON.stringify([repository]) }));
  }
} finally { await db.$disconnect(); }
