// Configuration-only contracts: no builds, containers or operator environment.
import assert from "node:assert/strict";
import { join } from "node:path";
import { composeSuite } from "./helpers/compose-project.mjs";

const assertDevPorts = (service, firstPublished) => {
  assert.equal(service.ports.length, 10);
  for (const [index, port] of service.ports.entries()) {
    assert.equal(port.host_ip, "127.0.0.1");
    assert.equal(port.target, 5173 + index);
    assert.equal(String(port.published), String(firstPublished + index));
    assert.equal(port.protocol, "tcp");
  }
};
const serviceNames = { postgres: "postgres", browserless: "browser", phoenix: "phoenix" };

composeSuite("Compose configuration", {
  name: "configuration",
  settings: {
    POSTGRES_PASSWORD: "synthetic-config-only",
    BROWSER_TOKEN: "synthetic-config-only",
    DEV_PORTS: "", // Exercise Compose's default range.
  },
}, (p, step) => {
  function checkConfiguration(selected) {
    const config = p.config({ files: selected.map((name) => `compose.${name}.yaml`) });
    const pi = config.services["pi-box"];
    assert.deepEqual(
      Object.keys(config.services).sort(),
      ["pi-box", ...selected.map((name) => serviceNames[name])].sort(),
    );
    assertDevPorts(pi, 5173);
    if (!selected.length) {
      assert.equal(pi.build.target, "recommended");
      assert.deepEqual(Object.values(config.volumes).map((volume) => volume.name), [p.settings.WORKSPACE_VOLUME]);
      assert.ok(pi.volumes.some((mount) => mount.type === "volume" &&
        mount.source === "workspace" && mount.target === "/workspace"));
      assert.ok(pi.volumes.some((mount) => mount.type === "bind" &&
        mount.source === p.settings.STATE_DIR && mount.target === "/state"));
      for (const key of ["PGPASSWORD", "BROWSER_TOKEN", "BROWSER_CDP_URL"]) {
        assert.equal(pi.environment?.[key], undefined);
      }
    }
    if (selected.includes("postgres")) {
      assert.equal(pi.environment.PGHOST, "postgres");
      assert.equal(pi.environment.PGPASSWORD, config.services.postgres.environment.POSTGRES_PASSWORD);
      assert.equal(config.services.postgres.ports, undefined);
      assert.equal(pi.depends_on.postgres.condition, "service_healthy");
    }
    if (selected.includes("browserless")) {
      assert.equal(pi.environment.BROWSER_CDP_URL, "ws://browser:3000/chromium");
      assert.equal(pi.environment.BROWSER_TOKEN, config.services.browser.environment.TOKEN);
      assert.equal(config.services.browser.ports, undefined);
      assert.equal(config.services.browser.volumes, undefined);
      assert.equal(pi.depends_on.browser.condition, "service_healthy");
    }
    if (selected.includes("phoenix")) {
      const phoenix = config.services.phoenix;
      assert.equal(phoenix.ports.length, 1);
      assert.equal(phoenix.ports[0].host_ip, "127.0.0.1");
      assert.equal(phoenix.ports[0].target, 6006);
      assert.equal(phoenix.environment.PHOENIX_WORKING_DIR, "/mnt/data");
      assert.equal(config.volumes.phoenix.name, `${p.project}_phoenix`);
    }
    return pi;
  }

  // Render each combination once, comparing Phoenix against its matching baseline.
  for (const selected of [[], ["postgres"], ["browserless"], ["postgres", "browserless"]]) {
    step(`${selected.join(" + ") || "base"} with and without Phoenix`, () => {
      const baseline = checkConfiguration(selected);
      const withPhoenix = checkConfiguration([...selected, "phoenix"]);
      assert.deepEqual(withPhoenix, baseline, "Phoenix must not modify or enable tracing in Pi");
    });
  }

  step("WORKSPACE_DIR binds a host directory instead of the workspace volume", () => {
    const directory = join(p.directory, "workspace");
    const config = p.config({ overrides: { WORKSPACE_DIR: directory } });
    const mount = config.services["pi-box"].volumes.find((item) => item.target === "/workspace");
    assert.equal(mount.type, "bind");
    assert.equal(mount.source, directory);
  });

  step("a custom host range keeps loopback bindings and container ports 5173–5182", () => {
    const config = p.config({ overrides: { DEV_PORTS: "15173-15182" } });
    assertDevPorts(config.services["pi-box"], 15173);
  });
});
