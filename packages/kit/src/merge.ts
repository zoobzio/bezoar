import type {
  GrantFile,
  MigrationFile,
  Query,
  SeedFile,
  Sources,
} from "./types";

import { InvalidPresetError, InvalidQueryError } from "./error";
import { disjoint } from "./queries";

/**
 * Joins the migrations of each layer, in order. Two presets that extend
 * the same preset both bring its migrations: the second copy of a version
 * is dropped.
 *
 * @throws InvalidPresetError when two copies of a version differ: the
 *   presets were built on two versions of the preset they share.
 */
const migrationsOf = (layers: readonly Sources[]): MigrationFile[] => {
  const migrations: MigrationFile[] = [];
  const shared = new Map<string, MigrationFile>();
  for (const migration of layers.flatMap((layer) => layer.migrations)) {
    if (migration.source === undefined) {
      migrations.push(migration);
      continue;
    }
    const earlier = shared.get(migration.version);
    if (earlier === undefined) {
      shared.set(migration.version, migration);
      migrations.push(migration);
      continue;
    }
    if (earlier.checksum !== migration.checksum) {
      throw new InvalidPresetError(
        migration.source,
        `reaches the build twice with two forms of the migration ${migration.version}; build each preset that extends it on the same version of it`,
      );
    }
  }
  return migrations;
};

/**
 * Joins the seeds of each layer, in order, with the second copy of a seed
 * two presets share dropped.
 *
 * @throws InvalidPresetError when two copies of a seed differ.
 */
const seedsOf = (layers: readonly Sources[]): SeedFile[] => {
  const seeds: SeedFile[] = [];
  const shared = new Map<string, SeedFile>();
  for (const seed of layers.flatMap((layer) => layer.seeds)) {
    if (seed.source === undefined) {
      seeds.push(seed);
      continue;
    }
    const earlier = shared.get(seed.name);
    if (earlier === undefined) {
      shared.set(seed.name, seed);
      seeds.push(seed);
      continue;
    }
    if (earlier.sql !== seed.sql) {
      throw new InvalidPresetError(
        seed.source,
        `reaches the build twice with two forms of the seed ${seed.name}; build each preset that extends it on the same version of it`,
      );
    }
  }
  return seeds;
};

/**
 * Joins the queries of each layer, in name order. A query that reaches
 * the build twice with the same SQL, through two presets that share one,
 * is one query.
 *
 * @throws InvalidQueryError when two layers give one name to two queries,
 *   or a query of one is a group of another.
 */
const queriesOf = (layers: readonly Sources[]): Query[] => {
  const seen = new Map<string, Query>();
  for (const layer of layers) {
    for (const query of layer.queries) {
      const earlier = seen.get(query.name);
      if (earlier === undefined) {
        seen.set(query.name, query);
        continue;
      }
      if (earlier.sql !== query.sql) {
        throw new InvalidQueryError(
          query.path,
          `has the name of another query, ${earlier.path}; a query of a preset cannot be replaced`,
        );
      }
    }
  }
  // In name order, as the queries of one project are: the order of the
  // contract does not tell which layer a query came from.
  const queries = [...seen.values()].sort((a, b) =>
    a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
  );
  disjoint(queries);
  return queries;
};

/**
 * Joins the grants of each layer into one grant for each role, in the
 * order the roles first appear. The roles runner revokes what a role holds
 * before it runs the grant of the role, so two grants for one role would
 * leave the second alone. The SQL of each layer runs in layer order.
 */
const rolesOf = (layers: readonly Sources[]): GrantFile[] => {
  const seen = new Map<string, GrantFile[]>();
  for (const layer of layers) {
    for (const grant of layer.roles) {
      const parts = seen.get(grant.role) ?? [];
      if (!parts.some((part) => part.sql === grant.sql)) {
        parts.push(grant);
      }
      seen.set(grant.role, parts);
    }
  }
  return [...seen.entries()].map(([role, parts]) => ({
    role,
    sql: parts.map((part) => part.sql).join("\n;\n"),
    path: parts.map((part) => part.path).join(" + "),
  }));
};

/**
 * Merges the sources of the presets and of the project into the sources
 * of one build. The layers are in the order they apply: each preset as the
 * config lists it, then the project. The migrations and the seeds of each
 * layer follow those of the layer before. The queries join under their
 * own names. The grants of one role join into one grant.
 *
 * Nothing here decides whether the layers fit: the hermetic database
 * does. Two presets that make a table of one name fail when the second
 * migration runs, and every query is described against the database all
 * the layers made.
 *
 * @param layers - The sources of each preset, then of the project.
 * @throws InvalidPresetError when two presets disagree about a migration
 *   or a seed they share.
 * @throws InvalidQueryError when two layers give one name to two queries.
 */
export const merge = (layers: readonly Sources[]): Sources => ({
  migrations: migrationsOf(layers),
  seeds: seedsOf(layers),
  queries: queriesOf(layers),
  roles: rolesOf(layers),
});
