---
"@thomasfosterau/effect-biz": patch
---

Retry a command that another one overtakes between its read and its write. It failed at once with `ConcurrencyConflict`; now the unit of work runs it again from its load step, as it does when the commit conflicts. The conflict of a stale version that the caller gave is still returned at once. Repositories report what they read with the new `UnitOfWork.noteReads(entity, rows)`: a repository of your own should call it too, and `Testing.unitOfWorkContract` has a case for it.
