# Assets

The register of what a company owns: its vehicles, machines, tools and computers. It says what each is, where it is, who has it, and what state it is in, now and on any day before.

Every command and read is authorised by effect-auth's `Authorizer`: install `@thomasfosterau/effect-auth`, an optional peer of the package.

## Example

```ts
import { Effect, Option } from "effect";
import * as Address from "@thomasfosterau/effect-biz/Address";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Country from "@thomasfosterau/effect-biz/Country";
import * as NumberSequence from "@thomasfosterau/effect-biz/NumberSequence";
import type * as Asset from "@thomasfosterau/effect-biz/assets/Asset";
import * as Assets from "@thomasfosterau/effect-biz/assets/Assets";

const day = CalendarDate.CalendarDate.make;

const site = (line: string): Asset.Place => ({
  kind: "address",
  address: new Address.Address({
    country: Country.CountryCode.make("AU"),
    lines: [line],
    locality: Option.some("Sydney"),
    subdivision: Option.some("NSW"),
    postcode: Option.some("2000"),
  }),
});

export const whereWasIt = Effect.gen(function* () {
  const assets = yield* Assets.Assets;
  const { id } = yield* assets.create({
    number: NumberSequence.DocumentNumber.make("A-1"),
    category: "tools",
    description: "Concrete saw",
    place: site("1 First St"),
    placedOn: day("2026-02-02"),
  });
  yield* assets.transfer(id, { place: Option.some(site("2 Second St")), on: day("2026-03-02") });

  const inFebruary = yield* assets.placementOn(id, day("2026-02-28"));
  return Option.match(
    Option.flatMap(inFebruary, ({ place }) => place),
    {
      onNone: () => "nobody knows",
      onSome: (place) => (place.kind === "address" ? place.address.lines.join() : "a warehouse"),
    },
  );
});

console.log(Effect.isEffect(whereWasIt)); // true
```

It says nothing of who keeps them. The host provides that:

- **In your own database.** `@thomasfosterau/effect-biz-orm` stores them in Postgres, SQLite or Cloudflare D1. [Its guide](../orm/assets.md) runs this same program.
- **Somewhere else.** Each service has a `make` that takes what a provider does ([Providers](../core/providers.md)).

## An asset

An asset belongs to one company. `create` numbers it by the company's [number sequence](../core/numbering.md) for `Asset.documentType`, or keeps the `number` you give, for what has a label already.

It has a description and a category, and may have a make, a model, a serial number, the last days of its warranty and its insurance, the day the company acquired it, and its cost. The category is a name of your own, such as `"vehicles"`, and depreciation will go by it. The cost is in the company's base currency.

Its status is `in-service`, `under-maintenance` or `idle`, which `setStatus` changes, or `disposed`.

`archive` is for an asset entered by mistake. One that the company had and has no more is disposed of.

### Parts

An asset may be part of another, by its `parentId`: a crane on a truck. Each has a number, a cost and a history of its own, and the cost of the truck does not include the crane's.

An asset can't be part of itself through others, nor of one that is archived or disposed of. What is part of an asset goes where it goes: `transfer` and `dispose` do the same to every part, at any depth. A part may also be moved or disposed of alone.

## Where it is, and who has it

An asset's `place` is a warehouse, with one of its [locations](../inventory/README.md) if you like, or an address. Its `custodianId` is the [employee](../hr/README.md) who has it, and its `departmentId` the department it is for. Each may be unknown.

`transfer` changes them, and leaves as they are those you don't give. It takes the day it happened (`on`), which may be in the past but not before the last transfer.

Nothing of that is forgotten. Each time makes a `Placement`, which is never changed:

- `placements(id)` gives them all, the first first.
- `placementOn(id, day)` gives the one at the end of a day. There is none before the history starts, nor after the asset was disposed of.

The history starts on the day given as `placedOn` when the asset was created, or that day itself.

## Disposing of one

`dispose` takes an asset and its parts off the register: by `sale`, as `scrap`, or as a `write-off` when it was lost or stolen. It takes the last day the company had it, a reason, and what it brought (`proceeds`).

The proceeds are on the asset you dispose of. Each part's own disposal names it (`withId`) and has none, so that proceeds add up over the register.

A disposed asset can still be read and found, and can't be changed, moved or disposed of again. There is no way back: an asset disposed of by mistake is entered anew.

## Files

`AssetFiles` keeps photographs, manuals and receipts with an asset, in core's [attachments](../core/records.md). Reading them takes the same permission as reading the asset, and adding or removing one the same as updating it. A disposed asset still takes files, and an archived one does not.

Serve a file as `./assets/HttpApi` does, with `Attachments.downloadHeaders` and as `application/octet-stream`: its media type is only what the uploader said.

## Permissions

| Action | Allows |
| --- | --- |
| `asset:read`, `asset:list` | Reading assets, their placements and their files. They show who has each, and where: an address may be somebody's home |
| `asset:create`, `asset:update` | Entering assets and changing what is known of them, what they are part of, and their files |
| `asset:set-status` | Saying what state one is in |
| `asset:transfer` | Moving one, and giving it to somebody |
| `asset:dispose` | Taking one off the register |
| `asset:archive`, `asset:restore` | Hiding one entered by mistake, and bringing it back |

## Events

Each command records an event: `assets.asset.created`, `.updated` (with the names of the fields), `.status-changed`, `.transferred`, `.disposed`, `.archived` and `.restored`. Every part that moves or goes has its own.

The module posts nothing to the [ledger](../ledger/README.md). `.transferred` and `.disposed` carry what accounting for assets needs: the day, the category, the cost, the departments before and after, and the proceeds. None carries an address, a description or who has the asset.

## HTTP and RPC

`./assets/HttpApi` has the groups `AssetGroup` and `AssetFileGroup` with their `handlers` and `fileHandlers`, and `./assets/Rpc` the same operations as `AssetRpcs` and `AssetFileRpcs`. Leave out the two groups of files if you keep none. See [APIs](../core/api.md).

## Entry points

| Subpath | Purpose |
| --- | --- |
| `./assets/Asset` | The `Asset` entity, and the inputs of its commands. |
| `./assets/Placement` | Where an asset was from a day on, and who had it. |
| `./assets/AssetFile` | A file kept with an asset. |
| `./assets/AssetEvent` | The domain events its commands record. |
| `./assets/Assets` | The register, its actions, and the `make` and `Implementation` of a provider. |
| `./assets/AssetFiles` | The service of files, with the same. |
| `./assets/HttpApi`, `./assets/Rpc` | The module over JSON:API and RPC. |
