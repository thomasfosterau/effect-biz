import { describe, expect, it } from "vite-plus/test";
import * as Bills from "@thomasfosterau/effect-biz/bills";
import * as Catalogue from "@thomasfosterau/effect-biz/catalogue";
import * as Crm from "@thomasfosterau/effect-biz/crm";
import * as ExchangeRates from "@thomasfosterau/effect-biz/exchange-rates";
import * as Inventory from "@thomasfosterau/effect-biz/inventory";
import * as Invoicing from "@thomasfosterau/effect-biz/invoicing";
import * as Ledger from "@thomasfosterau/effect-biz/ledger";
import * as Manufacturing from "@thomasfosterau/effect-biz/manufacturing";
import * as PartyModule from "@thomasfosterau/effect-biz/party";
import * as PaymentTerms from "@thomasfosterau/effect-biz/payment-terms";
import * as Payables from "@thomasfosterau/effect-biz/payables";
import * as Pos from "@thomasfosterau/effect-biz/pos";
import * as Purchasing from "@thomasfosterau/effect-biz/purchasing";
import * as Receivables from "@thomasfosterau/effect-biz/receivables";
import * as Sales from "@thomasfosterau/effect-biz/sales";
import * as Service from "@thomasfosterau/effect-biz/service";
import * as Tax from "@thomasfosterau/effect-biz/tax";
import * as Templates from "@thomasfosterau/effect-biz/templates";
import * as Workflow from "@thomasfosterau/effect-biz/workflow";
import * as Array from "effect/Array";
import * as Order from "effect/Order";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";

const isEvent = Schema.is(Schema.Struct({ type: Schema.String, payload: Schema.Unknown }));

const isModule = Schema.is(Schema.Record(Schema.String, Schema.Unknown));

/** Whether a module gives the audit trail a list of events. */
const isTracked = Schema.is(
  Schema.Struct({ auditTrail: Schema.Array(Schema.Struct({ event: Schema.Unknown })) }),
);

const typesOf = (events: ReadonlyArray<unknown>) =>
  Array.sort(
    Array.map(Array.filter(events, isEvent), ({ type }) => type),
    Order.String,
  );

const barrels: Record.ReadonlyRecord<string, Record.ReadonlyRecord<string, object>> = {
  Bills,
  Catalogue,
  Crm,
  ExchangeRates,
  Inventory,
  Invoicing,
  Ledger,
  Manufacturing,
  PartyModule,
  Payables,
  PaymentTerms,
  Pos,
  Purchasing,
  Receivables,
  Sales,
  Service,
  Tax,
  Templates,
  Workflow,
};

describe("every module's audit trail", () => {
  it.each(Record.toEntries(barrels))("lists each event of %s once", (_name, barrel) => {
    const modules = Record.filter(barrel, (_, key) => key.endsWith("Event"));
    expect(Record.size(modules)).toBeGreaterThan(0);
    const listed = Record.map(modules, (module) =>
      isTracked(module) ? typesOf(Array.map(module.auditTrail, ({ event }) => event)) : [],
    );
    expect(listed).toEqual(
      Record.map(modules, (module) => (isModule(module) ? typesOf(Record.values(module)) : [])),
    );
  });
});
