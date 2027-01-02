---
"@thomasfosterau/effect-biz": minor
---

Add Australia's addresses and public holidays. `au/Addresses` checks that a postcode is one of its state's and prints the last line in capitals, and `au/Holidays` has each state's and territory's holidays from 2027. `AddressFormat.postcode` is also given the address's subdivision, and a `Holiday` can be part of a day, with `hours`, which leaves its day a working day.
