---
"@thomasfosterau/effect-biz": minor
---

`./hr/TaxNumberImporter` brings employees' tax numbers in from a file, straight to the host's store of secrets. An importer can now have `secrets`: fields of which nothing is kept, in a file that is encrypted while the import waits. `TaxNumbers.check` says whether a number would be taken, and keeps nothing.
