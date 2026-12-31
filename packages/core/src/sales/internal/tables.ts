/**
 * The tables of the sales module: every column, index and migration in this
 * one file, for `./Sql` to read and write.
 *
 * @internal
 */

import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import * as Tenancy from "../../Tenancy.js";
import type * as Column from "../../sql/Column.js";
import * as Dialect from "../../sql/Dialect.js";
import type * as Migrator from "../../sql/Migrator.js";
import * as SqlRepository from "../../sql/SqlRepository.js";
import * as Tables from "../../sql/Tables.js";
import * as Line from "../Line.js";
import * as Quotation from "../Quotation.js";
import * as QuotationRepository from "../QuotationRepository.js";
import * as SalesOrder from "../SalesOrder.js";
import * as SalesOrderRepository from "../SalesOrderRepository.js";
import * as SalesReturn from "../SalesReturn.js";
import * as SalesReturnRepository from "../SalesReturnRepository.js";
import * as Fields from "./fields.js";

/** The tables' names in the host's database. */
export const names = Effect.all(
  {
    quotations: Tables.name("sales_quotations"),
    orders: Tables.name("sales_orders"),
    returns: Tables.name("sales_returns"),
  },
  { concurrency: 1 },
);

const document = Fields.documentFields;

/** The columns that quotations and orders both have. */
const documentColumns = (columns: Column.Columns) => ({
  companyId: document.companyId,
  customerId: document.customerId,
  contactId: document.contactId,
  salesRepId: document.salesRepId,
  opportunityId: document.opportunityId,
  billTo: columns.json(document.billTo),
  shipTo: columns.json(document.shipTo),
  currency: document.currency,
  isTaxInclusive: columns.boolean,
  pricedOn: document.pricedOn,
  channel: document.channel,
  paymentTerms: document.paymentTerms,
  discount: columns.nullable(columns.json(Line.Discount)),
  totals: columns.json(document.totals),
  steps: columns.json(document.steps),
  extensions: columns.json(document.extensions),
});

const filterable = {
  companyId: "id",
  customerId: "id",
  number: "text",
  status: "text",
  currency: "text",
  pricedOn: "text",
} as const;

const mark = (columns: Column.Columns) => columns.nullable(columns.json(Quotation.Mark));

const quotation = Quotation.Quotation.fields;

/** How quotations are stored in `table`. */
export const quotationOptions = (table: string) =>
  ({
    table,
    entity: QuotationRepository.entity,
    fields: (columns: Column.Columns) => ({
      ...documentColumns(columns),
      number: quotation.number,
      status: quotation.status,
      revision: quotation.revision,
      revisions: columns.json(quotation.revisions),
      lines: columns.json(quotation.lines),
      validUntil: quotation.validUntil,
      terms: quotation.terms,
      sent: mark(columns),
      closed: mark(columns),
      orderId: quotation.orderId,
    }),
    columns: { number: "document_number" },
    filterable: { ...filterable, validUntil: "text" },
    searchable: ["number"],
  }) as const;

const order = SalesOrder.SalesOrder.fields;

/** How orders are stored in `table`. */
export const orderOptions = (table: string) =>
  ({
    table,
    entity: SalesOrderRepository.entity,
    fields: (columns: Column.Columns) => ({
      ...documentColumns(columns),
      number: order.number,
      status: order.status,
      customerReference: order.customerReference,
      requestedOn: order.requestedOn,
      warehouseId: order.warehouseId,
      shippingMethod: order.shippingMethod,
      shouldShipComplete: columns.boolean,
      quotationId: order.quotationId,
      returnId: order.returnId,
      lines: columns.json(order.lines),
      confirmed: mark(columns),
      isReleased: columns.boolean,
      cancelled: mark(columns),
      closed: mark(columns),
      holds: columns.json(order.holds),
      amendments: columns.json(order.amendments),
      invoicing: order.invoicing,
      milestones: columns.json(order.milestones),
      invoiceRequests: columns.json(order.invoiceRequests),
      credits: columns.json(order.credits),
      paymentStatus: order.paymentStatus,
    }),
    columns: { number: "document_number" },
    filterable: { ...filterable, invoicing: "text" },
    searchable: ["number"],
  }) as const;

const returned = SalesReturn.SalesReturn.fields;

/** How returns are stored in `table`. */
export const returnOptions = (table: string) =>
  ({
    table,
    entity: SalesReturnRepository.entity,
    fields: (columns: Column.Columns) => ({
      companyId: Tenancy.CompanyId,
      number: returned.number,
      orderId: SalesOrder.SalesOrderId,
      customerId: returned.customerId,
      status: returned.status,
      lines: columns.json(returned.lines),
      approved: mark(columns),
      closed: mark(columns),
      credit: columns.nullable(columns.json(SalesReturn.ReturnCredit)),
      replacementOrderId: returned.replacementOrderId,
    }),
    columns: { number: "document_number" },
    filterable: {
      companyId: "id",
      customerId: "id",
      orderId: "id",
      number: "text",
      status: "text",
    },
    searchable: ["number"],
  }) as const;

/** What the statements of a migration are written with, on the current dialect. */
const writer = Effect.fnUntraced(function* () {
  const sql = yield* SqlClient.SqlClient;
  const dialect = yield* Dialect.current;
  const { prefix } = yield* Tables.Current;

  const timestamp = sql.literal(dialect.timestampType);
  const id = sql.literal(dialect.idType);
  const json = sql.literal(dialect.jsonType);
  const boolean = sql.literal(dialect.booleanType);
  return {
    sql,
    prefix,
    id,
    json,
    boolean,
    /** The columns of a document's {@link documentColumns}, its key, number and status. */
    document: sql`id ${id} PRIMARY KEY,
        tenant_id ${id} NOT NULL,
        company_id ${id} NOT NULL,
        document_number text NOT NULL,
        status text NOT NULL,
        customer_id ${id} NOT NULL,
        contact_id ${id},
        sales_rep_id ${id},
        opportunity_id ${id},
        bill_to ${json} NOT NULL,
        ship_to ${json} NOT NULL,
        currency text NOT NULL,
        is_tax_inclusive ${boolean} NOT NULL,
        priced_on text NOT NULL,
        channel text,
        discount ${json},
        totals ${json} NOT NULL,
        steps ${json} NOT NULL,
        extensions ${json} NOT NULL,
        lines ${json} NOT NULL`,
    /** The columns every table of an entity ends with. */
    audit: sql`version integer NOT NULL,
        created_at ${timestamp} NOT NULL,
        created_by text NOT NULL,
        updated_at ${timestamp} NOT NULL,
        updated_by text NOT NULL,
        archived_at ${timestamp}`,
    /** No two documents of a company have one number. */
    unique: (table: string, name: string) =>
      sql`CREATE UNIQUE INDEX ${sql(`${prefix}${name}_number_key`)} ON ${sql(table)} (tenant_id, company_id, document_number)`,
    /** Documents by a field of an extension. */
    extended: (table: string, name: string) =>
      dialect.name === "postgres"
        ? [
            sql`CREATE INDEX ${sql(`${prefix}${name}_extensions_idx`)} ON ${sql(table)} USING gin (extensions jsonb_path_ops)`,
          ]
        : [],
    /** Documents by a column that few of them have. */
    sparse: (table: string, name: string, column: string) =>
      sql`CREATE INDEX ${sql(`${prefix}${name}_${column}_idx`)} ON ${sql(table)} (tenant_id, ${sql(column)}) WHERE ${sql(column)} IS NOT NULL`,
  };
});

const createQuotations: Migrator.Migration = {
  id: "0001_create_quotations",
  statements: Effect.gen(function* () {
    const { sql, id, json, document: columns, audit, unique, sparse, extended } = yield* writer();
    const { quotations } = yield* names;

    return [
      sql`CREATE TABLE ${sql(quotations)} (
        ${columns},
        revision integer NOT NULL,
        revisions ${json} NOT NULL,
        valid_until text NOT NULL,
        terms text,
        sent ${json},
        closed ${json},
        order_id ${id},
        ${audit}
      )`,
      ...(yield* SqlRepository.indexes(quotationOptions(quotations), [
        "customerId",
        "status",
        "pricedOn",
        "validUntil",
      ])),
      unique(quotations, "sales_quotations"),
      sparse(quotations, "sales_quotations", "sales_rep_id"),
      sparse(quotations, "sales_quotations", "opportunity_id"),
      ...extended(quotations, "sales_quotations"),
    ];
  }),
};

const createOrders: Migrator.Migration = {
  id: "0002_create_sales_orders",
  statements: Effect.gen(function* () {
    const {
      sql,
      id,
      json,
      boolean,
      document: columns,
      audit,
      unique,
      sparse,
      extended,
    } = yield* writer();
    const { orders } = yield* names;

    return [
      sql`CREATE TABLE ${sql(orders)} (
        ${columns},
        customer_reference text,
        requested_on text,
        warehouse_id text,
        shipping_method text,
        should_ship_complete ${boolean} NOT NULL,
        quotation_id ${id},
        return_id ${id},
        confirmed ${json},
        is_released ${boolean} NOT NULL,
        cancelled ${json},
        closed ${json},
        holds ${json} NOT NULL,
        amendments ${json} NOT NULL,
        invoicing text NOT NULL,
        milestones ${json} NOT NULL,
        invoice_requests ${json} NOT NULL,
        credits ${json} NOT NULL,
        payment_status text,
        ${audit}
      )`,
      ...(yield* SqlRepository.indexes(orderOptions(orders), ["customerId", "status", "pricedOn"])),
      unique(orders, "sales_orders"),
      sparse(orders, "sales_orders", "sales_rep_id"),
      sparse(orders, "sales_orders", "opportunity_id"),
      sparse(orders, "sales_orders", "quotation_id"),
      ...extended(orders, "sales_orders"),
    ];
  }),
};

const createReturns: Migrator.Migration = {
  id: "0003_create_sales_returns",
  statements: Effect.gen(function* () {
    const { sql, id, json, audit, unique } = yield* writer();
    const { returns } = yield* names;

    return [
      sql`CREATE TABLE ${sql(returns)} (
        id ${id} PRIMARY KEY,
        tenant_id ${id} NOT NULL,
        company_id ${id} NOT NULL,
        document_number text NOT NULL,
        order_id ${id} NOT NULL,
        customer_id ${id} NOT NULL,
        status text NOT NULL,
        lines ${json} NOT NULL,
        approved ${json},
        closed ${json},
        credit ${json},
        replacement_order_id ${id},
        ${audit}
      )`,
      ...(yield* SqlRepository.indexes(returnOptions(returns), [
        "customerId",
        "orderId",
        "status",
      ])),
      unique(returns, "sales_returns"),
    ];
  }),
};

const addPaymentTerms: Migrator.Migration = {
  id: "0004_add_payment_terms",
  statements: Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const { quotations, orders } = yield* names;

    return [
      sql`ALTER TABLE ${sql(quotations)} ADD COLUMN payment_terms text`,
      sql`ALTER TABLE ${sql(orders)} ADD COLUMN payment_terms text`,
    ];
  }),
};

/** The migrations of `Sql.module`, in order. */
export const migrations: ReadonlyArray<Migrator.Migration> = [
  createQuotations,
  createOrders,
  createReturns,
  addPaymentTerms,
];
