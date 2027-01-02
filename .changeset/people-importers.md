---
"@thomasfosterau/effect-biz": minor
---

A company's people can be brought in from files. `./party/PartyImporter` brings in organisations and people, and `./hr` has importers of positions, employees with whom they report to, employment contracts and personal details, beside the one of departments. An importer is now told which fields a file has a column for, and leaves the others as they are. One whose changes take several commands says so with `updatesInSteps`. `Importer.requiredReference` is a reference that every row has.
