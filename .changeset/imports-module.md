---
"@thomasfosterau/effect-biz": minor
---

`./imports` brings records in from CSV files. An importer, made once with `Importer.make`, says what a row holds and which service saves it, so a module's own rules and permissions hold for every row. `ImportJobs` checks a whole file in a dry run that saves nothing and names each row that is wrong by line and column, never by what the file says. It then saves the rows, each in one commit with a cross-reference to what the source knew the record by: an import that was stopped goes on from there, and a file that is run again changes only what changed. `ImportMappings` keeps which column is which field. `./hr/DepartmentImporter` is the first importer.
