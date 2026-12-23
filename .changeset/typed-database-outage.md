---
"@thomasfosterau/effect-biz": minor
---

A store that cannot be reached is now a typed error, `BizError.Unavailable`, not a defect.

- **Every `Repository.Port` method, and every accessor over one (`Company.*`, `NumberSequence.*`), can fail with `Unavailable`**, as can `UnitOfWork.transaction` / `within` / `stage`, `Memory.put` / `append`, `Outbox.append`, `EventRecorder.record` and `Inbox.has` / `mark`. To migrate, handle or declare `Unavailable` where you use them (`BizError.httpStatus` already answers it with 503). A port of your own that cannot fail so still satisfies the wider type.
- A commit passed to `UnitOfWork.make`, `once` or `stage` may fail with `Unavailable` (`UnitOfWork.CommitFailure`). It is not retried, because the batch may have applied. An effect-domain `TransientFailure` from another adapter becomes `Unavailable` too (`UnitOfWork.failureOf`; `toTransient` is its inverse).
- `Entity.Storage.load` may fail with `Unavailable`.
- `NumberSequence.define` no longer treats a definition it could not read as one that does not exist.
