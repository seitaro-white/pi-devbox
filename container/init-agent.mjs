// Seed non-secret defaults without clobbering model preferences, auth, history,
// or operator-owned extension configuration in fresh or existing volumes.
import { randomUUID } from "node:crypto";
import {
  chmodSync,
  constants,
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const dir = process.env.PI_CODING_AGENT_DIR || join(homedir(), ".pi", "agent");
const defaultsDir =
  process.env.PI_BOX_DEFAULTS_DIR ||
  fileURLToPath(new URL("./defaults", import.meta.url));
const defaults = join(defaultsDir, "settings.json");
const bundledSkills = "/opt/pi/node_modules/personal-skills";
const skillsDir = process.env.PI_BOX_PERSONAL_SKILLS_DIR;
if (
  skillsDir && (!isAbsolute(skillsDir) ||
    !statSync(join(skillsDir, "package.json"), { throwIfNoEntry: false })?.isFile())
) {
  throw new Error("PI_BOX_PERSONAL_SKILLS_DIR must be an absolute path to a Pi package inside the container");
}
const localSkills = skillsDir ? resolve(skillsDir) : undefined;

/** Read JSON, leaving missing-file and malformed-file handling to the caller. */
const read = (path) => JSON.parse(readFileSync(path, "utf8"));

/** Read a package source from a shorthand string or a resource-filter object. */
const sourceOf = (item) => (typeof item === "string" ? item : item?.source);

/** Accept package lists only when every entry identifies a string source. */
const validPackages = (packages) =>
  Array.isArray(packages) &&
  packages.every((item) => typeof sourceOf(item) === "string");

/** Atomically replace a private JSON file without leaving temporary files behind. */
const writeAtomic = (path, value) => {
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temporary, JSON.stringify(value, null, 2) + "\n", {
      mode: 0o600,
    });
    renameSync(temporary, path);
  } finally {
    rmSync(temporary, { force: true });
  }
};

const baseline = read(defaults);
mkdirSync(dir, { recursive: true, mode: 0o700 });
const settingsPath = join(dir, "settings.json");
let settings;
try {
  settings = read(settingsPath);
} catch (error) {
  if (error.code !== "ENOENT") {
    throw error;
  }
  settings = {};
}
if (!settings || typeof settings !== "object" || Array.isArray(settings)) {
  throw new Error("Invalid Pi settings object");
}

const original = JSON.stringify(settings);
settings.markdown ??= {};
settings.markdown.showLinkUrls ??= true;
settings.subagents ??= {};
settings.subagents.disableBuiltins ??= true;
settings.packages ??= [];
if (!validPackages(settings.packages)) {
  throw new Error("Invalid Pi packages list");
}
if (!validPackages(baseline.packages)) {
  throw new Error("Invalid image packages list");
}

// Track image-owned paths and the explicitly selected personal skills override.
const managedPath = join(dir, "pi-box-packages.json");
let previous;
let hadOwnership = true;
try {
  previous = read(managedPath);
} catch (error) {
  if (error.code !== "ENOENT") {
    throw error;
  }
  hadOwnership = false;
  previous = { version: 1, packages: [] };
}
if (
  previous?.version !== 1 ||
  (previous.personalSkills !== undefined &&
    (typeof previous.personalSkills !== "string" || !isAbsolute(previous.personalSkills))) ||
  !Array.isArray(previous.packages) ||
  !previous.packages.every(
    (path) =>
      typeof path === "string" && path.startsWith("/opt/pi/node_modules/"),
  )
) {
  throw new Error("Invalid Pi Box package ownership file");
}

const desired = new Set(baseline.packages.map(sourceOf));
const managed = new Set([...previous.packages, ...desired]);
if (localSkills) {
  managed.add(bundledSkills);
  desired.delete(bundledSkills);
}

// Reuse resource filters if the checkout was already added by hand. Pi resolves
// user package paths relative to the agent directory.
const localSource = (item) => {
  const source = sourceOf(item);
  return source.startsWith("~/")
    ? resolve(homedir(), source.slice(2))
    : resolve(dir, source);
};
const existingCheckout = localSkills &&
  settings.packages.find((item) => localSource(item) === localSkills);
const checkoutPaths = new Set([localSkills, previous.personalSkills].filter(Boolean));
settings.packages = settings.packages.filter((item) => {
  const source = sourceOf(item);
  if (managed.has(source) && !desired.has(source)) return false;
  return checkoutPaths.size === 0 || !checkoutPaths.has(localSource(item));
});
for (const item of baseline.packages) {
  const source = sourceOf(item);
  if (desired.has(source) && !settings.packages.some((entry) => sourceOf(entry) === source)) {
    settings.packages.push(item);
  }
}
if (localSkills) {
  settings.packages.push(
    typeof existingCheckout === "object"
      ? { ...existingCheckout, source: localSkills }
      : localSkills,
  );
}

// Keep the history of image paths so newer images can clean up retired entries.
const ownership = { version: 1, packages: [...managed], personalSkills: localSkills };
const ownershipChanged = !hadOwnership || JSON.stringify(previous) !== JSON.stringify(ownership);
// On a checkout switch or removal, keep the old path until settings no longer reference it.
if (ownershipChanged && !previous.personalSkills) writeAtomic(managedPath, ownership);
if (JSON.stringify(settings) !== original) writeAtomic(settingsPath, settings);
if (ownershipChanged && previous.personalSkills) writeAtomic(managedPath, ownership);

// Extension policy files are operator-owned: seed pi-lsp.json only when absent
// and leave existing persistent configuration untouched.
const lspDefaults = join(defaultsDir, "pi-lsp.json");
if (existsSync(lspDefaults) && !existsSync(join(dir, "pi-lsp.json"))) {
  copyFileSync(lspDefaults, join(dir, "pi-lsp.json"), constants.COPYFILE_EXCL);
  chmodSync(join(dir, "pi-lsp.json"), 0o600);
}
