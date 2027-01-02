---
"@thomasfosterau/effect-biz": patch
---

Retry a command whose commit Postgres rolled back for a deadlock or a serialisation failure. It failed at once with `Unavailable`; now the unit of work runs it again from its load step, within the same attempts as a version conflict, and fails with `Unavailable` only after the last one. Every other outage at commit is still not retried, because the batch may have applied. A commit of your own, given to `UnitOfWork.make`, can ask for the same with the new `UnitOfWork.RolledBack`.
