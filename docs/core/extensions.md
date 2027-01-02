# Extension fields and personal data

## Extension fields (`./Extension`)

A host application adds its own typed fields to this family's entities without forking a schema. An extensible entity (a party, today) carries `extensions`: JSON values by namespace. The host defines each extension, lists them in `Extension.layer`, and the entity's service checks every write against them:

- a value its schema refuses is a `ValidationError` at `extensions.<namespace>…`;
- a namespace nobody registered for that kind of entity is refused;
- the definition's `of` encodes a value to write, and its `get` reads one back decoded and typed;
- its `where` makes a condition to find entities by.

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

### Finding entities by an extension's fields

An extension whose schema is a struct has `where`, which takes a value, or a list of values, for each field and gives a condition for a query's `extensions`:

```ts
import { Effect, Schema } from "effect";
import * as Extension from "@thomasfosterau/effect-biz/Extension";

const Loyalty = Extension.make({
  entity: "Party",
  namespace: "acme.loyalty",
  schema: Schema.Struct({ tier: Schema.Literals(["bronze", "silver", "gold"]) }),
});

const extensions = {
  gold: { "acme.loyalty": { tier: "gold" } },
  bronze: { "acme.loyalty": { tier: "bronze" } },
  none: {},
};

// For a service: `parties.find({ extensions: [best] })`.
const best = Effect.runSync(Loyalty.where({ tier: ["silver", "gold"] }));
console.log(Extension.matches(extensions.gold, [best])); // true
console.log(Extension.matches(extensions.bronze, [best])); // false
console.log(Extension.matches(extensions.none, [best])); // false
```

Every condition must hold. A field can be compared when it is a string, number, boolean, `DateTime.Utc` or `BigDecimal`, or an `Option` of one. There are no ranges, and nothing matches a missing value. A service refuses a condition on an extension that is not registered. In SQL, a condition reads the entity's JSON column: on Postgres one index serves them all, `CREATE INDEX … USING GIN (extensions jsonb_path_ops)`.

## Personal data (`./PersonalData`)

`PersonalData.annotate("contact")` marks a schema as personal data of a class (`identity`, `contact`, `financial`, `employment`, …). `isPersonal` says whether a schema, or anything inside it, is marked, and `redactor` takes what is marked out of a value's JSON. Annotate your extensions too: one that holds personal data is left out of domain events, which are kept and delivered beyond the entity's own store.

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
