---
"@thomasfosterau/effect-biz": minor
---

Forward domain events out of the process (#121). `./Forwarding` makes a route, a subscriber that hands the events it is given by type and by tenant to an `./EventPublisher`, in batches and without what is annotated as personal data. The dispatcher gives a subscriber that has `handleAll` a round's events together, and gives an event up at once when the subscriber says that its failure is final. `PersonalData.redactor` takes personal data out of a value's JSON, and `PersonalData.isPersonal` now sees a record whose keys are personal.
