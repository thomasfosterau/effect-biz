/** The repositories of receivables, their allocations and payments: they check no policy or rule and record no event. */

import * as AgeingBands from "@thomasfosterau/effect-biz/AgeingBands";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Entity from "@thomasfosterau/effect-biz/Entity";
import type * as EntityRef from "@thomasfosterau/effect-biz/EntityRef";
import type * as Ageing from "@thomasfosterau/effect-biz/receivables/Ageing";
import * as Allocation from "@thomasfosterau/effect-biz/receivables/Allocation";
import * as CustomerPayment from "@thomasfosterau/effect-biz/receivables/CustomerPayment";
import * as Receivable from "@thomasfosterau/effect-biz/receivables/Receivable";
import { Rules } from "@thomasfosterau/effect-biz/receivables/ProviderInternal";
import type * as Statement from "@thomasfosterau/effect-biz/receivables/Statement";
import type * as Party from "@thomasfosterau/effect-biz/party/Party";
import { everyPage } from "@thomasfosterau/effect-biz/ProviderInternal";
import * as SqlUnitOfWork from "../../sql/SqlUnitOfWork.js";
import { conditions } from "../../sql/internal/conditions.js";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Client from "@thomasfosterau/effect-orm/Client";
import * as Database from "@thomasfosterau/effect-orm/Database";
import { and, eq, gte, lt, lte, or, sql as expression } from "@thomasfosterau/effect-orm/Expr";
import * as Table from "@thomasfosterau/effect-orm/Table";
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Repository from "../../Repository.js";
import * as Statements from "../../Statements.js";
import { tables } from "./tables.js";

const make = Effect.fnUntraced(function* () {
  const { receivables, allocations, entries, payments } = yield* tables;
  const committer = yield* SqlUnitOfWork.Committer;
  const { sql } = yield* conditions;
  // The dialect is known by now, so it is one that effect-orm has.
  const db = yield* Effect.orDie(
    Client.make(Database.make("receivables", { receivables, entries, payments })),
  );
  /** Entries beside the row they are of. One never changes, so those that are there already stay. */
  const writing = (made: ReturnType<typeof Rules.entriesOf>, tenantId: Tenancy.TenantId) =>
    Effect.fromResult(made).pipe(
      Effect.orDie,
      Effect.flatMap((rows) =>
        Statements.insertAll(
          entries,
          Array.map(rows, (entry) => ({ ...entry, tenantId })),
          (some) => db.insert(entries).values(some).onConflictDoNothing(),
        ),
      ),
      Effect.map(Array.map((statement) => ({ statement }))),
    );
  const repository = yield* Repository.make({
    table: receivables,
    entity: Entity.make(Receivable.ENTITY, Receivable.Receivable),
    filterable: {
      companyId: "id",
      customerId: "id",
      kind: "text",
      entityKind: "text",
      entityId: "text",
      currency: "text",
      status: "text",
      date: "text",
      dueOn: "text",
    },
    searchable: ["number"],
    alongside: (receivable, tenantId) => writing(Rules.entriesOf(receivable), tenantId),
  });
  const allocationRows = yield* Repository.make({
    table: allocations,
    entity: Entity.make(Allocation.ENTITY, Allocation.Allocation),
    filterable: { companyId: "id", owedId: "id", creditId: "id", status: "text", on: "text" },
    alongside: (allocation, tenantId) => writing(Rules.allocationEntriesOf(allocation), tenantId),
  });

  const paymentRows = yield* Repository.make({
    table: payments,
    entity: Entity.make(CustomerPayment.ENTITY, CustomerPayment.CustomerPayment),
    filterable: {
      companyId: "id",
      customerId: "id",
      kind: "text",
      number: "text",
      currency: "text",
      method: "text",
      status: "text",
      date: "text",
    },
    searchable: ["number"],
  });

  /** Every allocation of a receivable that is applied still. */
  const appliedOf = ({ id, kind }: Receivable.Receivable) =>
    everyPage((page) =>
      allocationRows.find(
        { eq: { status: "applied", ...(kind === "owed" ? { owedId: id } : { creditId: id }) } },
        page,
      ),
    ).pipe(Effect.catchTag("ValidationError", Effect.die));

  return {
    ...repository,
    allocations: allocationRows,
    payments: paymentRows,
    /** The payment that a company recorded with a key of another system's, if any. */
    paymentOfKey: Effect.fnUntraced(function* (
      companyId: Tenancy.CompanyId,
      externalKey: CustomerPayment.ExternalKey,
    ) {
      const tenantId = yield* Tenancy.currentTenant;
      const rows = yield* Statements.read(
        db
          .select({ id: payments.id })
          .from(payments)
          .where(
            and(
              eq(payments.tenantId, tenantId),
              eq(payments.companyId, companyId),
              eq(payments.externalKey, externalKey),
            ),
          ),
      );
      return yield* Effect.transposeOption(
        Option.map(Array.head(rows), ({ id }) => paymentRows.get(id)),
      );
    }),
    /**
     * Refuses the open unit of work once a receivable is no longer as it was
     * read, for what is decided of receivables and written elsewhere.
     */
    hold: Effect.fnUntraced(function* ({ id, audit: { version } }: Receivable.Receivable) {
      const tenantId = yield* Tenancy.currentTenant;
      yield* SqlUnitOfWork.stage(
        committer,
        SqlUnitOfWork.guarded(
          sql`UPDATE ${sql(Table.qualifiedName(receivables))} SET version = version WHERE tenant_id = ${tenantId} AND id = ${id} AND version = ${version} RETURNING id`,
          {
            conflict: repository.get(id).pipe(
              Tenancy.withTenant(tenantId),
              Effect.map(({ audit }) => audit.version),
              Effect.catchTag("NotFound", () => Effect.succeed(0)),
              Effect.map(
                (actual) =>
                  new BizError.ConcurrencyConflict({
                    entity: Receivable.ENTITY,
                    id,
                    expected: version,
                    actual,
                  }),
              ),
            ),
          },
        ),
      );
    }),
    /** What a customer has open of a kind with a company, in one currency. */
    openOf: (
      account: Pick<Receivable.Receivable, "companyId" | "customerId" | "currency" | "kind">,
    ) =>
      everyPage((page) => repository.find({ eq: { ...account, status: "open" } }, page)).pipe(
        Effect.catchTag("ValidationError", Effect.die),
      ),
    appliedOf,
    /** Every receivable of a document. */
    ofDocument: ({ entityKind, entityId }: EntityRef.EntityRef) =>
      everyPage((page) => repository.find({ eq: { entityKind, entityId } }, page)).pipe(
        Effect.catchTag("ValidationError", Effect.die),
      ),
    /** What a customer owed a company in each currency before a day, and what each document changed from then to another. */
    movements: Effect.fnUntraced(function* ({
      companyId,
      customerId,
      from,
      to,
    }: Omit<Statement.Statement, "accounts">) {
      const tenantId = yield* Tenancy.currentTenant;
      const joined = and(
        eq(receivables.tenantId, tenantId),
        eq(receivables.id, entries.receivableId),
      );
      const own = and(
        eq(entries.tenantId, tenantId),
        eq(receivables.companyId, companyId),
        eq(receivables.customerId, customerId),
        // What an allocation takes off one receivable it takes off another of theirs.
        or(eq(entries.key, Rules.RECORDED), eq(entries.key, Rules.CANCELLED)),
      );
      const opening = yield* Statements.read(
        db
          .select({ currency: receivables.currency, amount: Statements.sum(entries.amount) })
          .from(entries)
          .innerJoin(receivables, joined)
          .where(and(own, lt(entries.on, from)))
          .groupBy(receivables.currency),
      );
      const { entityKind, entityId, number, currency } = receivables;
      const rows = yield* Statements.read(
        db
          .select({
            on: entries.on,
            key: entries.key,
            entityKind,
            entityId,
            number,
            currency,
            amount: Statements.sum(entries.amount),
          })
          .from(entries)
          .innerJoin(receivables, joined)
          .where(and(own, gte(entries.on, from), lte(entries.on, to)))
          .groupBy(entries.on, entries.key, entityKind, entityId, number, currency),
      );

      return {
        opening,
        movements: Array.map(
          rows,
          ({ key, entityKind: kind, entityId: id, ...row }): Rules.Movement => ({
            ...row,
            document: { entityKind: kind, entityId: id },
            isTakenBack: key === Rules.CANCELLED,
          }),
        ),
      };
    }),
    /** What is open of a customer's with a company, in minor units of its base currency: what they owe, less their credits. */
    exposure: Effect.fnUntraced(function* (
      companyId: Tenancy.CompanyId,
      customerId: Party.PartyId,
    ) {
      const tenantId = yield* Tenancy.currentTenant;
      const rows = yield* Statements.read(
        db
          .select({ base: Statements.sum(entries.base) })
          .from(entries)
          .innerJoin(
            receivables,
            and(eq(receivables.tenantId, tenantId), eq(receivables.id, entries.receivableId)),
          )
          .where(
            and(
              eq(entries.tenantId, tenantId),
              eq(receivables.companyId, companyId),
              eq(receivables.customerId, customerId),
              eq(receivables.status, "open"),
            ),
          )
          .groupBy(receivables.companyId),
      );

      return Option.match(Array.head(rows), { onNone: () => 0n, onSome: ({ base }) => base });
    }),
    /** What a company's receivables came to at the end of a day, by customer, currency and lateness. */
    parts: (
      { companyId, asAt, bands }: Pick<Ageing.Ageing, "companyId" | "asAt" | "bands">,
      customerId: Option.Option<Party.PartyId>,
    ) =>
      Effect.flatMap(Tenancy.currentTenant, (tenantId) => {
        const whens = Array.map(
          AgeingBands.startsOf(asAt, bands),
          (start, at) =>
            expression`WHEN ${receivables.dueOn} >= ${start} THEN CAST(${at} AS integer)`,
        );
        const counted = db
          .select({
            customerId: receivables.customerId,
            currency: receivables.currency,
            index:
              expression`CASE WHEN ${receivables.kind} = ${"credit"} THEN CAST(${Rules.creditPart(bands)} AS integer) ${expression.join(whens, " ")} ELSE CAST(${whens.length} AS integer) END`.as(
                Schema.Int,
              ),
            // A column of whole numbers is selected as text, which is not added up.
            amount: expression`${entries.amount}`.as(Schema.BigInt),
          })
          .from(entries)
          .innerJoin(
            receivables,
            and(eq(receivables.tenantId, tenantId), eq(receivables.id, entries.receivableId)),
          )
          .where(
            and(
              eq(entries.tenantId, tenantId),
              eq(receivables.companyId, companyId),
              lte(entries.on, asAt),
              ...Option.toArray(Option.map(customerId, (id) => eq(receivables.customerId, id))),
            ),
          )
          .as("counted");
        return Statements.read(
          db
            .select({
              customerId: counted.customerId,
              currency: counted.currency,
              index: counted.index,
              amount: Statements.sum(counted.amount),
            })
            .from(counted)
            .groupBy(counted.customerId, counted.currency, counted.index),
        );
      }),
  };
});

/** The repositories over the host's database. */
export class ReceivableStore extends Context.Service<
  ReceivableStore,
  Effect.Success<ReturnType<typeof make>>
>()("@effect-biz/orm/receivables/internal/stores/ReceivableStore") {
  /** Made once for whatever shares this layer. */
  static readonly layer = Layer.effect(ReceivableStore, make());

  /** Gives it to an effect that is not a layer. */
  static readonly provide = Effect.provideServiceEffect(ReceivableStore, make());
}

/** What the host gives once an effect that asks for `R` has the store. */
export type WithoutReceivables<R> =
  | Exclude<R, ReceivableStore>
  | Layer.Services<typeof ReceivableStore.layer>;
