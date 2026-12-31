import { layer } from "@effect/vitest";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Money from "@thomasfosterau/effect-biz/Money";
import type * as PaymentTerm from "@thomasfosterau/effect-biz/payment-terms/PaymentTerm";
import * as PaymentTerms from "@thomasfosterau/effect-biz/payment-terms/PaymentTerms";
import * as Percentage from "@thomasfosterau/effect-biz/Percentage";
import * as Foundation from "@thomasfosterau/effect-biz/sql/Foundation";
import * as Migrator from "@thomasfosterau/effect-biz/sql/Migrator";
import * as SqlOutbox from "@thomasfosterau/effect-biz/sql/SqlOutbox";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as O from "effect/Order";
import * as Result from "effect/Result";
import * as TestClock from "effect/testing/TestClock";
import { expect } from "vite-plus/test";
import * as SqlPaymentTerms from "../../src/payment-terms/PaymentTerms.ts";
import type { Database, On } from "../databases.ts";

const servicesOn = <E>(database: Layer.Layer<Database, E>) =>
  SqlPaymentTerms.layer.pipe(
    Layer.provide([
      EventRecorder.layer.pipe(Layer.provide(SqlOutbox.layer())),
      Authorization.layerPermissive,
    ]),
    Layer.provide(
      Layer.effectDiscard(Effect.orDie(Migrator.run([Foundation.module, SqlPaymentTerms.module]))),
    ),
    Layer.provideMerge(Layer.merge(database, Id.layerSequential)),
  );

const inTenant = <A, E, R>(self: Effect.Effect<A, E, R>) =>
  self.pipe(
    Authorization.withActor(),
    Auth.System.provide("test"),
    Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
  );

const net30: PaymentTerm.CreateInput = {
  code: "Net30",
  name: "30 days",
  instalments: [{ parts: 1, due: { _tag: "Days", days: 30 } }],
  earlyPayment: {
    percentage: new Percentage.Percentage({ value: Decimal.make("2") }),
    days: 10,
  },
};

const total = Money.make(Decimal.make("100"), Currency.make("AUD"));

const dueOn = (code: string) =>
  PaymentTerms.PaymentTerms.use((terms) =>
    terms.schedule({ code, on: CalendarDate.CalendarDate.make("2026-06-10"), total }),
  ).pipe(
    Effect.map((schedule) => schedule.dueOn),
    Effect.catchTag("BusinessRuleViolation", ({ code: rule }) => Effect.succeed(rule)),
  );

/** Every rule of stored payment terms, on one database. */
export const paymentTermsSuite = <E>({ name, database, guard }: On<E>): void =>
  layer(servicesOn(database), { buildPerTest: true })(`payment terms, ${name}`, (it) => {
    it.effect("schedules by code, under the terms as they are now", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const terms = yield* PaymentTerms.PaymentTerms;
        const { id, audit, earlyPayment } = yield* terms.create(net30);
        expect(earlyPayment).toEqual(Option.some(net30.earlyPayment));
        expect(yield* terms.get(id)).toMatchObject({ code: "Net30", earlyPayment });
        expect(yield* dueOn("NET30")).toBe("2026-07-10");
        expect(yield* dueOn("NET60")).toBe("payment-terms.unknown-code");
        const changed = yield* terms.update(id, {
          instalments: [{ parts: 1, due: { _tag: "EndOfMonth", days: 0 } }],
          earlyPayment: Option.none(),
        });
        expect(Option.isNone(changed.earlyPayment)).toBe(true);
        expect(yield* dueOn("Net30")).toBe("2026-06-30");
        const stale = yield* Effect.flip(terms.update(id, { name: "Late" }, audit.version));
        expect(stale._tag).toBe("ConcurrencyConflict");
        // Documents that name archived terms are still due.
        expect(Audit.isArchived(yield* terms.archive(id))).toBe(true);
        expect((yield* terms.find({ search: "net" })).items).toEqual([]);
        expect(yield* dueOn("Net30")).toBe("2026-06-30");
        expect((yield* Effect.flip(terms.create(net30)))._tag).toBe("AlreadyExists");
      }).pipe(inTenant),
    );

    it.effect("gives a code to one, however many ask at once", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const terms = yield* PaymentTerms.PaymentTerms;
        const outcomes = yield* Effect.forEach(
          ["Net30", "NET30", "net30"],
          (code) => Effect.result(terms.create({ ...net30, code })),
          { concurrency: "unbounded" },
        ).pipe(TestClock.withLive);
        expect(
          Array.sort(
            Array.map(
              outcomes,
              Result.match({ onSuccess: () => "Created", onFailure: ({ _tag }) => _tag }),
            ),
            O.String,
          ),
        ).toEqual(["AlreadyExists", "AlreadyExists", "Created"]);
      }).pipe(inTenant),
    );
  });
