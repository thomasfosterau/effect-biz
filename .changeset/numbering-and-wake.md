---
"@thomasfosterau/effect-biz": minor
---

`NumberSequence.make` builds the numbering over any store of counters. A counter is now kept for each period, so a server whose clock is behind at the new year no longer starts the new year's numbers again. `Dispatcher.layer` takes a `wake` stream that makes its relay drain at once.
