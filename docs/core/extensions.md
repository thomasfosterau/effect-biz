# Extension fields and personal data

## Extension fields (`./Extension`)

A host application adds its own typed fields to this family's entities without forking a schema. An extensible entity (a party, today) carries `extensions`: JSON values by namespace. The host defines each extension, lists them in `Extension.layer`, and the entity's service checks every write against them:

- a value its schema refuses is a `ValidationError` at `extensions.<namespace>…`;
- a namespace nobody registered for that kind of entity is refused;
- the definition's `of` encodes a value to write, and its `get` reads one back decoded and typed.

```ts
import { Effect, Option, Schema } from "effect";
import * as Extension from "@thomasfosterau/effect-biz/Extension";

const Loyalty = Extension.make({
  entity: "Party",
  namespace: "acme.loyalty",
  schema: Schema.Struct({
    tier: Schema.Literals(["silver", "gold"]),
    since: Schema.DateTimeUtcFromString,
  }),
});

const program = Effect.gen(function* () {
  const registry = yield* Extension.ExtensionRegistry;
  const stored = yield* registry.validate("Party", {
    "acme.loyalty": { tier: "gold", since: "2026-01-01T00:00:00.000Z" },
  });
  const loyalty = yield* Loyalty.get({ extensions: stored });
  const unregistered = yield* Effect.flip(registry.validate("Party", { "acme.other": 1 }));
  return [Option.map(loyalty, ({ tier }) => tier), unregistered.issues[0]?.path];
});

console.log(Effect.runSync(program.pipe(Effect.provide(Extension.layer([Loyalty])))));
// [Some("gold"), ["extensions", "acme.other"]]
```

Start a namespace with your application's name. Give a new field a default or make it optional: values already stored must still decode. `Extension.layerEmpty` registers none.

## Personal data (`./PersonalData`)

`PersonalData.annotate("contact")` marks a schema as personal data of a class (`identity`, `contact`, `financial`, `employment`, …). `isPersonal` says whether a schema, or anything inside it, is marked. Annotate your extensions too: one that holds personal data is left out of domain events, which are kept and delivered beyond the entity's own store.

```ts
import { Schema } from "effect";
import * as PersonalData from "@thomasfosterau/effect-biz/PersonalData";

const Emergency = Schema.Struct({
  name: Schema.String.pipe(PersonalData.annotate("identity")),
  notes: Schema.String,
});

console.log(PersonalData.isPersonal(Emergency)); // true
console.log(PersonalData.isPersonal(Emergency.fields.notes)); // false
```
