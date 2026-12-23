---
"@thomasfosterau/effect-biz": minor
"@thomasfosterau/effect-biz-payments-stripe": minor
---

Payments are one nested namespace, and every subpath is PascalCase.

- The dotted subpaths (`./Payments.Customer`, `./Payments.Money`, …) are gone. Import from `./Payments` (`import { Customer, Money } from "@thomasfosterau/effect-biz/Payments"`), or take `Payments` from the package root.
- `Money` in `./Payments` is now a namespace, like its siblings: `Money.make`, `Money.Currency`, `Money.Metadata`, `Money.fromMoney` and `Money.toMoney`, with the class at `Money.Money`. The flat `money`, `Currency`, `Metadata`, `MinorUnits`, `fromMoney` and `toMoney` are gone.
- `./testing` is `./Testing`, and the semver-exempt `./Payments.internal` is `./PaymentsInternal`.
