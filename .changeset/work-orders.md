---
"@thomasfosterau/effect-biz": minor
---

Add work orders to manufacturing. `manufacturing/WorkOrders` plans to make some of a variant, and works out the day it starts or is due. Releasing an order keeps what its bill of materials and routing say then, reserves its components and expects what it makes; cancelling it frees them.
