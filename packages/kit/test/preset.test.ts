import { mkdir, mkdtemp, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { makeBezoar } from "@bezoar/core";
import { pglite } from "@bezoar/pglite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { build } from "../src/build";
import { InvalidPresetError, InvalidQueryError } from "../src/error";
import { generate } from "../src/generate";
import { discard, project } from "./helpers";

/** The roots a test made, removed after it. */
let roots: string[] = [];

/** The fixture project as the package `@acme/base`, built. */
let base: string;

/** Writes the files of a project, by path. */
const write = async (root: string, files: Record<string, string>) => {
  for (const [path, contents] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), contents);
  }
};

/** An empty project root, as a named package, with the files given. */
const consumer = async (
  name: string,
  files: Record<string, string> = {},
): Promise<string> => {
  const root = await mkdtemp(join(tmpdir(), "bezoar-kit-"));
  roots.push(root);
  await write(root, {
    "package.json": JSON.stringify({ name, type: "module" }),
    ...files,
  });
  return root;
};

/** A project with a table that refers to one of the base, and a query. */
const TICKETS = {
  "src/migrations/0001_tickets.sql":
    "CREATE TABLE tickets (id serial PRIMARY KEY, event_id int NOT NULL REFERENCES events (id), holder text NOT NULL);\n",
  "src/queries/tickets/forEvent.sql":
    "SELECT t.id, t.holder, e.title FROM tickets t JOIN events e ON e.id = t.event_id WHERE e.slug = :slug ORDER BY t.id;\n",
};

beforeEach(async () => {
  base = await project();
  roots = [base];
  await write(base, {
    "package.json": JSON.stringify({ name: "@acme/base", type: "module" }),
  });
  await build({ root: base });
});

afterEach(async () => {
  for (const root of roots) {
    await discard(root);
  }
});

describe("a build with a preset", () => {
  it("applies the migrations of the preset before its own, under the name of the preset", async () => {
    const root = await consumer("@acme/app", TICKETS);
    const output = await generate({ presets: [join(base, ".output")] }, root);
    expect(output.sources.migrations.map((m) => m.version)).toEqual([
      "@acme/base/0001",
      "@acme/base/0002",
      "@acme/base/0003",
      "0001",
    ]);
    expect(Object.keys(output.contract.tables)).toEqual(
      expect.arrayContaining(["events", "staff", "tickets"]),
    );
  });

  it("carries the queries of the preset beside its own, typed against the whole database", async () => {
    const root = await consumer("@acme/app", TICKETS);
    const output = await generate({ presets: [join(base, ".output")] }, root);
    const names = Object.keys(output.contract.queries);
    expect(names).toContain("events.list");
    expect(names).toContain("admin.staff.leaders");
    expect(names).toContain("tickets.forEvent");
    expect(output.contract.queries["events.list"]?.slots).toEqual([
      { name: "day", type: "event_day", nullable: false },
    ]);
    expect(output.contract.queries["tickets.forEvent"]?.columns).toEqual([
      { name: "id", type: "int4", nullable: false },
      { name: "holder", type: "text", nullable: false },
      { name: "title", type: "text", nullable: false },
    ]);
  });

  it("takes a preset named by the index of its build", async () => {
    const root = await consumer("@acme/app", TICKETS);
    const output = await generate(
      { presets: [join(base, ".output/index.mjs")] },
      root,
    );
    expect(output.sources.migrations).toHaveLength(4);
  });

  it("resolves a preset that is an installed package", async () => {
    await write(base, {
      "package.json": JSON.stringify({
        name: "@acme/base",
        type: "module",
        exports: { ".": { import: "./.output/index.mjs" } },
      }),
    });
    const root = await consumer("@acme/app", TICKETS);
    await mkdir(join(root, "node_modules/@acme"), { recursive: true });
    await symlink(base, join(root, "node_modules/@acme/base"), "dir");
    const output = await generate({ presets: ["@acme/base"] }, root);
    expect(output.sources.migrations.map((m) => m.version)).toEqual([
      "@acme/base/0001",
      "@acme/base/0002",
      "@acme/base/0003",
      "0001",
    ]);
  });

  it("joins the grants of a role of the preset and of the project into one", async () => {
    const root = await consumer("@acme/app", {
      ...TICKETS,
      "src/roles/web.sql": "GRANT SELECT ON tickets TO web;\n",
      "src/roles/desk.sql": "GRANT SELECT ON events, tickets TO desk;\n",
    });
    const output = await generate({ presets: [join(base, ".output")] }, root);
    expect(output.sources.roles.map((grant) => grant.role)).toEqual([
      "admin",
      "web",
      "desk",
    ]);
    const web = output.sources.roles.find((grant) => grant.role === "web");
    expect(web?.sql).toContain("GRANT SELECT ON events, dated TO web");
    expect(web?.sql).toContain("GRANT SELECT ON tickets TO web");
    // The role holds the grants of both: a query over tables of each plans.
    expect(output.contract.roles?.web).toContain("events.list");
    expect(output.contract.roles?.web).toContain("tickets.forEvent");
    expect(output.contract.roles?.desk).toContain("tickets.forEvent");
    expect(output.contract.roles?.desk).not.toContain("admin.staff.leaders");
  });

  it("runs the seeds of the preset before its own", async () => {
    const root = await consumer("@acme/app", {
      ...TICKETS,
      "src/seeds/tickets.sql":
        "INSERT INTO tickets (event_id, holder) SELECT id, 'Ada' FROM events WHERE slug = 'worship';\n",
    });
    const output = await generate({ presets: [join(base, ".output")] }, root);
    expect(output.sources.seeds.map((seed) => seed.name)).toEqual([
      "@acme/base/events",
      "tickets",
    ]);
  });

  it("writes a build a runtime can migrate, seed, and query", async () => {
    const root = await consumer("@acme/app", {
      ...TICKETS,
      "src/roles/web.sql": "GRANT SELECT ON tickets TO web;\n",
      "src/seeds/tickets.sql":
        "INSERT INTO tickets (event_id, holder) SELECT id, 'Ada' FROM events WHERE slug = 'worship';\n",
      "bezoar.config.ts": `export default { outDir: ".output", presets: [${JSON.stringify(join(base, ".output"))}] };\n`,
    });
    await build({ root });
    const { contract } = await import(join(root, ".output/index.mjs"));
    const { queries } = await import(join(root, ".output/queries.mjs"));
    const { migrations } = await import(join(root, ".output/migrations.mjs"));
    const { seeds } = await import(join(root, ".output/seeds.mjs"));
    const { roles } = await import(join(root, ".output/roles.mjs"));
    expect(migrations[0]).toMatchObject({
      version: "@acme/base/0001",
      source: "@acme/base",
    });
    expect(migrations.at(-1).source).toBeUndefined();

    const executor = pglite({});
    try {
      const db = makeBezoar(contract, { executor, queries });
      await db.roles.declare(roles);
      expect(await db.migrate(migrations)).toHaveLength(4);
      await db.roles(roles);
      await db.seed(seeds);
      expect(await db.migrate(migrations)).toEqual([]);
      const { rows } = await executor.query(queries["tickets.forEvent"], [
        "worship",
      ]);
      expect(rows).toEqual([{ id: 1, holder: "Ada", title: "Worship" }]);
    } finally {
      await executor.close();
    }
  });
});

describe("a chain of presets", () => {
  /** Builds a project on the base and returns its output directory. */
  const extend = async (name: string, files: Record<string, string>) => {
    const root = await consumer(name, {
      ...files,
      "bezoar.config.ts": `export default { outDir: ".output", presets: [${JSON.stringify(join(base, ".output"))}] };\n`,
    });
    await build({ root });
    return join(root, ".output");
  };

  it("keeps the name a migration came with through a preset of a preset", async () => {
    const tickets = await extend("@acme/tickets", TICKETS);
    const root = await consumer("@acme/app");
    const output = await generate({ presets: [tickets] }, root);
    expect(output.sources.migrations.map((m) => m.version)).toEqual([
      "@acme/base/0001",
      "@acme/base/0002",
      "@acme/base/0003",
      "@acme/tickets/0001",
    ]);
    expect(output.sources.seeds.map((seed) => seed.name)).toEqual([
      "@acme/base/events",
    ]);
  });

  it("applies once what two presets share", async () => {
    const tickets = await extend("@acme/tickets", TICKETS);
    const notes = await extend("@acme/notes", {
      "src/migrations/0001_notes.sql":
        "CREATE TABLE notes (id serial PRIMARY KEY, event_id int NOT NULL REFERENCES events (id), body text NOT NULL);\n",
      "src/queries/notes/list.sql": "SELECT id, body FROM notes ORDER BY id;\n",
    });
    const root = await consumer("@acme/app");
    const output = await generate({ presets: [tickets, notes] }, root);
    expect(output.sources.migrations.map((m) => m.version)).toEqual([
      "@acme/base/0001",
      "@acme/base/0002",
      "@acme/base/0003",
      "@acme/tickets/0001",
      "@acme/notes/0001",
    ]);
    expect(output.sources.seeds).toHaveLength(1);
    expect(output.sources.roles.map((grant) => grant.role)).toEqual([
      "admin",
      "web",
    ]);
    const names = Object.keys(output.contract.queries);
    expect(names.filter((name) => name === "events.list")).toHaveLength(1);
    expect(names).toContain("tickets.forEvent");
    expect(names).toContain("notes.list");
  });

  it("refuses two forms of a migration two presets share", async () => {
    const tickets = await extend("@acme/tickets", TICKETS);
    await write(base, {
      "src/migrations/0002_staff.sql":
        "CREATE TABLE staff (id serial PRIMARY KEY, name text NOT NULL, title text);\nCREATE TABLE leaders (event_id int NOT NULL REFERENCES events (id), staff_id int NOT NULL REFERENCES staff (id), PRIMARY KEY (event_id, staff_id));\n",
    });
    await build({ root: base });
    const notes = await extend("@acme/notes", {});
    const root = await consumer("@acme/app");
    await expect(generate({ presets: [tickets, notes] }, root)).rejects.toThrow(
      /two forms of the migration @acme\/base\/0002/,
    );
  });
});

describe("a preset that does not fit", () => {
  it("refuses a query of the project with the name of a query of the preset", async () => {
    const root = await consumer("@acme/app", {
      "src/queries/events/list.sql": "SELECT id FROM events;\n",
    });
    const run = generate({ presets: [join(base, ".output")] }, root);
    await expect(run).rejects.toThrow(InvalidQueryError);
    await expect(run).rejects.toThrow(
      /src\/queries\/events\/list\.sql has the name of another query, @acme\/base#queries\/events\.list/,
    );
  });

  it("refuses a query of the project that is a group of the preset", async () => {
    const root = await consumer("@acme/app", {
      "src/queries/events.sql": "SELECT id FROM events;\n",
    });
    await expect(
      generate({ presets: [join(base, ".output")] }, root),
    ).rejects.toThrow(InvalidQueryError);
  });

  it("names the migration Postgres rejects on top of the preset", async () => {
    const root = await consumer("@acme/app", {
      "src/migrations/0001_events.sql": "CREATE TABLE events (id int);\n",
    });
    await expect(
      generate({ presets: [join(base, ".output")] }, root),
    ).rejects.toThrow(
      /src\/migrations\/0001_events\.sql failed: .*already exists/,
    );
  });

  it("refuses a preset that does not resolve", async () => {
    const root = await consumer("@acme/app");
    await expect(
      generate({ presets: ["@acme/missing"] }, root),
    ).rejects.toThrow(InvalidPresetError);
    await expect(generate({ presets: ["./nowhere"] }, root)).rejects.toThrow(
      /could not be found/,
    );
  });

  it("refuses a directory that is not a kit build", async () => {
    const root = await consumer("@acme/app");
    await expect(
      generate({ presets: [join(base, "src")] }, root),
    ).rejects.toThrow(/is not a kit build/);
  });

  it("refuses a path in no named package", async () => {
    await write(base, { "package.json": "{}" });
    const root = await consumer("@acme/app");
    await expect(
      generate({ presets: [join(base, ".output")] }, root),
    ).rejects.toThrow(/is in no named package/);
  });
});
