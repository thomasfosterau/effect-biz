/**
 * The tables of the purchasing module: every column, index and migration in
 * this one file, for `./Sql` to read and write.
 *
 * @internal
 */

import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Column from "../../sql/Column.js";
import * as Dialect from "../../sql/Dialect.js";
import type * as Migrator from "../../sql/Migrator.js";
import * as SqlRepository from "../../sql/SqlRepository.js";
import * as Tables from "../../sql/Tables.js";
import * as Document from "../Document.js";
import * as PurchaseOrder from "../PurchaseOrder.js";
import * as PurchaseOrderRepository from "../PurchaseOrderRepository.js";
import * as PurchaseRequisition from "../PurchaseRequisition.js";
import * as PurchaseRequisitionRepository from "../PurchaseRequisitionRepository.js";
import * as RequestForQuotation from "../RequestForQuotation.js";
import * as RequestForQuotationRepository from "../RequestForQuotationRepository.js";
import * as Suggestion from "../Suggestion.js";
import * as SuggestionRepository from "../SuggestionRepository.js";
import * as PartySnapshot from "../../party/PartySnapshot.js";

/** The tables' names in the host's database. */
export const names = Effect.all(
  {
    requisitions: Tables.name("purchase_requisitions"),
    requests: Tables.name("purchase_rfqs"),
    orders: Tables.name("purchase_orders"),
    suggestions: Tables.name("purchase_suggestions"),
  },
  { concurrency: 1 },
);

const mark = (columns: Column.Columns) => columns.nullable(columns.json(Document.Mark));
const submission = (columns: Column.Columns) => columns.nullable(columns.json(Document.Submission));
const destination = (columns: Column.Columns) =>
  columns.nullable(columns.json(Document.Destination));

const numbered = { companyId: "id", number: "text", status: "text", currency: "text" } as const;

const requisition = PurchaseRequisition.PurchaseRequisition.fields;

/** How requisitions are stored in `table`. */
export const requisitionOptions = (table: string) =>
  ({
    table,
    entity: PurchaseRequisitionRepository.entity,
    fields: (columns: Column.Columns) => ({
      companyId: requisition.companyId,
      number: requisition.number,
      status: requisition.status,
      source: requisition.source,
      requester: columns.json(requisition.requester),
      requestedForId: requisition.requestedForId,
      department: requisition.department,
      costCentre: requisition.costCentre,
      neededBy: requisition.neededBy,
      deliverTo: destination(columns),
      justification: requisition.justification,
      currency: requisition.currency,
      lines: columns.json(requisition.lines),
      total: columns.json(requisition.total),
      submission: submission(columns),
      approved: mark(columns),
      rejected: mark(columns),
      closed: mark(columns),
      extensions: columns.json(requisition.extensions),
    }),
    columns: { number: "document_number" },
    filterable: { ...numbered, source: "text" },
    searchable: ["number"],
  }) as const;

const request = RequestForQuotation.RequestForQuotation.fields;

/** How requests for quotation are stored in `table`, their quotes with them. */
export const requestOptions = (table: string) =>
  ({
    table,
    entity: RequestForQuotationRepository.entity,
    fields: (columns: Column.Columns) => ({
      companyId: request.companyId,
      number: request.number,
      status: request.status,
      currency: request.currency,
      deadline: request.deadline,
      note: request.note,
      lines: columns.json(request.lines),
      supplierIds: columns.json(request.supplierIds),
      quotes: columns.json(request.quotes),
      sent: mark(columns),
      closed: mark(columns),
      extensions: columns.json(request.extensions),
    }),
    columns: { number: "document_number" },
    filterable: numbered,
    searchable: ["number"],
  }) as const;

const order = PurchaseOrder.PurchaseOrder.fields;

/** How orders are stored in `table`, their lines, revisions and receipts with them. */
export const orderOptions = (table: string) =>
  ({
    table,
    entity: PurchaseOrderRepository.entity,
    fields: (columns: Column.Columns) => ({
      companyId: order.companyId,
      number: order.number,
      status: order.status,
      supplierId: order.supplierId,
      supplier: columns.json(order.supplier),
      supplierReference: order.supplierReference,
      deliverTo: destination(columns),
      shipTo: columns.nullable(columns.json(PartySnapshot.PartySnapshot)),
      currency: order.currency,
      orderedOn: order.orderedOn,
      expectedOn: order.expectedOn,
      paymentTerms: order.paymentTerms,
      department: order.department,
      costCentre: order.costCentre,
      note: order.note,
      rfqId: order.rfqId,
      lines: columns.json(order.lines),
      totals: columns.json(order.totals),
      submission: submission(columns),
      approved: columns.nullable(columns.json(PurchaseOrder.Approval)),
      rejected: mark(columns),
      sent: mark(columns),
      cancelled: mark(columns),
      closed: mark(columns),
      proposal: columns.nullable(columns.json(PurchaseOrder.Proposal)),
      amendments: columns.json(order.amendments),
      receipts: columns.json(order.receipts),
      bills: columns.json(order.bills),
      hasUnbilled: columns.boolean,
      extensions: columns.json(order.extensions),
    }),
    columns: { number: "document_number" },
    filterable: {
      ...numbered,
      supplierId: "id",
      orderedOn: "text",
      hasUnbilled: "boolean",
    },
    searchable: ["number"],
  }) as const;

const suggestion = Suggestion.Suggestion.fields;

/** How suggestions are stored in `table`. */
export const suggestionOptions = (table: string) =>
  ({
    table,
    entity: SuggestionRepository.entity,
    fields: (columns: Column.Columns) => ({
      companyId: suggestion.companyId,
      source: suggestion.source,
      run: suggestion.run,
      variantId: suggestion.variantId,
      warehouseId: suggestion.warehouseId,
      quantity: columns.json(suggestion.quantity),
      neededBy: suggestion.neededBy,
      proposed: columns.nullable(columns.json(Suggestion.Proposed)),
      supplierId: suggestion.supplierId,
      status: suggestion.status,
      settled: mark(columns),
      orderId: suggestion.orderId,
      requisitionId: suggestion.requisitionId,
    }),
    filterable: {
      companyId: "id",
      source: "text",
      run: "text",
      variantId: "id",
      warehouseId: "text",
      status: "text",
    },
  }) as const;

/** What the statements of a migration are written with, on the current dialect. */
const writer = Effect.fnUntraced(function* () {
  const sql = yield* SqlClient.SqlClient;
  const dialect = yield* Dialect.current;
  const { prefix } = yield* Tables.Current;
  const timestamp = sql.literal(dialect.timestampType);
  const id = sql.literal(dialect.idType);
  return {
    sql,
    prefix,
    id,
    json: sql.literal(dialect.jsonType),
    boolean: sql.literal(dialect.booleanType),
    /** The columns every table begins with. */
    key: sql`id ${id} PRIMARY KEY,
        tenant_id ${id} NOT NULL,
        company_id ${id} NOT NULL,
        status text NOT NULL`,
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

const createRequisitions: Migrator.Migration = {
  id: "0001_create_purchase_requisitions",
  statements: Effect.gen(function* () {
    const { sql, id, json, key, audit, unique, sparse, extended } = yield* writer();
    const { requisitions } = yield* names;
    return [
      sql`CREATE TABLE ${sql(requisitions)} (
        ${key},
        document_number text NOT NULL,
        source text NOT NULL,
        requester ${json} NOT NULL,
        requested_for_id ${id},
        department text,
        cost_centre text,
        needed_by text,
        deliver_to ${json},
        justification text,
        currency text NOT NULL,
        lines ${json} NOT NULL,
        total ${json} NOT NULL,
        submission ${json},
        approved ${json},
        rejected ${json},
        closed ${json},
        extensions ${json} NOT NULL,
        ${audit}
      )`,
      ...(yield* SqlRepository.indexes(requisitionOptions(requisitions), ["status"])),
      unique(requisitions, "purchase_requisitions"),
      sparse(requisitions, "purchase_requisitions", "needed_by"),
      ...extended(requisitions, "purchase_requisitions"),
    ];
  }),
};

const createRequests: Migrator.Migration = {
  id: "0002_create_purchase_rfqs",
  statements: Effect.gen(function* () {
    const { sql, json, key, audit, unique, sparse, extended } = yield* writer();
    const { requests } = yield* names;
    return [
      sql`CREATE TABLE ${sql(requests)} (
        ${key},
        document_number text NOT NULL,
        currency text NOT NULL,
        deadline text,
        note text,
        lines ${json} NOT NULL,
        supplier_ids ${json} NOT NULL,
        quotes ${json} NOT NULL,
        sent ${json},
        closed ${json},
        extensions ${json} NOT NULL,
        ${audit}
      )`,
      ...(yield* SqlRepository.indexes(requestOptions(requests), ["status"])),
      unique(requests, "purchase_rfqs"),
      sparse(requests, "purchase_rfqs", "deadline"),
      ...extended(requests, "purchase_rfqs"),
    ];
  }),
};

const createOrders: Migrator.Migration = {
  id: "0003_create_purchase_orders",
  statements: Effect.gen(function* () {
    const { sql, prefix, id, json, boolean, key, audit, unique, sparse, extended } =
      yield* writer();
    const { orders } = yield* names;
    return [
      sql`CREATE TABLE ${sql(orders)} (
        ${key},
        document_number text NOT NULL,
        supplier_id ${id} NOT NULL,
        supplier ${json} NOT NULL,
        supplier_reference text,
        deliver_to ${json},
        ship_to ${json},
        currency text NOT NULL,
        ordered_on text NOT NULL,
        expected_on text,
        payment_terms text,
        department text,
        cost_centre text,
        note text,
        rfq_id ${id},
        lines ${json} NOT NULL,
        totals ${json} NOT NULL,
        submission ${json},
        approved ${json},
        rejected ${json},
        sent ${json},
        cancelled ${json},
        closed ${json},
        proposal ${json},
        amendments ${json} NOT NULL,
        receipts ${json} NOT NULL,
        bills ${json} NOT NULL,
        has_unbilled ${boolean} NOT NULL,
        extensions ${json} NOT NULL,
        ${audit}
      )`,
      ...(yield* SqlRepository.indexes(orderOptions(orders), [
        "supplierId",
        "status",
        "orderedOn",
      ])),
      unique(orders, "purchase_orders"),
      sparse(orders, "purchase_orders", "expected_on"),
      sparse(orders, "purchase_orders", "rfq_id"),
      // What was received and not billed is a small part of all there is.
      sql`CREATE INDEX ${sql(`${prefix}purchase_orders_unbilled_idx`)} ON ${sql(orders)} (tenant_id, company_id, id) WHERE has_unbilled`,
      ...extended(orders, "purchase_orders"),
    ];
  }),
};

const createSuggestions: Migrator.Migration = {
  id: "0004_create_purchase_suggestions",
  statements: Effect.gen(function* () {
    const { sql, prefix, id, json, key, audit, sparse } = yield* writer();
    const { suggestions } = yield* names;
    return [
      sql`CREATE TABLE ${sql(suggestions)} (
        ${key},
        source text NOT NULL,
        run text NOT NULL,
        variant_id ${id} NOT NULL,
        warehouse_id text NOT NULL,
        quantity ${json} NOT NULL,
        needed_by text,
        proposed ${json},
        supplier_id ${id},
        settled ${json},
        order_id ${id},
        requisition_id ${id},
        ${audit}
      )`,
      ...(yield* SqlRepository.indexes(suggestionOptions(suggestions), ["variantId", "status"])),
      sparse(suggestions, "purchase_suggestions", "supplier_id"),
      // Two deliveries of one run at once suggest a thing once.
      sql`CREATE UNIQUE INDEX ${sql(`${prefix}purchase_suggestions_run_key`)} ON ${sql(suggestions)} (tenant_id, company_id, variant_id, warehouse_id, run)`,
    ];
  }),
};

/** The migrations of `Sql.module`, in order. */
export const migrations: ReadonlyArray<Migrator.Migration> = [
  createRequisitions,
  createRequests,
  createOrders,
  createSuggestions,
];
