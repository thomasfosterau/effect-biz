/**
 * The sample module the suites run: vouchers, each a row of its own class
 * with lines in a table of their own, a number and a key that no two share.
 * It is what a ledger's journals ask of storage.
 */
import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as DomainEvent from "@thomasfosterau/effect-biz/DomainEvent";
import * as Entity from "@thomasfosterau/effect-biz/Entity";
import * as Extension from "@thomasfosterau/effect-biz/Extension";
import * as Id from "@thomasfosterau/effect-biz/Id";
import type * as SqlRepository from "@thomasfosterau/effect-biz/sql/SqlRepository";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Client from "@thomasfosterau/effect-orm/Client";
import * as Database from "@thomasfosterau/effect-orm/Database";
import { and, eq } from "@thomasfosterau/effect-orm/Expr";
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as Migrations from "../src/Migrations.ts";
import * as Repository from "../src/Repository.ts";
import * as Statements from "../src/Statements.ts";
import * as Tables from "../src/Tables.ts";

export const VoucherId = Id.make("VoucherId");

/** A line of a voucher: an amount in minor units on an account. */
const Line = Schema.Struct({ account: Schema.String, amount: Schema.BigInt });

/** A voucher as it is stored. */
export class Row extends Schema.Class<Row, { readonly brand: unique symbol }>("test/Voucher")({
  id: VoucherId,
  memo: Schema.String,
  /** What it was made for: no two of a tenant's have the same. */
  key: Schema.OptionFromNullOr(Schema.String),
  number: Schema.OptionFromNullOr(Schema.String),
  isPosted: Schema.Boolean,
  rate: Decimal.Decimal,
  weight: Schema.Finite,
  postedAt: Schema.DateTimeUtcFromString,
  lines: Schema.Array(Line),
  extensions: Extension.Extensions,
  audit: Audit.AuditFields,
}) {}

export const entity = Entity.make("Voucher", Row);

/** How each field that may be filtered compares: what `find` allows, and what is indexed. */
const kinds = {
  memo: "text",
  number: "text",
  isPosted: "boolean",
  rate: "decimal",
  weight: "number",
  postedAt: "timestamp",
} satisfies { readonly [K in keyof Row]?: SqlRepository.Kind };

export const tables = Tables.make((declare) => {
  const vouchers = declare.entity("vouchers", VoucherId, {
    memo: declare.text(Schema.String),
    key: declare.text(Schema.String).named("record_key").nullable(),
    number: declare.text(Schema.String).nullable(),
    isPosted: declare.boolean(),
    rate: declare.decimal(),
    weight: declare.float(),
    postedAt: declare.timestamp(),
    lines: declare.json(Schema.Array(Line)),
    extensions: declare.json(Extension.Extensions),
  });
  const lines = declare.table("voucher_lines", {
    tenantId: declare.id(Tenancy.TenantId),
    voucherId: declare.id(VoucherId),
    account: declare.text(Schema.String),
    amount: declare.wholeNumber(),
  });
  return {
    vouchers,
    lines,
    indexes: [
      ...declare.findIndexes(vouchers, kinds),
      declare.index(vouchers, "key_key", [vouchers.tenantId, vouchers.key], { unique: true }),
      declare.index(vouchers, "number_key", [vouchers.tenantId, vouchers.number], { unique: true }),
      declare.index(lines, "account_idx", [lines.tenantId, lines.account]),
    ],
  };
});

export const module = Migrations.make({
  name: "vouchers",
  dependsOn: ["core"],
  versions: [
    {
      id: "0001_create_vouchers",
      declared: Effect.map(tables, ({ vouchers, lines, indexes }) => [vouchers, lines, ...indexes]),
    },
  ],
});

const make = Effect.fn("Vouchers.make")(function* () {
  const { vouchers, lines } = yield* tables;
  const db = yield* Client.make(Database.make("vouchers", { vouchers, lines }));
  const repository = yield* Repository.make({
    table: vouchers,
    entity,
    filterable: kinds,
    searchable: ["memo"],
    alongside: (row, tenantId) =>
      row.isPosted
        ? Effect.map(
            Statements.insertAll(
              lines,
              Array.map(row.lines, (line) => ({ ...line, tenantId, voucherId: row.id })),
              (some) => db.insert(lines).values(some),
            ),
            Array.map((statement) => ({ statement })),
          )
        : [],
  });

  return {
    ...repository,
    /** What the tenant's posted vouchers come to on each account. */
    totals: Effect.flatMap(Tenancy.currentTenant, (tenantId) =>
      Statements.read(
        db
          .select({ account: lines.account, total: Statements.sum(lines.amount) })
          .from(lines)
          .where(eq(lines.tenantId, tenantId))
          .groupBy(lines.account)
          .orderBy(lines.account),
      ),
    ),
    /** The amounts stored for a voucher's account, read back one by one. */
    amounts: (id: typeof VoucherId.Type, account: string) =>
      Effect.flatMap(Tenancy.currentTenant, (tenantId) =>
        Statements.read(
          db
            .select({ amount: lines.amount })
            .from(lines)
            .where(
              and(
                eq(lines.tenantId, tenantId),
                eq(lines.voucherId, id),
                eq(lines.account, account),
              ),
            ),
        ),
      ),
  };
});

/** The vouchers' repository. */
export class Vouchers extends Context.Service<Vouchers, Effect.Success<ReturnType<typeof make>>>()(
  "test/Vouchers",
) {}

export const layer = Layer.effect(Vouchers, make());

/** What a command records of a posted voucher. */
export const Posted = DomainEvent.make(
  "test.voucher.posted",
  Schema.Struct({ voucherId: VoucherId }),
);

/** A voucher's fields, from a seed. */
export const fields = (count: number) => ({
  memo: `Voucher ${count}`,
  key: Option.none<string>(),
  number: Option.none<string>(),
  isPosted: false,
  rate: Decimal.make(`${count}.5`),
  weight: count / 4,
  postedAt: DateTime.makeUnsafe(`2026-01-${count.toString().padStart(2, "0")}T00:00:00Z`),
  lines: Array.empty<typeof Line.Type>(),
  extensions: {},
});

/** A new voucher with these fields. */
export const create = Effect.fn("create")(function* (given: Partial<ReturnType<typeof fields>>) {
  const id = yield* Id.generate(VoucherId);

  return new Row({ ...fields(1), ...given, id, audit: yield* Audit.created });
});

/** The voucher with another memo. */
export const renamed = (row: Row, memo = `${row.memo}!`): Row =>
  new Row({ ...Struct.omit(row, ["memo"]), memo });
