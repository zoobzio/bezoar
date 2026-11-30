# Network example

The network of Solstice Rail, a fictional night-train company: the stations
and the routes between them, built with `@bezoar/kit` into a package. It
is a preset. The [database example](../database) names it in `presets` and
builds on it: its departures refer to the routes here, and its build
carries the migrations, the seeds, and the queries of both.

```sh
pnpm --filter @bezoar/example-network build
```

- `src/migrations/` holds two migrations: the stations, and the routes
  between them.
- `src/seeds/` holds the stations and the routes of a small network.
- `src/queries/` holds `stations/list.sql` and `routes/list.sql`.

A preset is nothing but a kit build. This package has no roles: who may
read the network is for the database that extends it to say.
