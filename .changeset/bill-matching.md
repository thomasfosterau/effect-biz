---
"@thomasfosterau/effect-biz": minor
---

Match supplier bills to what was ordered and received. `Bills.submit` approves a bill at once when it is within the company's tolerances, and asks the approval policy about any other, with what is off in its `mismatches`. `bills/BillSettings` keeps the tolerances, which let nothing through until they are set, and `bills/Matching` has the rules.
