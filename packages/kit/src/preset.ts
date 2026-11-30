import type {
  GrantFile,
  MigrationFile,
  Query,
  SeedFile,
  Sources,
} from "./types";

import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { createJiti } from "jiti";
import { record } from "objectively";

import { MODULES } from "./constant";
import { InvalidPresetError } from "./error";

/**
 * Whether a preset is named by a path rather than as a package.
 */
const local = (preset: string): boolean =>
  preset.startsWith(".") || isAbsolute(preset);

/**
 * Finds the output directory of a preset. A path, relative to the project
 * root or absolute, names the directory or its `index.mjs`. Any other name
 * is a package, resolved from the project root as an import of the project
 * would be: its main entry is the `index.mjs` of a kit build.
 *
 * @throws InvalidPresetError when nothing resolves.
 */
const locate = (preset: string, root: string): string => {
  let path: string;
  if (local(preset)) {
    path = resolve(root, preset);
  } else {
    try {
      const resolved = createJiti(join(root, "package.json")).esmResolve(
        preset,
      );
      path = resolved.startsWith("file:") ? fileURLToPath(resolved) : resolved;
    } catch (cause) {
      throw new InvalidPresetError(
        preset,
        `could not be resolved from ${root}`,
        { cause },
      );
    }
  }
  if (!existsSync(path)) {
    throw new InvalidPresetError(preset, `could not be found at ${path}`);
  }
  return statSync(path).isFile() ? dirname(path) : path;
};

/**
 * The name a preset gives what it brings: the name of a package, or for a
 * path the name of the package the directory is in.
 *
 * @throws InvalidPresetError when a path is in no named package.
 */
const identify = (preset: string, directory: string): string => {
  if (!local(preset)) {
    return preset;
  }
  for (
    let current = directory;
    dirname(current) !== current;
    current = dirname(current)
  ) {
    const manifest = join(current, "package.json");
    if (existsSync(manifest)) {
      try {
        const parsed: unknown = JSON.parse(readFileSync(manifest, "utf8"));
        if (record(parsed) && typeof parsed.name === "string" && parsed.name) {
          return parsed.name;
        }
      } catch {
        // An unreadable manifest names nothing: look further up.
      }
    }
  }
  throw new InvalidPresetError(
    preset,
    "is in no named package; a preset names its migrations by its package",
  );
};

/**
 * Whether every listed member of a record is a string.
 */
const texts = (value: unknown, members: readonly string[]): boolean =>
  record(value) && members.every((member) => typeof value[member] === "string");

/**
 * Reads one preset: the modules of a kit build, as the sources they were
 * built from. A migration and a seed the preset made itself take the
 * preset as a prefix, so a version or a name of one preset is not one of
 * another, or of the project. What the preset inherited from a preset of
 * its own keeps the name it came with. A query is the SQL of the bundle
 * with the slot names of the contract. Each source has a reference into
 * the preset as its path.
 *
 * @param root - The project root.
 * @param preset - The preset, as the config names it.
 * @throws InvalidPresetError when the preset does not resolve to a kit
 *   build.
 */
export const readPreset = async (
  root: string,
  preset: string,
): Promise<Sources> => {
  const directory = locate(preset, root);
  const id = identify(preset, directory);
  const load = async (name: string): Promise<Record<string, unknown>> => {
    const path = join(directory, `${name}.mjs`);
    if (!existsSync(path)) {
      throw new InvalidPresetError(
        preset,
        `is not a kit build; ${directory} has no ${name}.mjs (run \`bezoar build\` there first)`,
      );
    }
    // The time of the last write is in the URL, so a preset built again in
    // the life of one process is read again and not from the module cache.
    const url = pathToFileURL(path);
    url.search = `?mtime=${statSync(path).mtimeMs}`;
    const module: unknown = await import(url.href);
    return record(module) ? module : {};
  };

  const malformed = (name: string): InvalidPresetError =>
    new InvalidPresetError(
      preset,
      `is not a kit build; ${name}.mjs of ${directory} does not export what a build writes`,
    );

  const { contract } = await load(MODULES.index);
  const { queries: bundle } = await load(MODULES.queries);
  const { migrations: applied } = await load(MODULES.migrations);
  const { seeds: sown } = await load(MODULES.seeds);
  const { roles: granted } = existsSync(join(directory, `${MODULES.roles}.mjs`))
    ? await load(MODULES.roles)
    : { roles: [] };

  if (!record(contract) || !record(contract.queries)) {
    throw malformed(MODULES.index);
  }
  if (!record(bundle)) {
    throw malformed(MODULES.queries);
  }
  const queries: Query[] = [];
  for (const [name, sql] of Object.entries(bundle)) {
    const statement = contract.queries[name];
    if (
      typeof sql !== "string" ||
      !record(statement) ||
      !Array.isArray(statement.slots)
    ) {
      throw malformed(MODULES.queries);
    }
    const slots: string[] = [];
    for (const slot of statement.slots) {
      if (!texts(slot, ["name"])) {
        throw malformed(MODULES.index);
      }
      slots.push(String(slot.name));
    }
    queries.push({ name, sql, slots, path: `${id}#queries/${name}` });
  }

  if (!Array.isArray(applied)) {
    throw malformed(MODULES.migrations);
  }
  const migrations: MigrationFile[] = applied.map((item: unknown) => {
    if (!texts(item, ["version", "name", "sql", "checksum"]) || !record(item)) {
      throw malformed(MODULES.migrations);
    }
    const inherited = typeof item.source === "string";
    const version = inherited
      ? String(item.version)
      : `${id}/${String(item.version)}`;
    return {
      version,
      name: String(item.name),
      sql: String(item.sql),
      checksum: String(item.checksum),
      source: inherited ? String(item.source) : id,
      path: `${id}#migrations/${String(item.version)}`,
    };
  });

  if (!Array.isArray(sown)) {
    throw malformed(MODULES.seeds);
  }
  const seeds: SeedFile[] = sown.map((item: unknown) => {
    if (!texts(item, ["name", "sql"]) || !record(item)) {
      throw malformed(MODULES.seeds);
    }
    const inherited = typeof item.source === "string";
    return {
      name: inherited ? String(item.name) : `${id}/${String(item.name)}`,
      sql: String(item.sql),
      source: inherited ? String(item.source) : id,
      path: `${id}#seeds/${String(item.name)}`,
    };
  });

  if (!Array.isArray(granted)) {
    throw malformed(MODULES.roles);
  }
  const roles: GrantFile[] = granted.map((item: unknown) => {
    if (!texts(item, ["role", "sql"]) || !record(item)) {
      throw malformed(MODULES.roles);
    }
    return {
      role: String(item.role),
      sql: String(item.sql),
      path: `${id}#roles/${String(item.role)}`,
    };
  });

  return { migrations, seeds, queries, roles };
};

/**
 * Reads the presets of a config, in the order listed.
 *
 * @param root - The project root.
 * @param presets - The presets, as the config names them.
 */
export const readPresets = async (
  root: string,
  presets: readonly string[],
): Promise<Sources[]> => {
  const sources: Sources[] = [];
  for (const preset of presets) {
    sources.push(await readPreset(root, preset));
  }
  return sources;
};
