---
"@thomasfosterau/effect-biz": minor
---

Documents can settle the dimensions of their lines themselves: quotations as they are sent, sales orders as they are confirmed, requisitions, purchase orders and supplier bills as they are submitted, and invoices as they are issued. Each line gets what the company's rules give it, and a document that breaks them is refused. The new port `DocumentDimensions` does it, and does nothing until a host provides it. Lines may now say a dimension of the whole document themselves, as long as they agree.
