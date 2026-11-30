import { defineConfig } from "@bezoar/kit";

/**
 * The network of Solstice Rail, a fictional night-train company: the
 * stations and the routes between them. A preset: `bezoar build` writes
 * it to `.dist/`, and the database of each app that runs on the network
 * extends it with tables and queries of its own.
 */
export default defineConfig({
  outDir: ".dist",
});
