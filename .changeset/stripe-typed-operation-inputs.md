---
"@thomasfosterau/effect-biz": patch
"@thomasfosterau/effect-biz-payments-stripe": patch
---

Each Stripe resource operation is now a plain function that hands Distilled an input checked against its request type, rather than one built at run time and asserted. Signatures and requests are unchanged.
