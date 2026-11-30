# Database example

The database of Solstice Rail, a fictional night-train company, built with
`@bezoar/kit` into a package the Nuxt example imports. `bezoar build`
writes the contract, the SQL, the migrations, the seeds, and the roles under
`.dist/`,
which is what this package exports. The Nuxt example's `bezoar.build`
option names it.

```sh
pnpm --filter @bezoar/example-database build
```

- `bezoar.config.ts` is the kit config: the output directory, the preset
  the database extends, and the defaults for the rest.
- `presets` names [`@bezoar/example-network`](../network): the stations and
  the routes between them, with their seeds and their queries. The build
  applies its migrations first, as `@bezoar/example-network/0001` and
  `0002`, and carries `stations.list` and `routes.list` beside the queries
  here, described again against the whole database.
- `src/migrations/` holds two migrations: the departures on each route with
  their status enum, and the bookings on each departure. They refer to the
  routes of the preset.
- `src/seeds/` holds the departures and one booking of a small timetable,
  which run after the seeds of the preset. Each seed is safe to run again.
- `src/queries/` holds one file per query, under a directory per group.
  `departures/upcoming.sql` is `db.departures.upcoming({ after })`, and
  lists each departure with the seats its bookings leave.
  `db.departures.byId.first({ id })` takes the one row of a lookup.
- `src/roles/` holds one file per role, named for it: the grants of `desk`,
  the booking desk that reads the timetable and makes and cancels bookings,
  and of `board`, the departures board that reads the timetable and the
  seats of each booking and nothing else. The build checks every query
  under each role and writes what it found into the contract, so a service
  scoped to `board` has `departures.upcoming` and not `bookings.create`.

`pnpm typecheck` proves the types a consumer derives from the build, in
`test/types.ts`, among them the `Database` the query builder is typed by.
`pnpm test` builds a service over the package with `@bezoar/testing`, runs
every query, and builds a few queries the package has no SQL file for with
the builder of the service.
