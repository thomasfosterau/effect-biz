/** The repository of payables: it checks no policy or rule and records no event. */

import * as Entity from "@thomasfosterau/effect-biz/Entity";
import type * as EntityRef from "@thomasfosterau/effect-biz/EntityRef";
import * as Ageing from "@thomasfosterau/effect-biz/payables/Ageing";
import * as Payable from "@thomasfosterau/effect-biz/payables/Payable";
import { Rules } from "@thomasfosterau/effect-biz/payables/ProviderInternal";
import type * as Party from "@thomasfosterau/effect-biz/party/Party";
import { everyPage } from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Client from "@thomasfosterau/effect-orm/Client";
import * as Database from "@thomasfosterau/effect-orm/Database";
import { and, eq, lte, sql as expression } from "@thomasfosterau/effect-orm/Expr";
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
  const { payables, entries } = yield* tables;
  // The dialect is known by now, so it is one that effect-orm has.
  const db = yield* Effect.orDie(Client.make(Database.make("payables", { payables, entries })));
  const repository = yield* Repository.make({
    table: payables,
    entity: Entity.make(Payable.ENTITY, Payable.Payable),
    filterable: {
      companyId: "id",
      payeeId: "id",
      kind: "text",
      entityKind: "text",
      entityId: "text",
      currency: "text",
      status: "text",
      date: "text",
      dueOn: "text",
    },
    searchable: ["number", "reference"],
    // An entry never changes, so those that are there already stay.
    alongside: (payable, tenantId) =>
      Effect.fromResult(Rules.entriesOf(payable)).pipe(
        Effect.orDie,
        Effect.flatMap((made) =>
          Statements.insertAll(
            entries,
            Array.map(made, (entry) => ({ ...entry, tenantId, payableId: payable.id })),
            (some) => db.insert(entries).values(some).onConflictDoNothing(),
          ),
        ),
        Effect.map(Array.map((statement) => ({ statement }))),
      ),
  });

  return {
    ...repository,
    /** Every payable of a document. */
    ofDocument: ({ entityKind, entityId }: EntityRef.EntityRef) =>
      everyPage((page) => repository.find({ eq: { entityKind, entityId } }, page)).pipe(
        Effect.catchTag("ValidationError", Effect.die),
      ),
    /** What a company's payables came to at the end of a day, by payee, currency and lateness. */
    parts: (
      { companyId, asAt, bands }: Pick<Ageing.Ageing, "companyId" | "asAt" | "bands">,
      payeeId: Option.Option<Party.PartyId>,
    ) =>
      Effect.flatMap(Tenancy.currentTenant, (tenantId) => {
        const whens = Array.map(
          Ageing.startsOf(asAt, bands),
          (start, at) => expression`WHEN ${payables.dueOn} >= ${start} THEN CAST(${at} AS integer)`,
        );
        const counted = db
          .select({
            payeeId: payables.payeeId,
            currency: payables.currency,
            index:
              expression`CASE ${expression.join(whens, " ")} ELSE CAST(${whens.length} AS integer) END`.as(
                Schema.Int,
              ),
            // A column of whole numbers is selected as text, which is not added up.
            amount: expression`${entries.amount}`.as(Schema.BigInt),
          })
          .from(entries)
          .innerJoin(
            payables,
            and(eq(payables.tenantId, tenantId), eq(payables.id, entries.payableId)),
          )
          .where(
            and(
              eq(entries.tenantId, tenantId),
              eq(payables.companyId, companyId),
              lte(entries.on, asAt),
              ...Option.toArray(Option.map(payeeId, (id) => eq(payables.payeeId, id))),
            ),
          )
          .as("counted");
        return Statements.read(
          db
            .select({
              payeeId: counted.payeeId,
              currency: counted.currency,
              index: counted.index,
              amount: Statements.sum(counted.amount),
            })
            .from(counted)
            .groupBy(counted.payeeId, counted.currency, counted.index),
        );
      }),
  };
});

/** The repository of payables over the host's database. */
export class PayableStore extends Context.Service<
  PayableStore,
  Effect.Success<ReturnType<typeof make>>
>()("@effect-biz/orm/payables/internal/stores/PayableStore") {
  /** Made once for whatever shares this layer. */
  static readonly layer = Layer.effect(PayableStore, make());

  /** Gives it to an effect that is not a layer. */
  static readonly provide = Effect.provideServiceEffect(PayableStore, make());
}

/** What the host gives once an effect that asks for `R` has the store. */
export type WithoutPayables<R> =
  | Exclude<R, PayableStore>
  | Layer.Services<typeof PayableStore.layer>;
