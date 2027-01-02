---
"@thomasfosterau/effect-biz": minor
---

A new module, `./configurator`, for products that are made to order. A `ConfigurableProduct` says what can be chosen about a product, the rules between choices, and what each adds to the price, the components and the work. `Configurator.check` says what is wrong with some choices and what else may be chosen, and `Configurator.configure` makes them a variant of the product with its own bill of materials and routing. It is also over JSON:API and `effect/rpc`.
