---
"@thomasfosterau/effect-biz": minor
---

Work out an Australian activity statement on the cash basis. `ActivityStatements.prepareCash` reports sales and purchases as they are paid, from what receivables and payables have, and `ActivityStatement.makeCash` does the same from documents and what settled them. A statement says its `basis` and the payments that are `unallocated`, and each entry what it was `settledBy`.
