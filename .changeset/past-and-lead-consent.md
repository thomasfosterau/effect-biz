---
"@thomasfosterau/effect-biz": minor
---

`Consents.importChanges` records consent given or withdrawn before, with its own times, under the new action `consent:import`. A lead's form can say what marketing was agreed to, and converting the lead grants it, dated when the form was sent: `Leads.layer` now needs `ConsentRepository`. A merge that leaves a consent withdrawn records it as a change.
