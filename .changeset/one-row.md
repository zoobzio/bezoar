---
"@bezoar/core": patch
---

Add `one` beside `first`: `db.events.save.one(args)`, `db.one(name, args)`, and `db.execute.one(query)` return the one row of a query, never `null`, and throw `RowCountError` when the query does not return exactly one row. `one` is now a reserved name: a top-level query group cannot take it.
