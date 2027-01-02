# Gift cards and store credit

Money that a company owes somebody in goods. A gift card may be spent by whoever has its code, and store credit by one customer. Both are a `StoredValue`, and the `StoredValues` service changes them.

## Example

```ts
import { Effect } from "effect";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as Money from "@thomasfosterau/effect-biz/Money";
import type * as CardCode from "@thomasfosterau/effect-biz/pos/CardCode";
import * as StoredValues from "@thomasfosterau/effect-biz/pos/StoredValues";

const aud = (amount: string) => Money.make(Decimal.make(amount), Currency.make("AUD"));

// The code is `Redacted`: print or send it now, as nothing can say it again.
export const sellCard = (saleId: string) =>
  StoredValues.StoredValues.use((values) =>
    values.issueCard({ amount: aud("50"), about: { entityKind: "Sale", entityId: saleId } }),
  );

// Hold first, finish the sale, and then spend. A sale that fails gives the money back.
export const payWithCard = <A, E, R>(
  saleId: string,
  code: CardCode.Given,
  finish: Effect.Effect<A, E, R>,
) =>
  Effect.gen(function* () {
    const values = yield* StoredValues.StoredValues;
    const about = { entityKind: "Sale", entityId: saleId };
    const { id } = yield* values.lookUp(code);
    yield* values.hold(id, { about, amount: aud("30"), code });
    const sale = yield* finish.pipe(Effect.tapError(() => values.release(id, about)));
    yield* values.spend(id, about);

    return sale;
  });

console.log(StoredValues.actions.action("hold")); // "stored-value:hold"
```

## Balances

A balance is the sum of its entries, which `entries` lists and nothing changes:

| Entry | What it is | Command |
| --- | --- | --- |
| `issued` | money put on it: a card sold, credit given, goods returned | `issueCard`, `giveCredit`, `add` |
| `spent` | goods it paid for | `spend` |
| `refunded` | money paid out of it | `refund` |
| `expired` | what was left after its last day | `expireDue`, and `add` to one that has expired |

An entry and its event name the document it was for (`about`), such as a sale. Where there was none, they name the card or credit itself. Find entries by a document with `entries({ eq: { entityKind, entityId } })`.

Each has one currency, and amounts are in whole coins of it. `giveCredit` makes a credit apart from any the customer has; to put more on one they have, `add` to it.

## Holding and spending

`hold` sets an amount aside for a sale, `spend` pays the sale with it, and `release` gives it back. Each sale has one hold on a card at most, and each of the three may be sent again without a second effect.

- **No more is held than there is** (`pos.insufficient-balance`), however many tills ask at once, so a balance is never below zero. The refusal does not say how much there is. `StoredValue.availableAt` works it out from the card.
- **A hold lapses after 15 minutes.** Another sale may then take the money. Where none has, `spend` still works.
- **A sale is paid once** (`pos.already-spent`). For goods that come back, `add` the money again.

## Codes

A gift card's code is 16 letters and digits that nobody can guess (80 random bits).

- **It is in the answer to `issueCard` and nowhere else.** A provider keeps only its SHA-256 digest. The card has the last four characters, `ending`, to tell cards apart by. No event, error or log line has the code.
- **`lookUp` takes all of it**, in any case and with any spaces. `hold` takes it too, so that staff who can list the cards can't spend them. Any other is refused (`pos.unknown-code`).
- **A lost answer:** `issueCard` takes no idempotency key over HTTP, as answering it again would mean keeping the code. Find the card by its document, `block` it, and issue another.
- **A lost card:** `block` it, `refund` what is left, and issue another for as much.

Over HTTP the code is only ever in a body. Keep bodies of `/stored-values/*` out of the host's own logs, and limit how often a client may call `look-up`.

## Expiry

The law on expiry differs by country, so nothing expires until the company says so:

```ts
import { Effect, Option } from "effect";
import * as StoredValueExpiry from "@thomasfosterau/effect-biz/pos/StoredValueExpiry";

// Gift cards last three years from when money was last put on them.
export const configure = StoredValueExpiry.StoredValueExpiry.use((expiry) =>
  expiry.configure({ giftCardMonths: Option.some(36) }),
);

console.log(Effect.isEffect(configure)); // true
```

- It counts from the next money put on a card or credit. The last day of those there are (`expiresOn`) stays, and `add` never makes it sooner.
- A card may be spent to the end of its last day in the company's time zone. After that a hold is refused (`pos.expired`), and a hold that was made before still pays.
- **Run `expireDue` once a day** for each company. It takes what is left off those whose last day has passed, for the ledger to hear of. What a sale is holding waits for the next run.

## Permissions

`stored-value:*` has `issue`, `give`, `add`, `read`, `list` (entries too), `look-up`, `hold` (and release), `spend`, `refund`, `block` (and unblock) and `expire`. `give`, `add` and `refund` make money or pay it out, so they may be a supervisor's alone. `stored-value-expiry:*` has `read` and `configure`.

## Events

`pos.stored-value.issued`, `spent`, `refunded` and `expired` have the amount and the document. What the company owes goes up by the first and down by the other three. `blocked` and `unblocked` have neither, and a hold records no event. `pos.stored-value-expiry.configured` has the company's settings.
