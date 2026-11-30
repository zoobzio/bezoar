import type { Migration } from "@bezoar/core";

import { MigrationDriftError, QueryError, makeBezoar } from "@bezoar/core";
import { afterAll, describe, expect, it } from "vitest";

import { pglite } from "../src/pglite";
import { contract, migrations, queries, seeds } from "./fixture";

const executor = pglite();
const db = makeBezoar(contract, { executor, queries });

afterAll(() => executor.close());

describe("a service over pglite", () => {
  it("migrates, then has nothing to apply", async () => {
    await expect(db.migrate(migrations)).resolves.toEqual(["0001", "0002"]);
    await expect(db.migrate(migrations)).resolves.toEqual([]);
  });

  it("refuses a migration that changed after it was applied", async () => {
    const changed: Migration[] = [
      { ...migrations[0]!, checksum: "changed" },
      migrations[1]!,
    ];
    await expect(db.migrate(changed)).rejects.toThrow(MigrationDriftError);
  });

  it("seeds, and seeds again without effect", async () => {
    await db.seed(seeds);
    await db.seed(seeds);
    expect(await db.events.count.first()).toEqual({ total: 2 });
  });

  it("runs a query and proves every row", async () => {
    const events = await db.events.list();
    expect(events.map((event) => event.slug)).toEqual(["worship", "study"]);
    expect(events[0]?.created_at).toBeInstanceOf(Date);
    expect(events[0]?.days).toEqual(["sunday"]);
    expect(events[1]?.weeks).toBeNull();
  });

  it("binds a nullable slot as null when it is absent", async () => {
    const sundays = await db.events.list({ day: "sunday" });
    expect(sundays).toHaveLength(1);
    const all = await db.events.list({ day: null });
    expect(all).toHaveLength(2);
  });

  it("takes the first row, or null when there is none", async () => {
    expect(await db.events.bySlug.first({ slug: "worship" })).toEqual({
      id: 1,
      title: "Worship",
    });
    expect(await db.events.bySlug.first({ slug: "none" })).toBeNull();
  });

  it("returns a RETURNING row and the count of a write", async () => {
    const inserted = await db.events.insert.first({
      slug: "prayer",
      title: "Prayer",
    });
    expect(await db.events.bySlug.first({ slug: "prayer" })).toEqual({
      id: inserted?.id,
      title: "Prayer",
    });
    expect(await db.events.archive({ ids: [1, inserted!.id] })).toBe(2);
  });

  it("rolls a transaction back", async () => {
    await expect(
      db.transaction(async (tx) => {
        await tx.events.insert({ slug: "gone", title: "Gone" });
        throw new Error("abort");
      }),
    ).rejects.toThrow("abort");
    expect(await db.events.bySlug.first({ slug: "gone" })).toBeNull();
  });

  it("says which constraint refused a write", async () => {
    const error = await db.events
      .insert({ slug: "worship", title: "Again" })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(QueryError);
    expect(error).toMatchObject({
      code: "23505",
      constraint: "events_slug_key",
      table: "events",
    });
  });

  it("takes the one row of a write that returns it", async () => {
    const { id } = await db.events.insert.one({ slug: "one", title: "One" });
    expect(await db.events.bySlug.one({ slug: "one" })).toEqual({
      id,
      title: "One",
    });
    await expect(db.events.bySlug.one({ slug: "none" })).rejects.toMatchObject({
      name: "RowCountError",
      count: 0,
    });
  });
});
