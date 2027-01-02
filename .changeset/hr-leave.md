---
"@thomasfosterau/effect-biz": minor
---

Add leave to `hr`: `LeaveTypes` keeps the kinds of leave a company gives, and `LeaveLedger` works out what builds up, records what is taken, paid out or lost, and gives balances, statements and what the leave is worth. The host gives the rules by which it builds up through the `LeaveRules` port. `hr/LeaveHttpApi` and `hr/LeaveRpc` serve both.
