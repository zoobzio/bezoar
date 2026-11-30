import { defineConfig } from "@bezoar/kit";

/**
 * The database of Solstice Rail, a fictional night-train company: the
 * departures on each route and the bookings on each departure. The
 * stations and the routes between them come from the network preset, whose
 * migrations, seeds, and queries join the build ahead of the ones here.
 * `bezoar build` writes the contract, the SQL, the migrations, and the
 * seeds of both to `.dist/`, which this package exports.
 */
export default defineConfig({
  outDir: ".dist",
  presets: ["@bezoar/example-network"],
});
