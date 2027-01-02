---
"@thomasfosterau/effect-biz": minor
---

Have what a plan says done. `Planning.apply` plans the work orders of a run, changes those that the last one made, and records `manufacturing.planning-run.applied`, which a subscriber can suggest purchases by. `manufacturing/PlanningWorkflow` runs and applies a plan, for a host's schedule.
