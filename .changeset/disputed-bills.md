---
"@thomasfosterau/effect-biz": minor
---

Say that a supplier bill is disputed. `Bills.dispute` marks an approved bill that the company contests, with its reason, and `Bills.endDispute` takes that off again. `bills.bill.disputed` and `bills.bill.dispute-resolved` tell whatever pays it to wait and to go on, `isDisputed` finds such bills, and both commands are in `bills/HttpApi` and `bills/Rpc`. They take the new action `bill:dispute`.
