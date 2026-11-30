import type { Database, KitConfig, Output } from "./types";

import { pglite } from "@bezoar/pglite";
import { PGlite } from "@electric-sql/pglite";

import { apply } from "./apply";
import { readEnums } from "./enums";
import { describeQueries } from "./describe";
import { emit } from "./emit";
import { merge } from "./merge";
import { readPresets } from "./preset";
import { readSources } from "./read";
import { define, readTypes } from "./resolve";
import { checkRoles } from "./roles";
import { columnsOf, readRelations } from "./tables";
import { validate } from "./validate";

/**
 * Opens the hermetic database: a client from PGlite options, or the client
 * the function of the config makes.
 */
const open = async (database: Database): Promise<PGlite> =>
  typeof database === "function" ? database() : new PGlite(database);

/**
 * Generates the output of a project without writing it. The function
 * validates the config, reads the SQL of the presets and of the project,
 * merges them, applies the roles, the migrations,
 * the grants, and the seeds to the hermetic database, reads the enums and
 * the columns, describes each query, checks each query under each role,
 * builds the contract, and emits the files.
 *
 * @param config - The authored config.
 * @param root - The project root.
 */
export const generate = async (
  config: KitConfig,
  root: string,
): Promise<Output> => {
  const settings = validate(config);
  const sources = merge([
    ...(await readPresets(root, settings.presets)),
    await readSources(root, settings),
  ]);

  const client = await open(settings.database);
  const executor = pglite(client);
  try {
    await apply(executor, sources);
    const enums = await readEnums(executor);
    const relations = await readRelations(executor);
    const described = await describeQueries(
      client,
      sources.queries,
      columnsOf(relations),
    );
    const types = await readTypes(executor, described, relations);
    const roles = await checkRoles(executor, sources.queries, sources.roles);
    const contract = define(
      sources.queries,
      described,
      types,
      enums,
      relations,
      roles,
    );
    return {
      outDir: settings.outDir,
      files: emit(sources, contract),
      sources,
      enums,
      contract,
    };
  } finally {
    await executor.close();
  }
};
