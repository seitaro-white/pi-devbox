// Verify Herdr's officially installed integration against pinned Pi, without a provider.
// This intentionally runs outside Herdr: the image-provided extension must
// be harmless for ordinary Pi sessions too. Interactive reporting is manual.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  createAgentSession,
  createEventBus,
  DefaultResourceLoader,
  SessionManager,
} from "/opt/pi/node_modules/@earendil-works/pi-coding-agent/dist/index.js";

assert.equal(process.env.HERDR_ENV, undefined);
const agentDir = join(homedir(), ".pi", "agent");
const extension = join(agentDir, "extensions/herdr-agent-state.ts");
const bridge = join(agentDir, "extensions/herdr-question-state.ts");
assert(existsSync(extension));
assert.equal(existsSync(bridge), false);
const eventBus = createEventBus();
const reports = [];
eventBus.on("herdr:blocked", (report) => reports.push(report));
const loader = new DefaultResourceLoader({ cwd: "/workspace", agentDir, eventBus });
await loader.reload();
assert.deepEqual(loader.getExtensions().errors, []);
// Image-owned global skills remain visible with fresh and reused state directories.
for (const name of ["hunk-review", "herdr"]) {
  assert.equal(loader.getSkills().skills.filter((skill) => skill.name === name).length, 1, name);
}
const loadedExtensions = loader.getExtensions().extensions;
assert.equal(loadedExtensions.filter((item) => item.resolvedPath === extension).length, 1);
assert.equal(existsSync("/opt/pi/node_modules/@muzi3/herdr-agent-state"), false);
const { session } = await createAgentSession({
  resourceLoader: loader,
  sessionManager: SessionManager.inMemory(),
});
try {
  const errors = [];
  await session.bindExtensions({ onError: (error) => errors.push(error) });
  const questionnaireTool = loadedExtensions.flatMap((item) => [...item.tools.values()])
    .find((tool) => tool.definition.name === "ask_user_question").definition;
  const questionnaireResult = await questionnaireTool.execute("smoke-question", {
    questions: [{
      question: "Continue?",
      header: "Smoke",
      options: [{ label: "Yes" }, { label: "No" }],
    }],
  }, undefined, undefined, {
    hasUI: true,
    mode: "rpc",
    ui: {
      select: async () => {
        assert.deepEqual(reports, [{ active: true, label: "Waiting for your answer" }]);
        return undefined; // Cancel the native dialog without a model or terminal.
      },
      input: async () => assert.fail("cancelled questionnaire must not request text"),
    },
  });
  assert.equal(questionnaireResult.details.cancelled, true);
  assert.deepEqual(reports, [
    { active: true, label: "Waiting for your answer" },
    { active: false, label: undefined },
  ]);
  await session.extensionRunner.emit({ type: "session_shutdown", reason: "quit" });
  assert.deepEqual(errors, []);
} finally {
  session.dispose();
}
console.log("PASS: Herdr Pi extension loads and exits outside Herdr, without a model call.");
