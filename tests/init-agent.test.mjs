import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, it } from "node:test";
import { agentState } from "./helpers/agent-state.mjs";
import { readJson, root, temporaryDirectory } from "./helpers/files.mjs";

const defaults = readJson(
  join(root, "container/defaults/settings.json"),
).packages;
const freshSettings = {
  packages: defaults,
  markdown: { showLinkUrls: true },
  subagents: { disableBuiltins: true },
};
const bundledSkills = "/opt/pi/node_modules/personal-skills";

function skillsCheckout(t) {
  const checkout = temporaryDirectory(t, "pi-box-skills-");
  writeFileSync(join(checkout, "package.json"), '{"name":"personal-skills"}');
  return checkout;
}

const operatorPackage = {
  source: "npm:operator-package@1.0.0",
  extensions: [],
};
const policyFiles = [
  "web-search.json",
  "extensions/subagent/config.json",
  "extensions/operator-extension/config.json",
  "pi-lsp.json",
];

/** Seed personal settings, policy and synthetic secrets that startup must retain. */
function seedOperatorState(state) {
  state.writeJson("settings.json", {
    defaultModel: "operator-model",
    packages: [operatorPackage],
    subagents: { disableBuiltins: false },
  });
  state.write("auth.json", "SYNTHETIC_AUTH_CANARY");
  state.write("history-canary", "SYNTHETIC_HISTORY_CANARY");
  for (const file of policyFiles) {
    state.writeJson(file, { operator: "preserve" });
  }
}

/** Verify startup has not changed the operator-owned state seeded above. */
function assertOperatorState(state) {
  assert.equal(state.json("settings.json").defaultModel, "operator-model");
  assert.deepEqual(state.json("settings.json").subagents, {
    disableBuiltins: false,
  });
  assert.equal(state.read("auth.json"), "SYNTHETIC_AUTH_CANARY");
  assert.equal(state.read("history-canary"), "SYNTHETIC_HISTORY_CANARY");
  for (const file of policyFiles) {
    assert.deepEqual(state.json(file), { operator: "preserve" });
  }
}

describe("agent initialization", () => {
  it("seeds private settings from adjacent defaults in a fresh home without overrides", (t) => {
    const home = temporaryDirectory(t, "pi-box-home-");
    const env = { ...process.env, HOME: home };
    delete env.PI_CODING_AGENT_DIR;
    delete env.PI_BOX_DEFAULTS_DIR;
    delete env.PI_BOX_PERSONAL_SKILLS_DIR;
    execFileSync(process.execPath, [join(root, "container/init-agent.mjs")], { env });
    const path = (file) => join(home, ".pi", "agent", file);
    assert.deepEqual(readJson(path("settings.json")), freshSettings);
    assert.deepEqual(readJson(path("pi-box-packages.json")), { version: 1, packages: defaults });
    // pi-lsp.json is the only seeded policy file.
    assert.deepEqual(readJson(path("pi-lsp.json")), readJson(join(root, "container/defaults/pi-lsp.json")));
    for (const file of ["settings.json", "pi-box-packages.json", "pi-lsp.json"]) {
      assert.equal(statSync(path(file)).mode & 0o777, 0o600, file);
    }
    for (const file of ["auth.json", ...policyFiles.filter((file) => file !== "pi-lsp.json")]) {
      assert.equal(existsSync(path(file)), false, file);
    }
  });

  it("preserves an explicit opt-out from showing link URLs", (t) => {
    const state = agentState(t);
    state.writeJson("settings.json", { markdown: { showLinkUrls: false } });
    state.run();
    assert.equal(state.json("settings.json").markdown.showLinkUrls, false);
  });

  it("disables built-ins without replacing existing custom agent settings", (t) => {
    const state = agentState(t);
    state.writeJson("settings.json", { subagents: { agentScanDirs: ["custom"] } });
    state.run();
    assert.deepEqual(state.json("settings.json").subagents, {
      agentScanDirs: ["custom"],
      disableBuiltins: true,
    });
  });

  it("replaces the bundled skills on a fresh opt-in", (t) => {
    const state = agentState(t);
    const checkout = skillsCheckout(t);

    state.run(undefined, checkout);

    assert.deepEqual(state.json("settings.json").packages, [
      ...defaults.filter((source) => source !== bundledSkills), checkout,
    ]);
  });

  it("keeps one checkout registration and preserves its resource filters", (t) => {
    const state = agentState(t);
    const checkout = skillsCheckout(t);
    const relativeCheckout = relative(state.path(""), checkout);
    state.writeJson("settings.json", { packages: [
      bundledSkills, { source: relativeCheckout, prompts: [] }, checkout, operatorPackage,
    ] });

    state.run(undefined, checkout);
    state.run(undefined, checkout);

    assert.deepEqual(state.json("settings.json").packages, [
      operatorPackage, ...defaults.filter((source) => source !== bundledSkills),
      { source: checkout, prompts: [] },
    ]);
  });

  it("removes the previous checkout when switching paths or restoring the bundle", (t) => {
    const state = agentState(t);
    const first = skillsCheckout(t);
    const second = skillsCheckout(t);
    seedOperatorState(state);
    state.run(undefined, first);

    state.run(undefined, second);
    assert.deepEqual(state.json("settings.json").packages, [
      operatorPackage, ...defaults.filter((source) => source !== bundledSkills), second,
    ]);

    state.run();
    assert.deepEqual(state.json("settings.json").packages, [operatorPackage, ...defaults]);
    assertOperatorState(state);
    assert.equal(existsSync(join(second, "package.json")), true);
  });

  it("rejects a missing checkout without changing existing settings", (t) => {
    const state = agentState(t);
    state.run();
    const before = state.read("settings.json");

    assert.throws(() => state.run(undefined, state.path("missing")), /PI_BOX_PERSONAL_SKILLS_DIR/);
    assert.equal(state.read("settings.json"), before);
  });

  it("preserves operator state and resource filters without rewriting on repeated startup", (t) => {
    const state = agentState(t);
    seedOperatorState(state);
    const filteredPackages = defaults.map((source, index) =>
      index === 0 ? { source, prompts: [] } : source,
    );
    const settings = state.json("settings.json");
    settings.packages.push(...filteredPackages);
    state.writeJson("settings.json", settings);
    state.run();
    const files = ["settings.json", "pi-box-packages.json"];
    const before = files.map((file) => ({
      content: state.read(file),
      mtime: statSync(state.path(file)).mtimeMs,
    }));

    state.run();

    assertOperatorState(state);
    assert.deepEqual(state.json("settings.json").packages, [
      operatorPackage,
      ...filteredPackages,
    ]);
    files.forEach((file, index) => {
      assert.equal(state.read(file), before[index].content, file);
      assert.equal(
        statSync(state.path(file)).mtimeMs,
        before[index].mtime,
        file,
      );
    });
  });

  it("removes retired managed packages on upgrade but keeps unrelated image paths", (t) => {
    const state = agentState(t);
    const reporter = "/opt/pi/node_modules/@muzi3/herdr-agent-state";
    const dashboard = "/opt/pi/node_modules/pi-context";
    const unrelated = "/opt/pi/node_modules/operator-extension";
    state.writeJson("pi-box-packages.json", { version: 1, packages: [reporter, dashboard] });
    state.writeJson("settings.json", {
      packages: [
        reporter,
        { source: dashboard, extensions: ["src/context.ts"], skills: [] },
        unrelated,
        operatorPackage,
      ],
    });

    state.run();

    const packages = state.json("settings.json").packages;
    assert.deepEqual(packages, [unrelated, operatorPackage, ...defaults]);
    assert.ok(!packages.includes(reporter));
    assert.ok(packages.includes("/opt/pi/node_modules/pi-context-view"));
  });

  it("preserves unowned image paths when no ownership file exists", (t) => {
    const state = agentState(t);
    const packages = [
      { source: "/opt/pi/node_modules/operator-extension", prompts: [] },
      operatorPackage,
    ];
    state.writeJson("settings.json", { packages });
    const emptyDefaults = temporaryDirectory(t, "pi-box-defaults-");
    writeFileSync(join(emptyDefaults, "settings.json"), '{"packages":[]}');

    state.run(emptyDefaults);

    assert.deepEqual(state.json("settings.json").packages, packages);
    assert.deepEqual(state.json("pi-box-packages.json"), {
      version: 1,
      packages: [],
    });
  });

  for (const [file, content, error] of [
    ["settings.json", "{broken", /SyntaxError/],
    [
      "pi-box-packages.json",
      JSON.stringify({ version: 2, packages: [] }),
      /Invalid Pi Box package ownership file/,
    ],
  ]) {
    it(`refuses a broken ${file} without overwriting either file`, (t) => {
      const state = agentState(t);
      state.run();
      state.write(file, content);
      const files = ["settings.json", "pi-box-packages.json"];
      const before = files.map((name) => state.read(name));

      assert.throws(() => state.run(), error);

      files.forEach((name, index) => {
        assert.equal(state.read(name), before[index], name);
      });
    });
  }
});
