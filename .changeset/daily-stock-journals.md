---
"@thomasfosterau/effect-biz": minor
---

A company may have one journal a day of what changed what its stock is worth, in place of one for each posting. A host offers the choice with `./inventory/DailyJournals`, `LedgerLink.postValuationsAsChosen` and `LedgerLink.posterAsChosen`, and posts the days that are over with `LedgerLink.postDays`. `LedgerLink.reconcile` compares such a day as a whole, and a `WaitingPostings.Poster` may say what it has `collected` and not posted yet.
