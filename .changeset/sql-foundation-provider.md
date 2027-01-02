---
"@thomasfosterau/effect-biz": minor
---

`./sql` is gone: the SQL foundation (dialects, migrator, unit of work, outbox, companies, number sequences, notes, attachments, the audit trail and the test databases) is in `@thomasfosterau/effect-biz-orm`, at the same paths (`@thomasfosterau/effect-biz-orm/sql/Migrator`). This package stores nothing of its own, and no longer has the optional peers `@effect/sql-pg` and `@effect/sql-sqlite-node`.
