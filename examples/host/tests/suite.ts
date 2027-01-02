/** The flows a host has to get right, over real HTTP, on whichever database the suite is given. */
import { expect } from "vite-plus/test";
import type * as Vitest from "@effect/vitest";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as Auth from "@thomasfosterau/effect-auth";
import * as AuditTrail from "@thomasfosterau/effect-biz/AuditTrail";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Country from "@thomasfosterau/effect-biz/Country";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Money from "@thomasfosterau/effect-biz/Money";
import * as Percentage from "@thomasfosterau/effect-biz/Percentage";
import * as Quantity from "@thomasfosterau/effect-biz/Quantity";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as ActivityStatements from "@thomasfosterau/effect-biz/au/ActivityStatements";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as Identifier from "@thomasfosterau/effect-biz/Identifier";
import * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as Filter from "@thomasfosterau/effect-jsonapi/Filter";
import * as WebhookSignature from "@thomasfosterau/effect-biz/WebhookSignature";
import * as Destination from "@thomasfosterau/effect-biz/webhooks/Destination";
import * as LedgerLink from "@thomasfosterau/effect-biz/inventory/LedgerLink";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HttpApiClient from "effect/http-api/HttpApiClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpServer from "effect/http/HttpServer";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Redacted from "effect/Redacted";
import * as References from "effect/References";
import * as Schedule from "effect/Schedule";
import * as Access from "../src/Access.ts";
import * as Demo from "../src/Demo.ts";
import * as Host from "../src/Host.ts";
import * as HttpApis from "../src/HttpApis.ts";
import * as Seed from "../src/Seed.ts";

/** The host with its demo data, on a port of its own. It still needs a database. */
export const host = Layer.effectDiscard(Seed.run).pipe(
  Layer.provideMerge(Host.layer({ pollInterval: "50 millis" })),
  Layer.provide(Layer.succeed(Access.Directory, Demo.accounts)),
  // The tests receive webhooks on this machine, which nothing else may be sent to.
  Layer.provide(
    Layer.succeed(Destination.AllowedDestinations, { http: true, networks: ["127.0.0.0/8"] }),
  ),
  Layer.provideMerge(NodeHttpServer.layerTest),
  Layer.provide(Layer.succeed(References.MinimumLogLevel, "Error")),
);

const headersOf = (
  { id }: Auth.Entity.EntityRef,
  companyId: Tenancy.CompanyId = Demo.australia,
) => ({ "x-tenant-id": Demo.tenantId, "x-company-id": companyId, "x-user-id": id });

/** Requests as somebody, for one of the companies. */
export const requestsOf = (principal: Auth.Entity.EntityRef, companyId?: Tenancy.CompanyId) =>
  HttpClient.mapRequest(HttpClientRequest.setHeaders(headersOf(principal, companyId)));

/** A typed client of the host's API, as somebody. */
export const as = (principal: Auth.Entity.EntityRef, companyId?: Tenancy.CompanyId) =>
  HttpApiClient.make(HttpApis.HostApi, { transformClient: requestsOf(principal, companyId) });

const headers = {};
const quantity = (count: string) =>
  new Quantity.Quantity({ amount: Decimal.make(count), unit: Quantity.UnitCode.make("EA") });
const about = (version: number) => ({ payload: { meta: { version } } });

/** Asks again until the relay has done its part. */
const eventually = <A, E, R>(ask: Effect.Effect<A, E, R>) =>
  Effect.retry(ask, { schedule: Schedule.spaced("50 millis"), times: 200 });

/** What Lee sells: a quotation for two desks, less a discount when one is given. */
export const quote = Effect.fnUntraced(function* (
  options: {
    readonly companyId?: Tenancy.CompanyId;
    readonly discount?: string;
    readonly key?: string;
  } = {},
) {
  const { companyId, discount, key } = options;
  const lee = yield* as(Demo.lee, companyId);
  const { data: customers } = yield* lee.parties["party.list"]({ query: { role: "customer" } });
  const { data: products } = yield* lee.catalogue["product.list"]({ query: {} });
  const customer = yield* Effect.fromOption(Array.head(customers));
  const desk = yield* Effect.fromOption(
    Array.findFirst(products, ({ attributes }) => attributes.name === "Oak desk"),
  );
  const { data } = yield* lee.quotations["quotation.create"]({
    headers: key === undefined ? headers : { "idempotency-key": key },
    payload: {
      data: {
        type: "quotations",
        attributes: {
          customerId: customer.id,
          lines: [{ variantId: desk.attributes.variants[0].id, quantity: quantity("2") }],
          ...(discount !== undefined && {
            discount: {
              off: {
                _tag: "Percentage",
                percentage: new Percentage.Percentage({ value: Decimal.make(discount) }),
              },
              reason: "Floor stock",
            },
          }),
        },
      },
    },
  });

  return { lee, quotation: data };
});

/** Enters where a payee is paid, as somebody. */
const enterAccount = Effect.fnUntraced(function* (
  { payables }: Effect.Success<ReturnType<typeof as>>,
  payeeId: Party.PartyId,
) {
  const { data } = yield* payables["payee-account.add"]({
    headers,
    payload: {
      data: {
        type: "payee-accounts",
        attributes: {
          payeeId,
          currency: Currency.make("AUD"),
          details: Redacted.make({
            holder: "Lamps Pty Ltd",
            account: new Identifier.Identifier({ scheme: "IBAN", value: "XX00123456789012" }),
          }),
        },
      },
    },
  });

  return data;
});

/** Says yes to what waits for it, as Kim. */
const approve = Effect.fnUntraced(function* (entityId: string) {
  const kim = yield* as(Demo.kim);
  const { data: pending } = yield* kim.approvals["request.pending"]({ query: {} });
  const request = yield* Effect.fromOption(
    Array.findFirst(pending, ({ attributes }) => attributes.document.entityId === entityId),
  );
  yield* kim.approvals["request.approve"]({
    params: { id: request.id },
    payload: { meta: { version: request.meta?.version ?? 1 } },
  });
});

/** Somebody else's server, which takes webhooks: its URL, and what it was sent. */
const receive = Effect.fn("receive")(function* () {
  const received = yield* Queue.unbounded<{
    readonly headers: HttpServerRequest.HttpServerRequest["headers"];
    readonly body: string;
  }>();
  const server = Context.get(
    yield* Layer.build(Layer.fresh(NodeHttpServer.layerTest)),
    HttpServer.HttpServer,
  );
  yield* server.serve(
    Effect.gen(function* () {
      const { headers: given, text } = yield* HttpServerRequest.HttpServerRequest;
      yield* Queue.offer(received, { headers: given, body: yield* text });

      return HttpServerResponse.empty({ status: 204 });
    }),
  );

  return { url: HttpServer.formatAddress(server.address), received };
});

/** The cases every database has to pass. */
export const flows = (it: Vitest.Vitest.MethodsNonLive<Layer.Success<typeof host>>) => {
  it.effect("goes from a quotation to a shipment and its invoice", () =>
    Effect.gen(function* () {
      const { lee, quotation } = yield* quote();
      const params = { id: quotation.id };
      yield* lee.quotations["quotation.send"]({ params, ...about(1) });
      yield* lee.quotations["quotation.accept"]({ params, payload: { meta: { version: 2 } } });
      const orders = lee["sales-orders"];
      const { data: draft } = yield* orders["sales-order.create-from-quotation"]({
        headers,
        params,
        payload: { meta: { version: 3 } },
      });
      const order = { params: { id: draft.id } };
      const { data: confirmed } = yield* orders["sales-order.confirm"]({ ...order, ...about(1) });
      expect(confirmed.attributes).toMatchObject({ number: "SO-0001", status: "confirmed" });

      // It shows the tax that the company's rules give: 10% of what it comes to.
      const { total, tax, payable } = confirmed.attributes.totals;
      const amounts = Array.map([total, ...Option.toArray(tax), payable], ({ amount }) =>
        BigDecimal.format(amount),
      );
      expect(amounts).toEqual(["1380", "138", "1518"]);

      // It is to be paid as the customer's profile says, in the terms that finance keeps.
      const code = yield* Effect.fromOption(confirmed.attributes.paymentTerms);
      const { meta } = yield* lee["payment-terms"]["terms.schedule"]({
        payload: {
          meta: {
            code,
            on: CalendarDate.CalendarDate.make("2028-01-31"),
            total: confirmed.attributes.totals.total,
          },
        },
      });
      expect([code, meta.dueOn]).toEqual(["NET30", "2028-03-01"]);

      // The relay hands the order to inventory, which sets two desks aside to ship.
      const { data: warehouses } = yield* lee.warehouses["warehouse.list"]({ query: {} });
      const warehouse = yield* Effect.fromOption(Array.head(warehouses));
      const { shipments } = lee;
      const { data: shipment } = yield* eventually(
        shipments["shipment.create"]({
          headers,
          payload: {
            data: {
              type: "shipments",
              attributes: { warehouseId: warehouse.id, documentIds: [draft.id] },
            },
          },
        }),
      );
      const parcel = { params: { id: shipment.id } };
      yield* shipments["shipment.pick"]({ ...parcel, ...about(1) });
      yield* shipments["shipment.pack"]({ ...parcel, ...about(2) });
      const { data: sent } = yield* shipments["shipment.ship"]({ ...parcel, ...about(3) });
      expect(sent.attributes).toMatchObject({ number: "SH-0001", status: "shipped" });

      // Nobody asks for the invoice: the relay hands the shipment to the subscriber that does.
      const invoiced = yield* eventually(
        Effect.flatMap(orders["sales-order.get"]({ ...order, query: {} }), ({ data }) =>
          Effect.map(Effect.fromOption(Array.head(data.attributes.invoiceRequests)), (request) => ({
            status: data.attributes.status,
            requests: data.attributes.invoiceRequests.length,
            charges: Array.map(request.charges, ({ amount }) => BigDecimal.format(amount.amount)),
          })),
        ),
      );
      expect(invoiced).toEqual({ status: "fulfilled", requests: 1, charges: ["1380"] });

      // So does what drafts it. Lee issues it: it is taxed, and due as the customer's terms say.
      const { currency, customerId, lines: ordered } = confirmed.attributes;
      const { invoicing } = lee;
      const bill = yield* eventually(
        Effect.flatMap(invoicing["invoice.list"]({ query: { sourceId: draft.id } }), ({ data }) =>
          Effect.fromOption(Array.head(data)),
        ),
      );
      const { data: issued } = yield* invoicing["invoice.issue"]({
        params: { id: bill.id },
        payload: { meta: { date: CalendarDate.CalendarDate.make("2028-01-31"), version: 1 } },
      });
      expect(issued.attributes).toMatchObject({ status: "issued", dueOn: "2028-03-01" });
      expect(BigDecimal.format(issued.attributes.total.amount)).toBe("1518");
      const { data: ofOrder } = yield* invoicing["invoice.list"]({ query: { sourceId: draft.id } });
      expect(Array.map(ofOrder, ({ attributes }) => attributes.number)).toEqual([
        Option.some("INV-0001"),
      ]);

      // The order hears its number.
      const requests = yield* orders["sales-order.get"]({ ...order, query: {} }).pipe(
        Effect.map(({ data }) =>
          Array.map(data.attributes.invoiceRequests, ({ status, reference }) => [
            status,
            Option.getOrNull(reference),
          ]),
        ),
        Effect.filterOrFail((found) => found[0]?.[0] === "invoiced"),
        eventually,
      );
      expect(requests).toEqual([["invoiced", "INV-0001"]]);

      const page = yield* lee.pages["invoice.page"]({ params: { id: bill.id } });
      expect(page).toContain("<title>Invoice INV-0001</title>");

      // The relay posts it, to the accounts that the company maps.
      const posting = yield* invoicing["invoice.posting"]({
        params: { id: bill.id },
        query: {},
      }).pipe(
        Effect.filterOrFail((answer) => answer.meta.status === "posted"),
        eventually,
      );
      expect(posting.meta.journalIds).toHaveLength(1);

      // One of the desks is credited again, in part.
      const [billed] = issued.attributes.lines;
      const credited = yield* Effect.fromOption(Option.fromUndefinedOr(billed));
      const { data: note } = yield* invoicing["credit-note.create"]({
        headers,
        payload: {
          data: {
            type: "credit-notes",
            attributes: {
              invoiceId: bill.id,
              lines: [{ lineId: credited.id, amount: Money.make(Decimal.make("100"), currency) }],
            },
          },
        },
      });
      yield* invoicing["credit-note.issue"]({
        params: { id: note.id },
        payload: { meta: { date: CalendarDate.CalendarDate.make("2028-02-01"), version: 1 } },
      });
      const { data: left } = yield* invoicing["invoice.get"]({
        params: { id: bill.id },
        query: {},
      });
      expect(
        Option.map(left.attributes.credited, ({ amount }) => BigDecimal.format(amount)),
      ).toEqual(Option.some("110"));

      // The rest is owed from then on, and is in the ageing.
      const { data: owing } = yield* lee.receivables["receivable.list"]({
        query: { filter: Filter.eq("entityId", bill.id) },
      }).pipe(
        Effect.filterOrFail(({ data }) =>
          Array.some(data, ({ attributes: { outstanding } }) =>
            BigDecimal.equals(outstanding.amount, BigDecimal.fromBigInt(1408n)),
          ),
        ),
        eventually,
      );
      expect(Array.map(owing, ({ attributes }) => attributes.dueOn)).toEqual(["2028-03-01"]);
      const { meta: aged } = yield* lee.receivables["receivable.ageing"]({
        payload: {
          meta: {
            asAt: CalendarDate.CalendarDate.make("2028-03-02"),
            customerId: issued.attributes.customerId,
          },
        },
      });
      expect(
        Array.map(aged.rows, ({ overdue: [first] }) =>
          Option.map(Option.fromUndefinedOr(first), ({ amount }) => BigDecimal.format(amount)),
        ),
      ).toEqual([Option.some("1408")]);

      // The customer pays it, and the relay says so on the invoice.
      yield* lee.receivables["customer-payment.record"]({
        headers,
        payload: {
          data: {
            type: "customer-payments",
            attributes: {
              customerId: issued.attributes.customerId,
              amount: Money.make(Decimal.make("1408"), currency),
              method: "bank-transfer",
              date: CalendarDate.CalendarDate.make("2028-03-03"),
              allocatedTo: "earliest-due",
            },
          },
        },
      });
      const { data: paid } = yield* invoicing["invoice.get"]({
        params: { id: bill.id },
        query: {},
      }).pipe(
        Effect.filterOrFail(({ data }) => Option.isSome(data.attributes.paidOn)),
        eventually,
      );
      expect(paid.attributes.paidOn).toEqual(Option.some("2028-03-03"));
      const { meta: statement } = yield* lee.receivables["receivable.statement"]({
        payload: {
          meta: {
            customerId: issued.attributes.customerId,
            from: CalendarDate.CalendarDate.make("2028-03-03"),
            to: CalendarDate.CalendarDate.make("2028-03-31"),
          },
        },
      });
      expect(
        Array.map(statement.accounts, ({ opening, closing }) =>
          Array.map([opening, closing], ({ amount }) => BigDecimal.format(amount)),
        ),
      ).toEqual([["1408", "0"]]);

      // The quarter's activity statement has what was billed, less what was credited in it.
      const activity = yield* ActivityStatements.prepare({
        from: CalendarDate.CalendarDate.make("2028-01-01"),
        to: CalendarDate.CalendarDate.make("2028-03-31"),
      }).pipe(
        Authorization.withActor(),
        Auth.Authorizer.CurrentPrincipal.provide(Demo.lee),
        Tenancy.withCompany(Demo.australia),
        Tenancy.withTenant(Demo.tenantId),
      );
      expect(
        Array.flatMap(activity.figures, ({ label, reported, entries }) =>
          Array.isReadonlyArrayNonEmpty(entries)
            ? [[label, BigDecimal.format(reported.amount), entries.length]]
            : [],
        ),
      ).toEqual([
        ["G1", "1408", 2],
        ["1A", "128", 2],
      ]);

      const { data: levels } = yield* lee.inventory["stock.levels"]({ query: {} });
      expect(Array.map(levels, ({ attributes }) => BigDecimal.format(attributes.onHand))).toContain(
        "18",
      );

      // The relay posted what stock is worth, less the desks that left, to the ledger.
      const { ledger } = yield* LedgerLink.reconcile().pipe(
        Effect.filterOrFail(({ differences }) => !Array.isReadonlyArrayNonEmpty(differences)),
        eventually,
        Authorization.withActor(),
        Auth.Authorizer.CurrentPrincipal.provide(Demo.lee),
        Tenancy.withCompany(Demo.australia),
        Tenancy.withTenant(Demo.tenantId),
      );
      expect(BigDecimal.format(ledger.amount)).toBe("8740");

      // And it added up what left the warehouse.
      const { "stock-reports": reports } = lee;
      const shipped = yield* reports["movements.query"]({
        payload: {
          meta: {
            companyId: Demo.australia,
            dimensions: ["warehouseId", "variantId"],
            measures: ["out", "moves"],
            in: { kind: ["issue"] },
          },
        },
      }).pipe(
        Effect.map((answer) => answer.meta.items),
        Effect.filterOrFail(Array.isReadonlyArrayNonEmpty),
        eventually,
      );
      const desk = yield* Effect.flatMap(Effect.fromOption(Array.head(ordered)), ({ variantId }) =>
        Effect.fromOption(variantId),
      );
      expect(shipped).toMatchObject([{ warehouseId: warehouse.id, variantId: desk, moves: 1 }]);
      expect(shipped[0].out).toEqual(Decimal.make("2"));

      // And what the customer ordered.
      const { "sales-reports": sales } = lee;
      const booked = yield* sales["bookings.query"]({
        payload: {
          meta: {
            companyId: Demo.australia,
            dimensions: ["customerId", "variantId", "unit"],
            measures: ["quantity", "lines"],
          },
        },
      }).pipe(
        Effect.map((answer) => answer.meta.items),
        Effect.filterOrFail(Array.isReadonlyArrayNonEmpty),
        eventually,
      );
      expect(booked).toMatchObject([{ customerId, variantId: Option.some(desk), lines: 1 }]);
      expect(booked[0].quantity).toEqual(Decimal.make("2"));

      // The relay kept a trail of what happened to the quotation.
      const trail = yield* AuditTrail.AuditTrail;
      const happened = yield* Tenancy.withTenant(
        trail.of({ entityKind: "Quotation", entityId: quotation.id }),
        Demo.tenantId,
      );
      expect(Array.map(happened.items, ({ type }) => type)).toEqual([
        "sales.quotation.created",
        "sales.quotation.sent",
        "sales.quotation.accepted",
        "sales.quotation.converted",
      ]);

      // So does the customer's timeline, which nobody had to write to.
      const { data: history } = yield* lee.activities["timeline.for-party"]({
        params: { id: quotation.attributes.customerId },
        query: {},
      });
      expect(Array.map(history, ({ attributes }) => attributes.entryType)).toEqual(
        expect.arrayContaining([
          "sales.order-fulfilled",
          "sales.order-confirmed",
          "sales.quotation-accepted",
          "sales.quotation-sent",
        ]),
      );
    }),
  );

  // It waits for somebody else, who answers in the workflow module.
  it.effect("holds a low price until it is approved", () =>
    Effect.gen(function* () {
      const { lee, quotation } = yield* quote({ discount: "30" });
      const send = lee.quotations["quotation.send"]({ params: { id: quotation.id }, ...about(1) });
      expect(yield* Effect.flip(send)).toMatchObject({ code: "sales.approval-pending" });

      const kim = yield* as(Demo.kim);
      const { data: pending } = yield* kim.approvals["request.pending"]({ query: {} });
      const request = yield* Effect.fromOption(
        Array.findFirst(
          pending,
          ({ attributes }) => attributes.document.entityId === `${quotation.id}@1`,
        ),
      );
      yield* kim.approvals["request.approve"]({
        params: { id: request.id },
        payload: { meta: { version: request.meta?.version ?? 1 } },
      });
      const { data: sent } = yield* send;
      expect(sent.attributes.status).toBe("sent");
    }),
  );

  it.effect("has a manager approve what a supplier charges for an order, and pays it", () =>
    Effect.gen(function* () {
      const lee = yield* as(Demo.lee);
      const { data: suppliers } = yield* lee.parties["party.list"]({ query: { role: "supplier" } });
      const supplier = yield* Effect.fromOption(Array.head(suppliers));
      const orders = lee["purchase-orders"];
      const unitPrice = Money.make(Decimal.make("99.99"), Currency.make("AUD"));
      const { data: order } = yield* orders["purchase-order.create"]({
        headers,
        payload: {
          data: {
            type: "purchase-orders",
            attributes: {
              supplierId: supplier.id,
              lines: [{ description: "Desk lamp", quantity: quantity("3"), unitPrice }],
            },
          },
        },
      });
      const bought = { params: { id: order.id } };
      yield* orders["purchase-order.submit"]({ ...bought, ...about(1) });
      yield* orders["purchase-order.send"]({ ...bought, ...about(2) });
      const { data: history } = yield* lee.activities["timeline.for-party"]({
        params: { id: supplier.id },
        query: {},
      });
      expect(Array.map(history, ({ attributes }) => attributes.entryType)).toContain(
        "purchasing.order-sent",
      );

      const line = yield* Effect.fromOption(Array.head(order.attributes.lines));
      const { data: draft } = yield* lee.bills["bill.create"]({
        headers,
        payload: {
          data: {
            type: "bills",
            attributes: {
              supplierId: supplier.id,
              supplierNumber: "INV-7",
              date: CalendarDate.CalendarDate.make("2026-06-30"),
              lines: [
                {
                  order: { orderId: order.id, lineId: line.id, part: "goods" },
                  quantity: quantity("3"),
                },
              ],
            },
          },
        },
      });
      const { number, dueOn, total } = draft.attributes;
      // With 10% on top, and on the 20th of the next month, as the seed has it.
      expect([number, dueOn, BigDecimal.format(total.amount)]).toEqual([
        "BILL-0001",
        "2026-07-20",
        "329.97",
      ]);

      const bill = { params: { id: draft.id } };
      yield* lee.bills["bill.submit"]({ ...bill, ...about(1) });
      yield* approve(draft.id);
      yield* lee.bills["bill.get"]({ ...bill, query: {} }).pipe(
        Effect.filterOrFail(({ data }) => data.attributes.status === "approved"),
        eventually,
      );
      // Nothing had arrived, which is why Kim was asked. The order hears of the bill.
      yield* orders["purchase-order.get"]({ ...bought, query: {} }).pipe(
        Effect.filterOrFail(({ data }) =>
          Array.some(data.attributes.lines, ({ billed }) => BigDecimal.isPositive(billed)),
        ),
        eventually,
      );

      // It is owed from then on, and is in the ageing.
      const owed = yield* lee.payables["payable.list"]({
        query: { filter: Filter.eq("entityId", draft.id) },
      }).pipe(
        Effect.flatMap(({ data }) => Effect.fromOption(Array.head(data))),
        eventually,
      );
      expect([owed.attributes.reference, owed.attributes.dueOn]).toEqual(["INV-7", "2026-07-20"]);
      const { meta } = yield* lee.payables["payable.ageing"]({
        payload: { meta: { asAt: owed.attributes.date, payeeId: supplier.id } },
      });
      expect(Array.map(meta.rows, ({ total: all }) => BigDecimal.format(all.amount))).toEqual([
        "329.97",
      ]);

      // The relay posts what is owed to the supplier.
      yield* lee.ledger["account.trial-balance"]({
        payload: { meta: { asAt: CalendarDate.CalendarDate.make("2026-06-30") } },
      }).pipe(
        Effect.filterOrFail(({ meta: posted }) =>
          Array.some(
            posted.rows,
            ({ code, credit }) =>
              code === "2-1100" && BigDecimal.format(credit.amount) === "329.97",
          ),
        ),
        eventually,
      );

      // Lee pays what is owed, once Kim agrees, and Ana takes the file to the bank.
      const ana = yield* as(Demo.ana);
      const { id: accountId } = yield* enterAccount(lee, supplier.id);
      yield* ana.payables["payee-account.verify"]({ params: { id: accountId }, ...about(1) });
      const { data: batch } = yield* lee.payables["payment-batch.create"]({
        headers,
        payload: {
          data: {
            type: "payment-batches",
            attributes: {
              payables: [{ payableId: owed.id }],
              accounts: [accountId],
              payOn: CalendarDate.CalendarDate.make("2026-07-20"),
            },
          },
        },
      });
      const paid = { params: { id: batch.id } };
      yield* lee.payables["payment-batch.submit"]({ ...paid, ...about(1) });
      yield* approve(batch.id);
      const { data: agreed } = yield* lee.payables["payment-batch.get"]({
        ...paid,
        query: {},
      }).pipe(
        Effect.filterOrFail(({ data }) => data.attributes.status === "approved"),
        eventually,
      );
      const version = agreed.meta?.version ?? 1;
      const now = { ...paid, ...about(version) };
      expect(yield* Effect.flip(lee.payables["payment-batch.export"](now))).toMatchObject({
        _tag: "Forbidden",
      });
      const { meta: file } = yield* ana.payables["payment-batch.export"](now);
      expect([file.name, Redacted.value(file.content)]).toEqual([
        "PAY-0001.txt",
        "Lamps Pty Ltd\tXX00123456789012\t329.97\tINV-7",
      ]);
      yield* ana.payables["payment-batch.confirm"]({ ...paid, ...about(version + 1) });
      const { data: settled } = yield* lee.payables["payable.get"]({
        params: { id: owed.id },
        query: {},
      });
      expect(settled.attributes.status).toBe("settled");

      // The relay posts it too: nothing is owed any more, and the bank has less.
      yield* lee.ledger["account.trial-balance"]({
        payload: { meta: { asAt: CalendarDate.CalendarDate.make("2026-07-20") } },
      }).pipe(
        Effect.filterOrFail(
          ({ meta: posted }) =>
            Array.some(
              posted.rows,
              ({ code, credit }) =>
                code === "1-1100" && BigDecimal.format(credit.amount) === "329.97",
            ) && !Array.some(posted.rows, ({ code }) => code === "2-1100"),
        ),
        eventually,
      );
    }),
  );

  it.effect("asks whoever somebody reports to, as HR has it now", () =>
    Effect.gen(function* () {
      const [ana, kim, lee] = yield* Effect.all([as(Demo.ana), as(Demo.kim), as(Demo.lee)], {
        concurrency: 1,
      });
      const asked = Effect.fnUntraced(function* () {
        const requisitions = lee["purchase-requisitions"];
        const { data } = yield* requisitions["purchase-requisition.create"]({
          headers,
          payload: {
            data: {
              type: "purchase-requisitions",
              attributes: {
                lines: [
                  {
                    description: "Van hire",
                    quantity: quantity("1"),
                    estimatedPrice: Money.make(Decimal.make("1200"), Currency.make("AUD")),
                  },
                ],
              },
            },
          },
        });
        yield* requisitions["purchase-requisition.submit"]({
          params: { id: data.id },
          ...about(1),
        });
        const pendingOf = ({ approvals }: typeof lee) =>
          Effect.map(approvals["request.pending"]({ query: {} }), ({ data: pending }) =>
            Array.some(pending, ({ attributes }) =>
              attributes.document.entityId.startsWith(data.id),
            ),
          );
        return yield* Effect.all({ ana: pendingOf(ana), kim: pendingOf(kim) }, { concurrency: 1 });
      });
      // Kim heads Lee's department.
      expect(yield* asked()).toEqual({ ana: false, kim: true });

      const denied = yield* Effect.flip(lee.hr["employee.list"]({ query: {} }));
      expect(denied._tag).toBe("Forbidden");
      const { data: departments } = yield* lee.hr["department.list"]({ query: {} });
      const sales = yield* Effect.fromOption(
        Array.findFirst(departments, ({ attributes }) => attributes.companyId === Demo.australia),
      );
      const { data: members } = yield* ana.hr["employee.list"]({
        query: { departmentId: sales.id },
      });
      const member = yield* Effect.fromOption(Array.head(members));
      const params = { id: member.id };
      const { data: managers } = yield* ana.hr["employee.managers"]({ params, query: {} });
      const boss = yield* Effect.fromOption(Array.last(managers));
      expect(Array.map(managers, ({ attributes }) => attributes.number)).toEqual([
        "E-0002",
        "E-0001",
      ]);

      yield* ana.hr["employee.assign"]({
        params,
        payload: { meta: { managerId: Option.some(boss.id), version: member.meta?.version ?? 0 } },
      });
      expect(yield* asked()).toEqual({ ana: true, kim: false });
    }),
  );

  // Ana hires somebody on a contract. The relay starts the checklist for who starts.
  it.effect("starts the checklist of somebody new, and keeps what they are employed on", () =>
    Effect.gen(function* () {
      const [ana, lee] = yield* Effect.all([as(Demo.ana), as(Demo.lee)], { concurrency: 1 });
      const startsOn = CalendarDate.CalendarDate.make("2026-08-03");
      const { data: person } = yield* ana.parties["party.create"]({
        headers,
        payload: {
          data: {
            type: "parties",
            attributes: {
              details: new Party.Person({
                givenName: "Noa",
                familyName: Option.some("Example"),
                preferredName: Option.none(),
              }),
            },
          },
        },
      });
      const { data: template } = yield* ana.hr["checklist-template.create"]({
        headers,
        payload: {
          data: {
            type: "checklist-templates",
            attributes: {
              kind: "onboarding",
              name: "First week",
              tasks: [{ title: "Order a laptop", role: "it", dueAfter: -7, documents: [] }],
            },
          },
        },
      });
      const { data: employee } = yield* ana.hr["employee.hire"]({
        headers,
        payload: { data: { type: "employees", attributes: { partyId: person.id, startsOn } } },
      });

      const query = { filter: Filter.eq("employeeId", employee.id), isOpen: "true" } as const;
      const started = yield* eventually(
        Effect.flatMap(ana.hr["checklist.list"]({ query }), ({ data }) =>
          Effect.fromOption(Array.head(data)),
        ),
      );
      expect(started.attributes.templateId).toBe(template.id);
      const [{ id: taskId }] = started.attributes.tasks;
      const { data: done } = yield* ana.hr["checklist.complete-task"]({
        params: { id: started.id, taskId },
        payload: { meta: { version: 1 } },
      });
      expect(done.attributes.nextDueOn).toEqual(Option.none());

      const { data: contract } = yield* ana.hr["contract.start"]({
        headers,
        payload: {
          data: {
            type: "employment-contracts",
            attributes: {
              employeeId: employee.id,
              startsOn,
              terms: {
                employmentType: "casual",
                hours: { perWeek: Decimal.zero, pattern: Option.none() },
                pay: {
                  per: "hour",
                  rate: Money.make(Decimal.make("32.5"), Currency.make("AUD")),
                  award: Option.none(),
                },
              },
            },
          },
        },
      });
      const denied = yield* Effect.flip(
        lee.hr["contract.get"]({ params: { id: contract.id }, query: {} }),
      );
      expect(denied._tag).toBe("Forbidden");

      const { data: annual } = yield* ana.leave["leave-type.create"]({
        headers,
        payload: {
          data: {
            type: "leave-types",
            attributes: {
              code: "annual",
              name: "Annual leave",
              unit: "hour",
              rule: "example.four-weeks",
              isPaid: true,
              isPaidOut: true,
            },
          },
        },
      });
      // A casual's contract has no hours, so payroll says what was worked.
      const { meta: accrued } = yield* ana.leave["entry.accrue"]({
        payload: {
          meta: {
            days: { from: startsOn, to: startsOn },
            employees: [
              { employeeId: employee.id, hours: [{ on: startsOn, hours: Decimal.make("6.5") }] },
            ],
          },
        },
      });
      expect(Array.map(accrued.entries, ({ leaveTypeId }) => leaveTypeId)).toEqual([annual.id]);
      const owed = { payload: { meta: { asOf: startsOn } } };
      const { meta: liability } = yield* ana.leave["balance.liability"](owed);
      expect(liability.liabilities).toMatchObject([
        { employeeId: employee.id, balance: Decimal.make("0.5"), value: Option.some({}) },
      ]);
      const unseen = yield* Effect.flip(lee.leave["balance.liability"](owed));
      expect(unseen._tag).toBe("Forbidden");
    }),
  );

  // Ana enters it, as an admin. Who approves it is the company's policy, and the relay brings back what Kim says.
  it.effect("takes the days of Christmas leave that are worked, once a manager approves it", () =>
    Effect.gen(function* () {
      const [ana, lee] = yield* Effect.all([as(Demo.ana), as(Demo.lee)], { concurrency: 1 });
      const { data: employees } = yield* ana.hr["employee.list"]({ query: {} });
      const employee = yield* Effect.fromOption(
        Array.findFirst(employees, ({ attributes }) => attributes.number === "E-0003"),
      );
      const day = (on: string) => CalendarDate.CalendarDate.make(on);
      const hours = Decimal.make("7.6");
      yield* ana.hr["contract.start"]({
        headers,
        payload: {
          data: {
            type: "employment-contracts",
            attributes: {
              employeeId: employee.id,
              startsOn: day("2026-07-01"),
              terms: {
                employmentType: "full-time",
                hours: { perWeek: Decimal.make("38"), pattern: Option.none() },
                pay: {
                  per: "hour",
                  rate: Money.make(Decimal.make("32.5"), Currency.make("AUD")),
                  award: Option.none(),
                },
                region: Option.some({
                  country: Country.CountryCode.make("AU"),
                  subdivision: "NSW",
                }),
              },
            },
          },
        },
      });
      const { data: unpaid } = yield* ana.leave["leave-type.create"]({
        headers,
        payload: {
          data: {
            type: "leave-types",
            attributes: {
              code: "unpaid",
              name: "Unpaid leave",
              unit: "hour",
              isPaid: false,
              whenShort: "allow",
            },
          },
        },
      });

      const requests = ana["leave-requests"];
      const { data: asked } = yield* requests["request.create"]({
        headers,
        payload: {
          data: {
            type: "leave-requests",
            attributes: {
              employeeId: employee.id,
              leaveTypeId: unpaid.id,
              from: day("2026-12-24"),
              to: day("2026-12-29"),
            },
          },
        },
      });
      // Christmas Day, and Monday for Boxing Day, which was a Saturday.
      const away = [
        { on: day("2026-12-24"), hours },
        { on: day("2026-12-29"), hours },
      ];
      expect(asked.attributes.days).toMatchObject(away);

      const params = { id: asked.id };
      yield* requests["request.submit"]({ params, ...about(1) });
      yield* approve(asked.id);
      yield* eventually(
        Effect.flatMap(requests["request.get"]({ params, query: {} }), ({ data }) =>
          data.attributes.status === "approved" ? Effect.void : Effect.fail("waiting"),
        ),
      );
      const { meta } = yield* requests["request.calendar"]({
        payload: { meta: { days: { from: day("2026-12-01"), to: day("2026-12-31") } } },
      });
      expect(meta.absences).toEqual([{ requestId: asked.id, employeeId: employee.id, days: away }]);

      const unseen = yield* Effect.flip(
        lee["leave-requests"]["request.get"]({ params, query: {} }),
      );
      expect(unseen._tag).toBe("Forbidden");
    }),
  );

  // Staff enter where a supplier is paid. An admin sees the number, and checks it.
  it.effect("keeps a supplier's bank account, which an admin verifies", () =>
    Effect.gen(function* () {
      const lee = yield* as(Demo.lee);
      const ana = yield* as(Demo.ana);
      const { data: suppliers } = yield* lee.parties["party.list"]({ query: { role: "supplier" } });
      const supplier = yield* Effect.fromOption(Array.head(suppliers));
      const entered = yield* enterAccount(lee, supplier.id);
      expect([entered.attributes.status, entered.attributes.ending]).toEqual([
        "unverified",
        "9012",
      ]);
      const account = { params: { id: entered.id } };
      const seen = { ...account, payload: { meta: {} } };
      const refused = yield* Effect.flip(lee.payables["payee-account.reveal"](seen));
      expect(refused).toMatchObject({ _tag: "Forbidden" });
      const { meta } = yield* ana.payables["payee-account.reveal"](seen);
      expect(Redacted.value(meta.details).account.value).toBe("XX00123456789012");
      const { data: verified } = yield* ana.payables["payee-account.verify"]({
        ...account,
        ...about(1),
      });
      expect(verified.attributes.status).toBe("verified");

      // What is wrong with a request is said without what was in it.
      const client = Effect.map(HttpClient.HttpClient, requestsOf(Demo.lee));
      const answer = yield* (yield* client).execute(
        HttpClientRequest.post("/payee-accounts").pipe(
          HttpClientRequest.bodyText(
            `{"data":{"type":"payee-accounts","attributes":{"payeeId":"${supplier.id}","currency":"AUD","details":{"holder":" Lamps","account":{"scheme":"IBAN","value":998877}}}}}`,
            "application/vnd.api+json",
          ),
        ),
      );
      const said = yield* answer.text;
      expect(said).toContain("holder");
      expect(said).not.toMatch(/Lamps|998877/);
    }),
  );

  // Each company has books of its own, although one tenant has both.
  it.effect("has something made, which staff may order without a say over the stock", () =>
    Effect.gen(function* () {
      const lee = yield* as(Demo.lee);
      const { data: products } = yield* lee.catalogue["product.list"]({ query: {} });
      const desk = yield* Effect.fromOption(
        Array.findFirst(products, ({ attributes }) => attributes.name === "Oak desk"),
      );
      const { data: made } = yield* lee.catalogue["product.create"]({
        headers,
        payload: {
          data: {
            type: "products",
            attributes: {
              name: "Painted desk",
              kind: "stocked",
              baseUnit: Quantity.UnitCode.make("EA"),
              isManufacturable: true,
            },
          },
        },
      });
      const variantId = made.attributes.variants[0].id;
      const { data: bill } = yield* lee.manufacturing["bill-of-materials.create"]({
        headers,
        payload: {
          data: {
            type: "bills-of-materials",
            attributes: {
              variantId,
              quantity: quantity("1"),
              components: [{ variantId: desk.attributes.variants[0].id, quantity: quantity("1") }],
            },
          },
        },
      });
      yield* lee.manufacturing["bill-of-materials.activate"]({
        params: { id: bill.id },
        ...about(1),
      });
      // Half an hour each, at 40 dollars an hour.
      const { data: bench } = yield* lee["work-centres"]["work-centre.create"]({
        headers,
        payload: {
          data: {
            type: "work-centres",
            attributes: {
              code: "PAINT",
              name: "Paint shop",
              hoursPerDay: Decimal.make("8"),
              rates: { labour: Money.make(Decimal.make("40"), Currency.make("AUD")) },
            },
          },
        },
      });
      const { data: routing } = yield* lee.routings["routing.create"]({
        headers,
        payload: {
          data: {
            type: "routings",
            attributes: {
              variantId,
              quantity: quantity("1"),
              operations: [
                { code: "PAINT", workCentreId: bench.id, runMinutes: Decimal.make("30") },
              ],
            },
          },
        },
      });
      yield* lee.routings["routing.activate"]({ params: { id: routing.id }, ...about(1) });
      const { data: warehouses } = yield* lee.warehouses["warehouse.list"]({ query: {} });
      const warehouse = yield* Effect.fromOption(Array.head(warehouses));
      const orders = lee["work-orders"];
      const { data: planned } = yield* orders["work-order.create"]({
        headers,
        payload: {
          data: {
            type: "work-orders",
            attributes: { variantId, warehouseId: warehouse.id, quantity: quantity("2") },
          },
        },
      });
      const { data: released } = yield* orders["work-order.release"]({
        params: { id: planned.id },
        ...about(1),
      });
      expect(released.attributes).toMatchObject({ number: "WO-0001", status: "released" });

      // Nothing is promised of the two, so the plan is to cancel them.
      const plans = lee["planning-runs"];
      const { data: run } = yield* plans["planning-run.run"]({
        headers,
        payload: {
          data: { type: "planning-runs", attributes: { warehouseId: warehouse.id } },
        },
      });
      const { data: lines } = yield* plans["plan-line.list"]({
        params: { id: run.id },
        query: {},
      });
      expect(
        Array.map(
          Array.filter(lines, ({ attributes }) => attributes.variantId === variantId),
          ({ attributes }) => [attributes.kind, attributes.supply],
        ),
      ).toEqual([
        ["cancel", Option.some({ kind: "work-order", documentId: planned.id, lineId: planned.id })],
      ]);

      const { data: produced } = yield* orders["work-order.produce"]({
        params: { id: planned.id },
        payload: {
          meta: { version: 2, lines: [{ quantity: quantity("2") }], takesComponents: true },
        },
      });
      yield* orders["work-order.report"]({
        params: { id: planned.id },
        payload: { meta: { version: 3, operation: "PAINT", minutes: Decimal.make("90") } },
      });
      const { data: completed } = yield* orders["work-order.complete"]({
        params: { id: planned.id },
        ...about(4),
      });
      const { data: closed } = yield* orders["work-order.close"]({
        params: { id: planned.id },
        ...about(5),
      });
      expect(
        Array.map([produced, completed, closed], ({ attributes }) => attributes.status),
      ).toEqual(["in-progress", "completed", "closed"]);

      // It took half an hour too long. The relay posts that, and nothing is left in progress.
      const { meta: cost } = yield* orders["work-order.cost"]({ params: { id: planned.id } });
      expect(BigDecimal.format(cost.difference.amount)).toBe("20");
      const ledgerOf = lee.ledger["account.trial-balance"]({
        payload: { meta: { asAt: CalendarDate.CalendarDate.make("2100-12-31") } },
      }).pipe(
        Effect.map(({ meta }) =>
          Array.flatMap(meta.rows, ({ code, debit, credit }) =>
            Array.contains(["1-1400", "5-1500", "5-1600"], code)
              ? [[code, BigDecimal.format(BigDecimal.subtract(debit.amount, credit.amount))]]
              : [],
          ),
        ),
        Effect.filterOrFail((rows) => Array.some(rows, ([code]) => code === "5-1600")),
        eventually,
      );
      expect(yield* ledgerOf).toEqual([
        ["5-1500", "-60"],
        ["5-1600", "20"],
      ]);
    }),
  );

  it.effect("configures a product, and has one made for an order that was confirmed", () =>
    Effect.gen(function* () {
      const lee = yield* as(Demo.lee);
      const { data: products } = yield* lee.catalogue["product.list"]({ query: {} });
      const desk = yield* Effect.fromOption(
        Array.findFirst(products, ({ attributes }) => attributes.name === "Oak desk"),
      );
      const { data: made } = yield* lee.catalogue["product.create"]({
        headers,
        payload: {
          data: {
            type: "products",
            attributes: {
              name: "Desk to order",
              kind: "stocked",
              baseUnit: Quantity.UnitCode.make("EA"),
              isManufacturable: true,
            },
          },
        },
      });
      yield* lee.catalogue["product.activate"]({ params: { id: made.id }, ...about(1) });
      yield* lee.configurator["product.create"]({
        headers,
        payload: {
          data: {
            type: "configurable-products",
            attributes: {
              productId: made.id,
              groups: [
                {
                  _tag: "Options",
                  code: "base",
                  name: "Base",
                  options: [
                    {
                      code: "oak",
                      name: "Oak",
                      effects: {
                        components: [
                          {
                            variantId: desk.attributes.variants[0].id,
                            quantity: { _tag: "Value", value: Decimal.make("1") },
                            unit: Quantity.UnitCode.make("EA"),
                          },
                        ],
                      },
                    },
                  ],
                },
              ],
            },
          },
        },
      });
      const choices = [{ group: "base", options: ["oak"] }];
      const { meta } = yield* lee.configurator.configure({
        payload: { meta: { productId: made.id, choices } },
      });
      expect(meta.configuration.description).toBe("Base Oak");
      expect(Option.map(meta.billOfMaterials, ({ status }) => status)).toEqual(
        Option.some("active"),
      );
      const unpriced = yield* Effect.flip(
        lee.configurator.configure({
          payload: {
            meta: { productId: made.id, choices, pricing: { currency: Currency.make("AUD") } },
          },
        }),
      );
      // The catalogue knows the configuration, and no list has a price for the desk.
      expect(unpriced).toMatchObject({ code: "catalogue.no-price" });

      const { data: lists } = yield* lee.pricing["price-list.list"]({ query: {} });
      const list = yield* Effect.fromOption(
        Array.findFirst(lists, ({ attributes }) => attributes.currency === "AUD"),
      );
      const each = Money.make(Decimal.make("900"), Currency.make("AUD"));
      yield* lee.pricing["price-list-item.create"]({
        headers,
        payload: {
          data: {
            type: "price-list-items",
            attributes: {
              priceListId: list.id,
              targetKind: "product",
              targetId: made.id,
              unit: Quantity.UnitCode.make("EA"),
              breaks: [{ from: Decimal.zero, pricing: { _tag: "Fixed", price: each } }],
            },
          },
        },
      });
      const { data: customers } = yield* lee.parties["party.list"]({
        query: { role: "customer" },
      });
      const customer = yield* Effect.fromOption(Array.head(customers));
      const { variantId } = meta.configuration;
      const orders = lee["sales-orders"];
      const { data: order } = yield* orders["sales-order.create"]({
        headers,
        payload: {
          data: {
            type: "sales-orders",
            attributes: {
              customerId: customer.id,
              lines: [{ variantId, quantity: quantity("1") }],
            },
          },
        },
      });
      yield* orders["sales-order.confirm"]({ params: { id: order.id }, ...about(1) });
      // The relay has the configurator plan the work, by the bill that was just made.
      const work = yield* eventually(
        Effect.flatMap(
          lee["work-orders"]["work-order.list"]({ query: { originId: order.id } }),
          ({ data }) => Effect.fromOption(Array.head(data)),
        ),
      );
      expect(work.attributes).toMatchObject({
        variantId,
        status: "planned",
        billOfMaterialsId: meta.configuration.billOfMaterialsId,
      });
    }),
  );

  it.effect("brings departments and staff in from files, once however often they are run", () =>
    Effect.gen(function* () {
      const ana = yield* as(Demo.ana);
      const run = Effect.fnUntraced(function* (importer: string, content: string) {
        const { data } = yield* ana.imports["job.start"]({
          headers,
          payload: {
            data: {
              type: "import-jobs",
              attributes: {
                importer,
                source: "old",
                fileName: "old.csv",
                content,
              },
            },
          },
        });
        const job = { params: { id: data.id }, payload: { meta: {} } };
        const checked = yield* ana.imports["job.check"](job);
        expect(checked.data.attributes.status).toBe("checked");
        return yield* ana.imports["job.commit"](job);
      });

      const content = "code,name,parent\nIMPORT-B,Night shift,IMPORT-A\nIMPORT-A,Stores,\n";
      const first = yield* run("hr.departments", content);
      expect(first.data.attributes).toMatchObject({ status: "completed", counts: { created: 2 } });
      const second = yield* run("hr.departments", content);
      expect(second.data.attributes.counts).toMatchObject({ created: 0, skipped: 2 });

      yield* run("party.parties", "id,givenName\nimport-1,Ida\nimport-2,Jan\n");
      const staff = yield* run(
        "hr.employees",
        "number,person,startsOn,department,manager\nI2,import-2,2026-01-05,IMPORT-B,I1\nI1,import-1,2026-01-05,IMPORT-A,\n",
      );
      expect(staff.data.attributes).toMatchObject({ status: "completed", counts: { created: 2 } });

      const lee = yield* as(Demo.lee);
      const refused = yield* Effect.flip(lee.imports["importer.list"]({ query: {} }));
      expect(refused).toMatchObject({ _tag: "Forbidden" });
    }),
  );

  it.effect("tells another system of a confirmed order, with a webhook it can check", () =>
    Effect.gen(function* () {
      const { url, received } = yield* receive();
      const { webhooks } = yield* as(Demo.ana);
      const { data: endpoint, meta } = yield* webhooks["endpoint.create"]({
        payload: {
          data: {
            type: "webhook-endpoints",
            attributes: { url, description: "Warehouse", types: ["sales.order.*"] },
          },
        },
      });

      const { lee, quotation } = yield* quote();
      const params = { id: quotation.id };
      yield* lee.quotations["quotation.send"]({ params, ...about(1) });
      yield* lee.quotations["quotation.accept"]({ params, ...about(2) });
      const orders = lee["sales-orders"];
      const { data: order } = yield* orders["sales-order.create-from-quotation"]({
        headers,
        params,
        ...about(3),
      });
      yield* orders["sales-order.confirm"]({ params: { id: order.id }, ...about(1) });

      const sent = yield* Queue.take(received);
      const { id } = yield* WebhookSignature.verify({ ...sent, secrets: [meta.secret] });
      expect(sent.body).toContain("sales.order.confirmed");
      expect(sent.body).toContain(order.id);

      // The log has it, under the id that the receiver got.
      const [delivery] = yield* webhooks["delivery.list"]({
        query: { filter: Filter.eq("endpointId", endpoint.id) },
      }).pipe(
        Effect.map(({ data }) => data),
        Effect.filterOrFail((found) => found[0]?.attributes.status === "delivered"),
        eventually,
      );
      expect(delivery?.attributes).toMatchObject({
        eventId: id,
        eventType: "sales.order.confirmed",
        tries: 1,
      });

      // Staff may neither have events sent somewhere nor read the log.
      const refused = yield* Effect.flip(lee.webhooks["delivery.list"]({ query: {} }));
      expect(refused).toMatchObject({ _tag: "Forbidden" });
    }),
  );

  it.effect("keeps a journal in one company's ledger", () =>
    Effect.gen(function* () {
      const { ledger } = yield* as(Demo.lee);
      const { data: accounts } = yield* ledger["account.list"]({ query: {} });
      const line = (code: string, side: "debit" | "credit") =>
        Effect.map(
          Effect.fromOption(
            Array.findFirst(accounts, ({ attributes }) => attributes.code === code),
          ),
          ({ id }) => ({
            accountId: id,
            side,
            amount: Money.make(Decimal.make("5000"), Currency.make("AUD")),
          }),
        );
      const lines = yield* Effect.all([line("1-1100", "debit"), line("3-1100", "credit")], {
        concurrency: 1,
      });
      const date = CalendarDate.CalendarDate.make("2026-07-01");
      const { data: draft } = yield* ledger["journal.create"]({
        headers,
        payload: {
          data: { type: "journals", attributes: { date, description: "Shares issued", lines } },
        },
      });
      const { data: posted } = yield* ledger["journal.post"]({
        params: { id: draft.id },
        payload: { meta: { revision: draft.meta?.revision ?? Option.none() } },
      });
      expect(Option.isSome(posted.attributes.number)).toBe(true);

      const bankOf = (companyId: Tenancy.CompanyId) =>
        Effect.gen(function* () {
          const { ledger: theirs } = yield* as(Demo.ana, companyId);
          const { meta } = yield* theirs["account.trial-balance"]({
            payload: { meta: { asAt: date } },
          });

          return Array.flatMap(meta.rows, ({ code, debit }) =>
            code === "1-1100" ? [BigDecimal.format(debit.amount)] : [],
          );
        });
      expect(yield* bankOf(Demo.australia)).toEqual(["5000"]);
      expect(yield* bankOf(Demo.newZealand)).toEqual([]);

      const { meta: sheet } = yield* ledger["account.balance-sheet"]({
        payload: { meta: { asAt: date } },
      });
      expect(Array.map(sheet.equity.rows, ({ name }) => name)).toEqual([
        "Equity",
        "Owner's capital",
      ]);
      expect(Array.map(sheet.totalEquity, ({ amount }) => BigDecimal.format(amount))).toEqual(
        Array.map(sheet.netAssets, ({ amount }) => BigDecimal.format(amount)),
      );
      const { meta: flow } = yield* ledger["account.cash-flow"]({
        payload: { meta: { from: date, to: date } },
      });
      expect(
        Array.map([...flow.financing.totals, ...flow.change], ({ amount }) =>
          BigDecimal.format(amount),
        ),
      ).toEqual(["5000", "5000"]);
    }),
  );

  it.effect(
    "leaves closing the books to admins, and keeps staff from posting to what is closed",
    () =>
      Effect.gen(function* () {
        const [{ ledger: ana }, { ledger: lee }] = yield* Effect.all([as(Demo.ana), as(Demo.lee)], {
          concurrency: 1,
        });
        const { data } = yield* lee["books.get"]({ query: {} });
        const revision = Option.flatMap(Array.head(data), ({ meta }) =>
          Option.flatMap(Option.fromUndefinedOr(meta), (each) => each.revision),
        );
        const to = CalendarDate.CalendarDate.make("2020-06-30");
        const close = { payload: { meta: { to, revision } } };
        expect((yield* Effect.flip(lee["books.close"](close)))._tag).toBe("Forbidden");
        yield* ana["books.close"](close);

        const { data: accounts } = yield* lee["account.list"]({ query: {} });
        const line = (code: string, side: "debit" | "credit") =>
          Effect.map(
            Effect.fromOption(
              Array.findFirst(accounts, ({ attributes }) => attributes.code === code),
            ),
            ({ id }) => ({
              accountId: id,
              side,
              amount: Money.make(Decimal.make("100"), Currency.make("AUD")),
            }),
          );
        const lines = yield* Effect.all([line("6-1150", "debit"), line("1-1100", "credit")], {
          concurrency: 1,
        });
        const { data: draft } = yield* lee["journal.create"]({
          headers,
          payload: {
            data: { type: "journals", attributes: { date: to, description: "Rent", lines } },
          },
        });
        const refused = yield* Effect.flip(
          lee["journal.post"]({
            params: { id: draft.id },
            payload: { meta: { revision: draft.meta?.revision ?? Option.none() } },
          }),
        );
        expect(refused).toMatchObject({ code: "ledger.period-closed" });
      }),
  );
};
