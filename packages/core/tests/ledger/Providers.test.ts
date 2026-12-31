import { layer } from "@effect/vitest";
import * as Auth from "@thomasfosterau/effect-auth";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Dispatcher from "@thomasfosterau/effect-biz/Dispatcher";
import * as DomainEvent from "@thomasfosterau/effect-biz/DomainEvent";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Outbox from "@thomasfosterau/effect-biz/Outbox";
import * as Subscriber from "@thomasfosterau/effect-biz/Subscriber";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import { expect } from "vite-plus/test";
import * as Account from "../../src/ledger/Account.ts";
import * as Accounts from "../../src/ledger/Accounts.ts";
import * as Balances from "../../src/ledger/Balances.ts";
import * as JournalRecorder from "../../src/ledger/JournalRecorder.ts";
import * as Journals from "../../src/ledger/Journals.ts";
import * as Providers from "../../src/ledger/Providers.ts";
import * as Testing from "../../src/ledger/Testing.ts";
import { money } from "../catalogue/fixtures.ts";
import { amountOf, asKim, asLee, day, host, inCompany, newChart } from "./fixtures.ts";
import { layerMemory } from "./provider.ts";

/** Which provider each company uses. */
class Choices extends Context.Service<
  Choices,
  Ref.Ref<HashMap.HashMap<Tenancy.CompanyId, "books" | "remote">>
>()("test/Choices") {}

/** How the remote provider's next calls go: it is down, or it posts and its answer is lost. */
class Faults extends Context.Service<Faults, Ref.Ref<ReadonlyArray<"down" | "lost">>>()(
  "test/Faults",
) {}

const outage = new BizError.Unavailable({ service: "Remote" });

/** A ledger on the other side of a network. */
const remote = Layer.effect(
  JournalRecorder.JournalRecorder,
  Effect.gen(function* () {
    const recorder = yield* JournalRecorder.JournalRecorder;
    const faults = yield* Faults;

    const next = Ref.modify(faults, (all) => [Array.head(all), Array.drop(all, 1)]);
    return {
      ...recorder,
      record: Effect.fnUntraced(function* (input) {
        const fault = yield* next;
        if (Option.contains(fault, "down")) return yield* outage;
        const journal = yield* recorder.record(input);

        return Option.contains(fault, "lost") ? yield* outage : journal;
      }),
    };
  }),
).pipe(Layer.provideMerge(layerMemory({ isLesser: true })));

/** The ledger of whichever provider the company chose. */
const chosen = Layer.unwrap(
  Effect.map(Effect.service(Choices), (choices) =>
    Providers.layer({
      providers: { books: layerMemory(), remote },
      choose: Effect.gen(function* () {
        const companyId = yield* Tenancy.currentCompany;
        return yield* Effect.fromOption(
          HashMap.get(yield* Ref.get(choices), companyId),
          () => new BizError.Unavailable({ service: "Ledger" }),
        );
      }),
    }),
  ),
);

const services = chosen.pipe(
  Layer.provideMerge(
    Layer.mergeAll(
      Layer.effect(Choices, Ref.make(HashMap.empty<Tenancy.CompanyId, "books" | "remote">())),
      Layer.effect(Faults, Ref.make<ReadonlyArray<"down" | "lost">>([])),
      Subscriber.layerInboxMemory,
    ),
  ),
  Layer.provideMerge(host),
);

/** Runs a case for a new company that uses a provider. */
const inCompanyOn =
  (name: "books" | "remote") =>
  <A, E, R>(self: Effect.Effect<A, E, R>) =>
    inCompany(
      Effect.gen(function* () {
        const companyId = yield* Tenancy.currentCompany;
        yield* Ref.update(yield* Choices, (all) => HashMap.set(all, companyId, name));
        return yield* self;
      }),
    );

const Sold = DomainEvent.make(
  "test.sale.made",
  Schema.Struct({ debit: Account.AccountId, credit: Account.AccountId }),
);

const today = day("2026-01-05");

/** Posts each sale, as a module does: it knows nothing of who keeps the ledger. */
const posting = Subscriber.make("test.post-sales", [Sold], ({ aggregate, companyId, payload }) =>
  Effect.gen(function* () {
    const recorder = yield* JournalRecorder.JournalRecorder;
    yield* recorder
      .record({
        key: `sale/${aggregate.id}`,
        date: today,
        description: "Sale",
        lines: [
          { accountId: payload.debit, side: "debit", amount: money("10") },
          { accountId: payload.credit, side: "credit", amount: money("10") },
        ],
      })
      .pipe(Tenancy.withCompany(yield* Effect.orDie(Effect.fromOption(companyId))));
  }).pipe(Auth.Authorizer.CurrentPrincipal.provide(Auth.Entity.ref("User", "ana"))),
);

/** Sells something, in accounts of the company's own. */
const sell = Effect.fnUntraced(function* () {
  const { receivable, sales } = yield* newChart();
  const id = yield* Tenancy.currentCompany;
  yield* UnitOfWork.transaction(
    EventRecorder.record(
      Sold.of({
        aggregate: { kind: "Sale", id, version: 1 },
        payload: { debit: receivable.id, credit: sales.id },
      }),
    ),
  );

  return { receivable, sales };
});

/** Delivers every event, three times at most. */
const deliver = Effect.fnUntraced(function* () {
  const dispatcher = yield* Dispatcher.make([yield* posting], {
    maxAttempts: 3,
    backoff: Schedule.spaced(Duration.zero),
  });
  yield* dispatcher.drain;
});

/** What the company's sales come to in its ledger. */
const sold = Balances.Balances.use((balances) =>
  Effect.map(balances.trialBalance({ asAt: today }), ({ rows }) =>
    Array.map(rows, ({ code, debit, credit }) => `${code} ${amountOf(debit)}/${amountOf(credit)}`),
  ),
);
const once = ["110 10/0", "200 0/10"];

/** The company's sales that are not in its ledger, each with why. */
const waiting = Effect.fnUntraced(function* () {
  const outbox = yield* Outbox.Outbox;
  const companyId = yield* Tenancy.currentCompany;
  const all = yield* outbox.undelivered([yield* posting]);

  return Array.filter(all, ({ envelope }) => Option.contains(envelope.companyId, companyId));
});
const reasons = Effect.map(
  waiting(),
  Array.map(({ status, error }) => [status, Option.getOrUndefined(error)?.tag]),
);

/** Sends again what was given up on. */
const sendAgain = Effect.fnUntraced(function* () {
  const outbox = yield* Outbox.Outbox;
  yield* Effect.forEach(yield* waiting(), outbox.redeliver, { concurrency: 1, discard: true });
  yield* deliver();
});

Array.forEach(["books", "remote"] as const, (name) => {
  layer(services, { buildPerTest: true })(`The contract, for a company that chose ${name}`, (it) =>
    Array.forEach(Testing.contract({ denied: asLee, clerk: asKim }), (each) =>
      it.effect(each.name, () => inCompanyOn(name)(each.run)),
    ),
  );

  layer(services, { buildPerTest: true })(`Posting, for a company that chose ${name}`, (it) => {
    it.effect("what the ledger refuses waits, and is posted once it is put right", () =>
      inCompanyOn(name)(
        Effect.gen(function* () {
          const accounts = yield* Accounts.Accounts;
          const { sales } = yield* sell();
          yield* accounts.archive(sales.id);
          yield* deliver();
          expect(yield* sold).toEqual([]);
          expect(yield* reasons).toEqual([["dead", "BusinessRuleViolation"]]);
          yield* accounts.restore(sales.id);
          yield* sendAgain();
          yield* deliver();
          expect(yield* sold).toEqual(once);
          expect(yield* reasons).toEqual([]);
        }),
      ),
    );
  });
});

layer(services, { buildPerTest: true })("Each company's provider", (it) => {
  it.effect("two companies of a tenant post alike, each to its own", () =>
    Effect.gen(function* () {
      const sellAndPost = Effect.fnUntraced(function* () {
        yield* sell();
        yield* deliver();
        expect(yield* sold).toEqual(once);
        return yield* Tenancy.currentCompany;
      });
      const first = yield* inCompanyOn("books")(sellAndPost());
      yield* inCompanyOn("remote")(
        Effect.gen(function* () {
          yield* sellAndPost();
          // The other provider has nothing of the first company's.
          const choices = yield* Choices;
          expect(yield* Tenancy.withCompany(sold, first)).toEqual(once);
          yield* Ref.update(choices, (all) => HashMap.set(all, first, "remote"));
          expect(yield* Tenancy.withCompany(sold, first)).toEqual([]);
        }),
      );
    }),
  );

  it.effect("an outage, and an answer that is lost, post once", () =>
    inCompanyOn("remote")(
      Effect.gen(function* () {
        yield* Ref.set(yield* Faults, ["down", "lost"]);
        yield* sell();
        yield* deliver();
        expect(yield* Ref.get(yield* Faults)).toEqual([]);
        expect(yield* sold).toEqual(once);
        const { items } = yield* Journals.Journals.use((journals) => journals.find({}));
        expect(items).toHaveLength(1);
        expect(yield* reasons).toEqual([]);
      }),
    ),
  );

  it.effect("an outage that outlasts every attempt loses nothing", () =>
    inCompanyOn("remote")(
      Effect.gen(function* () {
        yield* Ref.set(yield* Faults, ["lost", "down", "down"]);
        yield* sell();
        yield* deliver();
        expect(yield* reasons).toEqual([["dead", "Unavailable"]]);
        yield* sendAgain();
        expect(yield* sold).toEqual(once);
        expect(yield* reasons).toEqual([]);
      }),
    ),
  );

  it.effect("nothing is posted for a company that has not chosen", () =>
    Effect.gen(function* () {
      const event = yield* inCompanyOn("books")(sell());
      yield* inCompany(
        Effect.gen(function* () {
          const accounts = yield* Accounts.Accounts;
          expect(yield* Effect.flip(accounts.get(event.sales.id))).toEqual(
            new BizError.Unavailable({ service: "Ledger" }),
          );
          expect(yield* Effect.flip(sold)).toEqual(new BizError.Unavailable({ service: "Ledger" }));
        }),
      );
    }),
  );
});
