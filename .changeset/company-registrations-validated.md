---
"@thomasfosterau/effect-biz": minor
---

`Company.create` and `Company.update` check a company's registrations through the `IdentifierSchemes` port, as a party's identifiers are: a value is stored in its scheme's normalised form, and one the scheme refuses is a `ValidationError` at `registrations.<index>.value`. `Identifier.parseAll` does the same for any list of identifiers. `Company.Registration` is replaced by `Identifier.Identifier`, which has the same fields.

**Breaking.** Both commands now require `IdentifierSchemes` and can fail with `ValidationError`. Provide `Localisation.layer([...])` with your locale packages, or `Localisation.layerDefault`, which accepts any registration that is not blank. Replace `new Company.Registration(...)` with `new Identifier.Identifier(...)`.
