---
"@thomasfosterau/effect-biz": minor
---

Add `SecretStore`, a port over wherever the host keeps its secrets, and two services to `./hr`: `PersonalRecords` keeps an employee's date of birth and emergency contacts under permissions of its own, and `TaxNumbers`, which a host has to choose to provide, keeps a tax number in the `SecretStore` alone. None of it is in an event, a log line or an error.
