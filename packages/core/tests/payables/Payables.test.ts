/** Unit: what core promises of the service, whatever provider is beneath it. */
import { layer } from "@effect/vitest";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Ref from "effect/Ref";
import * as RpcTest from "effect/rpc/RpcTest";
import { expect } from "vite-plus/test";
import * as Authorization from "../../src/Authorization.ts";
import * as Currency from "../../src/Currency.ts";
import * as Identifier from "../../src/Identifier.ts";
import * as Localisation from "../../src/Localisation.ts";
import * as Party from "../../src/party/Party.ts";
import type * as Ageing from "../../src/payables/Ageing.ts";
import * as PayablesHttpApi from "../../src/payables/HttpApi.ts";
import * as Payables from "../../src/payables/Payables.ts";
import * as PayableRecorder from "../../src/payables/PayableRecorder.ts";
import * as PaymentBatches from "../../src/payables/PaymentBatches.ts";
import * as PayeeAccounts from "../../src/payables/PayeeAccounts.ts";
import * as PayablesRpc from "../../src/payables/Rpc.ts";
import * as Tenancy from "../../src/Tenancy.ts";
import * as Testing from "../../src/Testing.ts";
import { as, company, tenant } from "../catalogue/fixtures.ts";
import { signInTo, surfaces } from "../host.fixtures.ts";
import { callEverything, implementationOf, StandIn } from "../provider.fixtures.ts";

/** Ana does everything; Lee does nothing. */
const authorizer = Layer.orDie(
  Auth.Authorizer.Authorizer.layer({
    policies: [
      Auth.Policy.permit({
        id: "ana-manages",
        principal: Auth.Policy.eq(Auth.Entity.ref("User", "ana")),
      }),
    ],
    model: Authorization.model({
      principals: ["User"],
      catalogues: [Payables.actions, PayeeAccounts.actions, PaymentBatches.actions],
    }),
  }),
);

/** A country whose account numbers have eight digits. */
const examplia: Localisation.Locale = {
  identifierSchemes: [
    {
      scheme: "XX.ACCOUNT",
      normalise: (value) => value.replaceAll(" ", ""),
      validate: (value) => /^\d{8}$/.test(value),
    },
  ],
};

const services = Layer.mergeAll(
  Layer.effect(
    Payables.Payables,
    Effect.flatMap(implementationOf<Payables.Implementation>("Payables"), Payables.make),
  ),
  Layer.effect(
    PayeeAccounts.PayeeAccounts,
    Effect.flatMap(
      implementationOf<PayeeAccounts.Implementation>("PayeeAccounts"),
      PayeeAccounts.make,
    ),
  ),
  Layer.effect(
    PayableRecorder.PayableRecorder,
    Effect.flatMap(
      implementationOf<PayableRecorder.Implementation>("PayableRecorder"),
      PayableRecorder.make,
    ),
  ),
  Layer.effect(
    PaymentBatches.PaymentBatches,
    Effect.flatMap(
      implementationOf<PaymentBatches.Implementation>("PaymentBatches"),
      PaymentBatches.make,
    ),
  ),
).pipe(
  Layer.provideMerge(Layer.mergeAll(StandIn.layer, authorizer, Localisation.layer([examplia]))),
);

const HostApi = HttpApi.make("host").add(PayablesHttpApi.PayableGroup);

const host = Layer.merge(
  HttpApiBuilder.group(HostApi, "payables", (handlers) =>
    handlers.handleAll(PayablesHttpApi.payableHandlers),
  ).pipe(HttpRouter.provideRequest(services)),
  PayablesRpc.layer,
).pipe(Layer.provideMerge(surfaces), Layer.provideMerge(services));

const clients = Effect.all(
  {
    http: Testing.httpClient(HostApi, ["payables"]),
    rpc: RpcTest.makeClient(PayablesRpc.PayableRpcs),
  },
  { concurrency: 1 },
);

const ageing = (input: Ageing.AgeingInput) =>
  Payables.Payables.use((payables) => payables.ageing(input)).pipe(Tenancy.withCompany(company));

const number = "1234 5678";

/** Enters an account whose name, number or bank is as given. */
const add = ({ holder = "Clay Pty Ltd", value = number, bank = "0000 0001" }) =>
  PayeeAccounts.PayeeAccounts.use((accounts) =>
    accounts.add({
      payeeId: Party.PartyId.make("0190a6e4-1c2d-7abc-8def-0000000000a1"),
      currency: Currency.make("AUD"),
      details: Redacted.make({
        holder,
        account: new Identifier.Identifier({ scheme: "XX.ACCOUNT", value }),
        bank: new Identifier.Identifier({ scheme: "XX.ACCOUNT", value: bank }),
      }),
    }),
  ).pipe(Tenancy.withCompany(company));

const asked = StandIn.use((provider) => Ref.get(provider.asked));

layer(host, { buildPerTest: true })("payables over any provider", (it) => {
  it.effect("asks for the same method on each surface", () =>
    Effect.gen(function* () {
      yield* signInTo(tenant)(Auth.Entity.ref("User", "ana"));
      const { http, rpc } = yield* callEverything({
        api: HostApi,
        rpcs: PayablesRpc.PayableRpcs,
        clients: yield* clients,
      });
      expect(rpc).toEqual({
        "payables.payable.get": "Payables.get",
        "payables.payable.list": "Payables.find",
        "payables.payable.hold": "Payables.hold",
        "payables.payable.release": "Payables.release",
        "payables.payable.ageing": "Payables.ageing",
        "payables.payee-account.add": "PayeeAccounts.add",
        "payables.payee-account.get": "PayeeAccounts.get",
        "payables.payee-account.list": "PayeeAccounts.find",
        "payables.payee-account.verify": "PayeeAccounts.verify",
        "payables.payee-account.retire": "PayeeAccounts.retire",
        "payables.payee-account.reveal": "PayeeAccounts.reveal",
        "payables.payment-batch.create": "PaymentBatches.create",
        "payables.payment-batch.get": "PaymentBatches.get",
        "payables.payment-batch.list": "PaymentBatches.find",
        "payables.payment-batch.update": "PaymentBatches.update",
        "payables.payment-batch.submit": "PaymentBatches.submit",
        "payables.payment-batch.revise": "PaymentBatches.revise",
        "payables.payment-batch.cancel": "PaymentBatches.cancel",
        "payables.payment-batch.export": "PaymentBatches.export",
        "payables.payment-batch.confirm": "PaymentBatches.confirm",
        "payables.payment-batch.return-payment": "PaymentBatches.returnPayment",
      });
      expect(http).toEqual(rpc);
    }).pipe(as("ana")),
  );

  it.effect("asks for nothing when the caller may not, or the bands are out of order", () =>
    Effect.gen(function* () {
      expect((yield* Effect.flip(ageing({}).pipe(as("lee"))))._tag).toBe("Forbidden");
      const unordered = ageing({ bands: [60, 30] }).pipe(as("ana"));
      expect((yield* Effect.flip(unordered))._tag).toBe("ValidationError");
      expect(yield* asked).toEqual([]);
    }),
  );

  it.effect("records what is owed for those who may, and never for another payable", () =>
    Effect.gen(function* () {
      const cancel = (entityKind: string) =>
        PayableRecorder.PayableRecorder.use((recorder) =>
          recorder.cancel({ entityKind, entityId: "EXP-12" }),
        ).pipe(Tenancy.withCompany(company));
      const refusals = [
        yield* Effect.flip(cancel("ExpenseClaim").pipe(as("lee"))),
        yield* Effect.flip(cancel("Payable").pipe(as("ana"))),
      ];
      expect(Array.map(refusals, ({ _tag }) => _tag)).toEqual(["Forbidden", "ValidationError"]);
      expect(yield* asked).toEqual([]);
      yield* cancel("ExpenseClaim").pipe(as("ana"));
      expect(yield* asked).toEqual(["PayableRecorder.cancel"]);
    }),
  );

  it.effect("refuses an account that its scheme does, without repeating what was entered", () =>
    Effect.gen(function* () {
      const wrong = yield* Effect.flip(add({ value: "1234 567" }).pipe(as("ana")));
      const nowhere = yield* Effect.flip(add({ bank: "77" }).pipe(as("ana")));
      const blank = yield* Effect.flip(add({ holder: " Clay Pty Ltd" }).pipe(as("ana")));
      expect([String(wrong), String(nowhere), String(blank)]).toEqual([
        "ValidationError: details.account.value: Not a valid XX.ACCOUNT",
        "ValidationError: details.bank.value: Not a valid XX.ACCOUNT",
        "ValidationError: details.value: Expected a valid value",
      ]);
      expect((yield* Effect.flip(add({}).pipe(as("lee"))))._tag).toBe("Forbidden");
      expect(yield* asked).toEqual([]);
      yield* add({}).pipe(as("ana"));
      expect(yield* asked).toEqual(["PayeeAccounts.add"]);
    }),
  );
});
