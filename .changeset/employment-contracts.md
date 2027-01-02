---
"@thomasfosterau/effect-biz": minor
---

Add `./hr/EmploymentContracts`: the terms people are employed on, from day to day. A contract starts with a kind of employment, working hours and pay, and `vary` changes any of them from a day that is past or to come. `between` splits a period at each change, for pay and leave in proportion, and `asOf` gives the terms of a day. Every event of a contract says whether it is back-dated, which back pay starts from.

Add `CalendarDate.daysBetween`.
