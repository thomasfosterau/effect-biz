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

Its status is `in-service`, `under-maintenance` or `idle`, which `setStatus` changes, or else `disposed` or `merged`.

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

## From stock

`Acquisitions.capitalise` makes an asset of goods in [inventory](../inventory/README.md), and takes them out of stock in the same unit of work. The goods are either of:

- **A line of a stock receipt.** All that was accepted of it becomes one asset. Calling it again for the same line gives the same asset and changes nothing. Give the location if the goods were moved since they came.
- **Some of what is in a location**, by variant, quantity and lot.

The asset costs what the goods were worth as they left, by the company's valuation method, so that what inventory is worth less is what the asset cost, to the cent. A serial number goes with the goods. The day the asset was acquired is the day the goods came, or today, unless you give one.

In the [ledger](../inventory/ledger.md), such goods go to the purpose `inventory.capitalised` and not to cost of goods sold. Map an account of the kind `asset` to it in each company that does this. A landed cost that comes later is not added to the asset.

It refuses goods that were not accepted, are set aside for somebody, or were issued before they came in, when their cost is still a guess.

## Splitting and merging

`split` takes some of an asset, and of its cost, out of it as an asset of its own: the engine of a truck, or one of five laptops that came on one line. The new asset is part of the old one, or stands beside it (`as: "separate"`), where it is and with the day it was acquired. Say what it costs: the rest stays with the old one.

`merge` makes other assets one with an asset, which takes their costs and their parts. They stay to be read, with the status `merged`, the asset they went into, and no cost.

So what all assets cost stays the same whatever is split, merged or disposed of. For that, an asset that came from stock or a split can't be archived nor its cost edited, and assets whose cost is known don't merge with those whose cost is not.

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
| `asset:split`, `asset:merge` | Dividing and joining assets, and what they cost. Merging needs it on each asset |
| `asset:capitalise` | Making assets of stock, which needs no permission on the stock itself |
| `asset:archive`, `asset:restore` | Hiding one entered by mistake, and bringing it back |

## Events

Each command records an event: `assets.asset.created`, `.updated` (with the names of the fields), `.status-changed`, `.transferred`, `.capitalised`, `.split`, `.merged`, `.disposed`, `.archived` and `.restored`. Every part that moves or goes has its own.

The module posts nothing to the [ledger](../ledger/README.md). `.capitalised`, `.split`, `.merged`, `.transferred` and `.disposed` carry what accounting for assets needs: the day, the category, the cost, the departments before and after, and the proceeds. None carries an address, a description or who has the asset.

## HTTP and RPC

`./assets/HttpApi` has the groups `AssetGroup`, `AcquisitionGroup` and `AssetFileGroup` with their `handlers`, `acquisitionHandlers` and `fileHandlers`, and `./assets/Rpc` the same operations as `AssetRpcs`, `AcquisitionRpcs` and `AssetFileRpcs`. Leave out the groups of files if you keep none, and those of acquisitions if you have no stock. See [APIs](../core/api.md).

## Entry points

| Subpath | Purpose |
| --- | --- |
| `./assets/Asset` | The `Asset` entity, and the inputs of its commands. |
| `./assets/Placement` | Where an asset was from a day on, and who had it. |
| `./assets/AssetFile` | A file kept with an asset. |
| `./assets/AssetEvent` | The domain events its commands record. |
| `./assets/Assets` | The register, its actions, and the `make` and `Implementation` of a provider. |
| `./assets/Acquisitions` | The service that makes assets of stock, with the same. |
| `./assets/AssetFiles` | The service of files, with the same. |
| `./assets/HttpApi`, `./assets/Rpc` | The module over JSON:API and RPC. |
