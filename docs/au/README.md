# Australia

Australia's rules for a host that does business there. Core's modules know no country: they ask its [localisation ports](../core/localisation.md), and this is what answers for Australia. Nothing uses it until you provide it.

| Module | What it has |
| --- | --- |
| `./au/Australia` | `layer`, the localisation ports for Australia alone, and `locale`, to list beside other countries' |
| `./au/Identifiers` | ABN, ACN, ARBN and tax file number: checking and writing them |
| `./au/AbnLookup` | The port that asks the Australian Business Register who an ABN belongs to |

## Example

```ts
import { Effect, Result } from "effect";
import * as Identifier from "@thomasfosterau/effect-biz/Identifier";
import * as Localisation from "@thomasfosterau/effect-biz/Localisation";
import * as Australia from "@thomasfosterau/effect-biz/au/Australia";
import * as Identifiers from "@thomasfosterau/effect-biz/au/Identifiers";

// List other countries' locales beside it, or use `Australia.layer` alone.
const layer = Localisation.layer([Australia.locale]);

const program = Effect.gen(function* () {
  const { parse } = yield* Identifier.IdentifierSchemes;
  const abn = Result.getOrThrow(
    parse(new Identifier.Identifier({ scheme: "AU.ABN", value: "51 824 753 556" })),
  );
  return [abn.value, Identifiers.format(abn.value)];
});

console.log(Effect.runSync(program.pipe(Effect.provide(layer)))); // ["51824753556", "51 824 753 556"]
```

## Identifiers

With the locale provided, every identifier that a party, a company or an employee is given is checked when it is written:

| Scheme    | What it is                        | Digits | Check                    |
| --------- | --------------------------------- | ------ | ------------------------ |
| `AU.ABN`  | Australian Business Number        | 11     | Weighted sum, modulus 89 |
| `AU.ACN`  | Australian Company Number         | 9      | Weighted sum, modulus 10 |
| `AU.ARBN` | Australian Registered Body Number | 9      | As an ACN's              |
| `AU.TFN`  | Tax file number                   | 9      | Weighted sum, modulus 11 |

Spaces and hyphens are dropped, and the digits alone are stored. `Identifiers.format` puts the spaces back.

A number that passes is well formed. It may still belong to nobody, or to somebody else: ask the register. Identifiers stored before you provided the locale are not checked again until they are next written.

**Keep tax file numbers out of parties and companies.** The law limits who may ask for one and what for, and a party's identifiers are plain values in the database that anyone who may read the party sees. An eight-digit number, which some organisations hold, is refused, and so are the codes that stand for no number in a report to the tax office, such as `111 111 111`.

## Looking up an ABN

`AbnLookup` finds a registration by ABN or by ACN or ARBN, and searches by name. It says who holds the number, whether it is active, and since when they have been registered for GST. The package has no adapter: fill the port with one over [ABN Lookup's web services](https://abr.business.gov.au/Tools/WebServices), which are free but need a key. `AbnLookup.layer` answers from the registrations you give it, for tests.

A sole trader's registration has a person's name in it, so treat what comes back as personal data.
