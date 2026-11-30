---
"@bezoar/core": patch
---

Add what Postgres reported to `QueryError`: `code`, the SQLSTATE, and `constraint`, `table`, and `column`, each when the driver's error has one. A handler can tell a unique violation by `error.constraint` without reading `cause`.
