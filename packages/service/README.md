# @thomasfosterau/effect-biz-service

**Disclaimer:** This is an experiment. Don't use it in production.

**Not published yet.** The package is `"private": true` until its npm bootstrap and trusted publisher exist; removing `private` (with its first changeset) is the owner's step ([PUBLISHING.md](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/PUBLISHING.md#a-new-package)).

Support tickets for the effect-biz package family: a customer or a guest asks for help, staff answer, and each ticket keeps the conversation, the articles sent and who may see it. Queues, routing, response targets and attachments are not here yet.

## Install

```sh
pnpm add effect @thomasfosterau/effect-biz @thomasfosterau/effect-biz-party @thomasfosterau/effect-biz-service @thomasfosterau/effect-auth
```

`effect` (`^4.2.0`) and `@thomasfosterau/effect-auth` (`>=0.13.0 <0.21.0`) are peers. Every command and read is authorised by effect-auth's `Authorizer`.

## Example

```ts
import { Effect, Layer, Option } from "effect";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as Company from "@thomasfosterau/effect-biz/Company";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Extension from "@thomasfosterau/effect-biz/Extension";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Localisation from "@thomasfosterau/effect-biz/Localisation";
import * as NumberSequence from "@thomasfosterau/effect-biz/NumberSequence";
import * as Outbox from "@thomasfosterau/effect-biz/Outbox";
import * as Rounding from "@thomasfosterau/effect-biz/Rounding";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as PartyRepository from "@thomasfosterau/effect-biz-party/PartyRepository";
import * as Ticket from "@thomasfosterau/effect-biz-service/Ticket";
import * as TicketRepository from "@thomasfosterau/effect-biz-service/TicketRepository";
import * as Tickets from "@thomasfosterau/effect-biz-service/Tickets";

// A company, and how it numbers its tickets.
const setUp = Effect.gen(function* () {
  const { id } = yield* Company.create({
    legalName: "Acme Pty Ltd",
    tradingName: Option.none(),
    registrations: [],
    baseCurrency: Currency.make("AUD"),
    country: Company.CountryCode.make("AU"),
    locale: "en-AU",
    timeZone: "Australia/Sydney",
    fiscalYearStart: new Company.FiscalYearStart({ month: 7, day: 1 }),
    rounding: new Rounding.RoundingPolicy({ mode: "half-even", scale: 2 }),
  });
  yield* NumberSequence.define({
    companyId: id,
    documentType: Ticket.DOCUMENT_TYPE,
    pattern: NumberSequence.Pattern.make("T-{#}"),
  });
  return id;
});

const program = Effect.gen(function* () {
  const tickets = yield* Tickets.Tickets;
  // A contact form's request, from somebody with no account.
  const { ticketId, number } = yield* tickets.openAsGuest({
    subject: "Cannot sign in",
    message: "It says my password is wrong.",
    email: "sam@example.com",
  });
  yield* tickets.addInternalNote(ticketId, "Third one today.");
  yield* tickets.reply(ticketId, { body: "Please try resetting it." });
  yield* tickets.setStatus(ticketId, "resolved");
  yield* tickets.replyAsRequester(ticketId, "It still fails."); // opens it again
  const { status } = yield* tickets.get(ticketId);
  return [number, status];
});

const layer = Tickets.layer.pipe(
  Layer.provide([
    TicketRepository.layerMemory,
    PartyRepository.layerMemory,
    Extension.layerEmpty,
    Authorization.layerPermissive, // allows everything: give your own policies instead
  ]),
  Layer.provideMerge(Layer.mergeAll(NumberSequence.layerMemory, EventRecorder.layer)),
  Layer.provideMerge(Layer.mergeAll(Company.layerMemory, UnitOfWork.layerMemory)),
  Layer.provideMerge(Layer.mergeAll(Outbox.layerMemory, Id.layer, Localisation.layerDefault)),
);

Effect.runPromise(
  Effect.flatMap(setUp, (companyId) => Tenancy.withCompany(program, companyId)).pipe(
    Effect.provide(layer),
    Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
    Authorization.withActor(),
    Auth.System.provide("example"),
  ),
).then(console.log); // ["T-0001", "open"]
```

The [guide](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/service/tickets.md) has the customer's side: signed-in customers who see only their own tickets.

## Entry points

| Subpath | Purpose |
| --- | --- |
| `./Tickets` | The `Tickets` service, for staff and the host: `open`, `openAsGuest`, `update`, `reply`, `addInternalNote`, `assign`, `setStatus`, `linkArticle`, `linkRequester` and the reads, each authorised, validated and recorded; `layer`. |
| `./CustomerTickets` | The `CustomerTickets` service, for a signed-in customer: `open`, `get`, `find`, `messages` and `reply`, showing only what they may see; `layer`. |
| `./Ticket` | The `Ticket` and `TicketMessage` entities, what they hold, and the commands' inputs. |
| `./TicketAccess` | The `ticket:*` action catalogue, the ready-made customer policies, and the resolver they read tickets through. |
| `./TicketEvent` | The domain events the commands record. |
| `./TicketSubscriber` | The subscriber that moves a merged party's tickets to the party that replaced it. |
| `./TicketRepository` | The persistence ports, their `TicketQuery`, and `layerMemory`. |
| `./Sql` | The repositories over Postgres, SQLite and Cloudflare D1: the tables' migrations (`module`) and `layer`. |
| `./HttpApi` | Both services over JSON:API, as a staff group and a customer group. Needs `@thomasfosterau/effect-jsonapi`. |
| `./Rpc` | Both services over `effect/rpc`, as a staff group and a customer group. |

## Links

- [effect-biz](https://github.com/thomasfosterau/effect-biz): the package family, its roadmap and the core's conventions.

## License

MIT © Thomas Foster
