/** Unit: what core promises of the services, whatever provider is beneath them, on both surfaces. */
import { layer } from "@effect/vitest";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as HttpPayroll from "@thomasfosterau/effect-biz/payroll/HttpApi";
import * as PayCalendar from "@thomasfosterau/effect-biz/payroll/PayCalendar";
import * as PayCalendars from "@thomasfosterau/effect-biz/payroll/PayCalendars";
import * as PayItem from "@thomasfosterau/effect-biz/payroll/PayItem";
import * as PayItems from "@thomasfosterau/effect-biz/payroll/PayItems";
import * as PaySetups from "@thomasfosterau/effect-biz/payroll/PaySetups";
import * as PayrollRules from "@thomasfosterau/effect-biz/payroll/PayrollRules";
import * as PayrollRpc from "@thomasfosterau/effect-biz/payroll/Rpc";
import * as Testing from "@thomasfosterau/effect-biz/Testing";
import * as Effect from "effect/Effect";
import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Ref from "effect/Ref";
import * as RpcTest from "effect/rpc/RpcTest";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import { expect } from "vite-plus/test";
import { as, day, decimal, money, percent, tenant } from "../catalogue/fixtures.ts";
import { signInTo, surfaces } from "../host.fixtures.ts";
import { callEverything, implementationOf, sampleOf, StandIn } from "../provider.fixtures.ts";
import { authorizer, companies, rules } from "./fixtures.ts";

const services = Layer.mergeAll(
  Layer.effect(
    PayCalendars.PayCalendars,
    Effect.flatMap(
      implementationOf<PayCalendars.Implementation>("PayCalendars"),
      PayCalendars.make,
    ),
  ),
  Layer.effect(
    PayItems.PayItems,
    Effect.flatMap(implementationOf<PayItems.Implementation>("PayItems"), PayItems.make),
  ),
  Layer.effect(
    PaySetups.PaySetups,
    Effect.flatMap(implementationOf<PaySetups.Implementation>("PaySetups"), PaySetups.make),
  ),
).pipe(
  Layer.provideMerge(
    Layer.mergeAll(StandIn.layer, authorizer, companies, PayrollRules.layer([rules])),
  ),
);

const HostApi = HttpApi.make("host").add(HttpPayroll.PayrollGroup);

const host = Layer.merge(
  HttpApiBuilder.group(HostApi, "payroll", (handlers) =>
    handlers.handleAll(HttpPayroll.payrollHandlers),
  ).pipe(HttpRouter.provideRequest(services)),
  PayrollRpc.layer,
).pipe(Layer.provideMerge(surfaces), Layer.provideMerge(services));

const clients = Effect.all(
  {
    http: Testing.httpClient(HostApi, ["payroll"]),
    rpc: RpcTest.makeClient(PayrollRpc.PayrollRpcs),
  },
  { concurrency: 1 },
);

const signIn = (user: string) => signInTo(tenant)(Auth.Entity.ref("User", user));

const everything = Effect.flatMap(clients, (both) =>
  callEverything({ api: HostApi, rpcs: PayrollRpc.PayrollRpcs, clients: both }),
);

const asked = StandIn.use((provider) => Ref.get(provider.asked));

const answering = (answer: PayCalendar.PayCalendar | PayItem.PayItem) =>
  StandIn.use((provider) => Ref.set(provider.answer, answer));

/** The methods that an outcome of {@link everything} names. */
const askedFor = (outcome: string) => outcome.replace(/:.*$/s, "");

/** An item as the provider keeps it. */
const itemOf = (fields: Partial<Pick<PayItem.PayItem, "kind" | "category">>) =>
  Effect.map(
    sampleOf(Schema.Struct(PayItem.PayItem.fields)),
    (item) =>
      new PayItem.PayItem({
        ...item,
        calculation: { _tag: "Amount", amount: Option.none() },
        category: Option.none(),
        ...fields,
      }),
  );

const codeOf = <A, R>(
  call: Effect.Effect<A, { readonly _tag: string; readonly code?: string }, R>,
) =>
  Effect.match(call, {
    onSuccess: () => "Accepted",
    onFailure: ({ _tag, code }) => code ?? _tag,
  });

const allowance: PayItem.CreateInput = {
  code: "TOOLS",
  name: "Tool allowance",
  kind: "allowance",
  category: "tools",
  calculation: { _tag: "Amount", amount: Option.some(money("12.50")) },
};

layer(host, { buildPerTest: true })("payroll over any provider", (it) => {
  it.effect("asks for the same method on each surface", () =>
    Effect.gen(function* () {
      yield* signIn("ana");
      const { http, rpc } = yield* everything;
      // A sample fits few of the rules, so what is worked out from one may fail: that is for the cases below.
      const methods = Record.map(rpc, askedFor);
      expect(methods).toMatchInlineSnapshot(`
        {
          "payroll.pay-calendar.archive": "PayCalendars.archive",
          "payroll.pay-calendar.create": "PayCalendars.create",
          "payroll.pay-calendar.get": "PayCalendars.get",
          "payroll.pay-calendar.list": "PayCalendars.find",
          "payroll.pay-calendar.periods": "PayCalendars.get",
          "payroll.pay-calendar.restore": "PayCalendars.restore",
          "payroll.pay-calendar.update": "PayCalendars.update",
          "payroll.pay-item.archive": "PayItems.archive",
          "payroll.pay-item.create": "",
          "payroll.pay-item.get": "PayItems.get",
          "payroll.pay-item.list": "PayItems.find",
          "payroll.pay-item.restore": "PayItems.restore",
          "payroll.pay-item.treatment": "PayItems.get",
          "payroll.pay-item.update": "PayItems.get, PayItems.update",
          "payroll.pay-setup.get": "PaySetups.get",
          "payroll.pay-setup.period-pay": "PaySetups.periodPay",
          "payroll.pay-setup.set": "PaySetups.set",
        }
      `);
      expect(Record.map(http, askedFor)).toEqual(methods);
    }).pipe(as("ana")),
  );

  it.effect("asks for nothing on behalf of those who may not", () =>
    Effect.gen(function* () {
      yield* signIn("lee");
      const { http, rpc } = yield* everything;
      expect(
        Record.filter({ ...http, ...rpc }, (outcome) => !String.startsWith(": Forbidden")(outcome)),
      ).toEqual({});
    }).pipe(as("ana")),
  );

  it.effect("lists the periods of a calendar on either surface, for ten years at most", () =>
    Effect.gen(function* () {
      yield* signIn("ana");
      const { http, rpc } = yield* clients;
      const calendar = new PayCalendar.PayCalendar({
        ...(yield* sampleOf(Schema.Struct(PayCalendar.PayCalendar.fields))),
        frequency: "monthly",
        startsOn: day("2027-01-01"),
        paymentOffset: 0,
      });
      yield* answering(calendar);
      const { id } = calendar;
      const days = { from: day("2027-02-10"), to: day("2027-02-10") };
      const { periods } = yield* rpc["payroll.pay-calendar.periods"]({ id, days });
      expect(periods).toEqual([
        { number: 2, from: "2027-02-01", to: "2027-02-28", paidOn: "2027-02-28" },
      ]);
      const { meta } = yield* http.payroll["pay-calendar.periods"]({
        params: { id },
        payload: { meta: { days } },
      });
      expect(meta.periods).toEqual(periods);
      const calendars = yield* PayCalendars.PayCalendars;
      expect(
        yield* codeOf(calendars.periods(id, { from: day("2027-01-01"), to: day("2037-02-01") })),
      ).toBe("ValidationError");
      expect(
        yield* codeOf(calendars.periods(id, { from: day("2027-01-02"), to: day("2027-01-01") })),
      ).toBe("ValidationError");
    }).pipe(as("ana")),
  );

  it.effect("checks an item against its company and its country before it is kept", () =>
    Effect.gen(function* () {
      const items = yield* PayItems.PayItems;
      const refused = yield* Effect.forEach(
        [
          { ...allowance, category: "laundry" },
          { ...allowance, kind: "bonus" as const },
          {
            ...allowance,
            calculation: {
              _tag: "Amount" as const,
              amount: Option.some(money("1", Currency.make("NZD"))),
            },
          },
          {
            ...allowance,
            calculation: { _tag: "OrdinaryRate" as const, times: decimal("0") },
          },
        ],
        (input) => codeOf(items.create(input)),
        { concurrency: 1 },
      );
      expect(refused).toEqual([
        "payroll.unknown-category",
        "payroll.unknown-category",
        "payroll.currency-of-company",
        "ValidationError",
      ]);
      expect(yield* asked).toEqual([]);
      yield* signIn("ana");
      const { http, rpc } = yield* clients;
      yield* answering(yield* itemOf({ kind: "allowance" }));
      yield* rpc["payroll.pay-item.create"](allowance);
      yield* http.payroll["pay-item.create"]({
        payload: { data: { type: "pay-items", attributes: allowance } },
        headers: {},
      });
      expect(yield* asked).toEqual(["PayItems.create", "PayItems.create"]);
    }).pipe(as("ana")),
  );

  it.effect("checks a change against the kind that the item has", () =>
    Effect.gen(function* () {
      const items = yield* PayItems.PayItems;
      const item = yield* itemOf({ kind: "overtime" });
      yield* answering(item);
      expect(yield* codeOf(items.update(item.id, { category: Option.some("tools") }))).toBe(
        "payroll.unknown-category",
      );
      expect(
        yield* codeOf(
          items.update(item.id, {
            calculation: {
              _tag: "Percentage",
              percentage: percent("10"),
              of: ["bonus"],
            },
          }),
        ),
      ).toBe("payroll.percentage-of");
      expect(yield* asked).toEqual(["PayItems.get", "PayItems.get"]);
    }).pipe(as("ana")),
  );

  it.effect("says how an item is treated on the day it is paid", () =>
    Effect.gen(function* () {
      yield* signIn("ana");
      const items = yield* PayItems.PayItems;
      const { http, rpc } = yield* clients;
      const bonus = yield* itemOf({ kind: "bonus" });
      yield* answering(bonus);
      const before = yield* rpc["payroll.pay-item.treatment"]({
        id: bonus.id,
        paidOn: day("2026-12-31"),
      });
      const { meta: after } = yield* http.payroll["pay-item.treatment"]({
        params: { id: bonus.id },
        payload: { meta: { paidOn: day("2027-01-01") } },
      });
      expect([before.isPensionable, after.isPensionable]).toEqual([false, true]);
      const vague = yield* itemOf({ kind: "allowance" });
      yield* answering(vague);
      expect(yield* codeOf(items.treatment(vague.id, day("2027-01-01")))).toBe("payroll.untreated");
    }).pipe(as("ana")),
  );
});
