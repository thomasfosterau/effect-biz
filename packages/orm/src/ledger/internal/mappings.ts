/** The account mapping of companies: its table, and what reads and writes it. */

import { documents, happened, type Happened } from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Company from "@thomasfosterau/effect-biz/Company";
import * as Entity from "@thomasfosterau/effect-biz/Entity";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as AccountMapping from "@thomasfosterau/effect-biz/ledger/AccountMapping";
import * as AccountMappingEvent from "@thomasfosterau/effect-biz/ledger/AccountMappingEvent";
import type * as AccountMappings from "@thomasfosterau/effect-biz/ledger/AccountMappings";
import * as Revision from "@thomasfosterau/effect-biz/Revision";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Effect from "effect/Effect";
import * as Eq from "effect/Equal";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Migrations from "../../Migrations.js";
import * as Repository from "../../Repository.js";
import * as Tables from "../../Tables.js";
import { revisionOf } from "./rows.js";

const { rules } = AccountMapping.AccountMapping.fields;

/** A company's mapping as it is stored: by the company's id, with who changed it and when. */
class MappingRow extends Schema.Class<MappingRow, { readonly brand: unique symbol }>(
  "@effect-biz/orm/ledger/MappingRow",
)({
  id: Tenancy.CompanyId,
  companyId: Tenancy.CompanyId,
  rules,
  audit: Audit.AuditFields,
}) {}

const entity = Entity.make(AccountMapping.ENTITY, MappingRow);

const tables = Tables.make((declare) => ({
  mappings: declare.entity("ledger_account_mappings", Tenancy.CompanyId, {
    companyId: declare.id(Tenancy.CompanyId),
    rules: declare.json(rules),
  }),
}));

/** The migrations that make the table. */
export const module = Migrations.make({
  name: "ledger-mappings",
  dependsOn: ["core"],
  versions: [
    {
      id: "0001_create_account_mappings",
      declared: Effect.map(tables, ({ mappings }) => [mappings]),
    },
  ],
});

/** The revision of a mapping that nobody has changed, which has no row. */
const unchanged = Revision.Revision.make("0");

/** The revision of a mapping's first rules. */
const first = Revision.Revision.make("1");

const isConflict = Schema.is(BizError.ConcurrencyConflict);

const conflict = (id: Tenancy.CompanyId, expected: Revision.Revision, actual: Revision.Revision) =>
  Effect.fail(
    new BizError.ConcurrencyConflict({ entity: AccountMapping.ENTITY, id, expected, actual }),
  );

const mappingOf = (
  companyId: Tenancy.CompanyId,
  row: Option.Option<MappingRow>,
): AccountMapping.AccountMapping =>
  new AccountMapping.AccountMapping({
    companyId,
    rules: Option.match(row, { onNone: () => [], onSome: (each) => each.rules }),
    revision: Option.some(Option.match(row, { onNone: () => unchanged, onSome: revisionOf })),
  });

/** What `AccountMappings` calls. */
export const make = Effect.fnUntraced(function* () {
  const { mappings } = yield* tables;
  const repository = yield* Repository.make({ table: mappings, entity, filterable: {} });
  const companies = yield* Company.CompanyRepository;
  const unitOfWork = yield* UnitOfWork.UnitOfWork;
  const recorder = yield* EventRecorder.EventRecorder;
  const store = documents(AccountMapping.ENTITY, repository, recorder);

  const load = (companyId: Tenancy.CompanyId) =>
    repository.get(companyId).pipe(
      Effect.asSome,
      Effect.catchTag("NotFound", () => Effect.succeedNone),
    );

  /** Stores a company's first rules, unless another change stored some since they were read. */
  const insert = Effect.fnUntraced(function* (next: MappingRow, events: ReadonlyArray<Happened>) {
    yield* repository
      .insert(next)
      .pipe(Effect.catchTag("AlreadyExists", () => conflict(next.id, unchanged, first)));
    yield* store.record(next, events);
    return next;
  });

  const implementation: AccountMappings.Implementation = {
    comparesRevisions: true,
    mapping: Effect.gen(function* () {
      const companyId = yield* Tenancy.currentCompany;
      return mappingOf(companyId, yield* load(companyId));
    }),
    change: Effect.fnUntraced(function* (decide, expected) {
      const companyId = yield* Tenancy.currentCompany;
      const changed = Effect.gen(function* () {
        const row = yield* load(companyId);
        const before = mappingOf(companyId, row);
        const actual = Option.getOrElse(before.revision, () => unchanged);
        if (expected !== undefined && expected !== actual) {
          return yield* conflict(companyId, expected, actual);
        }
        const after = yield* Effect.fromResult(decide(before.rules));
        if (Eq.equals(after, before.rules)) return before;
        const events = [
          happened(
            AccountMappingEvent.Changed,
            AccountMappingEvent.payloadOf(companyId, before.rules, after),
          ),
        ];
        const nextWith = (audit: Audit.AuditFields) =>
          new MappingRow({ id: companyId, companyId, rules: after, audit });
        const stored = yield* Option.match(row, {
          onNone: () => Effect.flatMap(Audit.created, (audit) => insert(nextWith(audit), events)),
          onSome: (each) => store.save(each, { next: nextWith(each.audit), events }),
        });
        return mappingOf(companyId, Option.some(stored));
      });
      return yield* UnitOfWork.within(
        unitOfWork,
        Effect.andThen(
          companies.get(companyId),
          // The repository reads the row again before it stages a write. A change that lands
          // between the two reads fails the command itself, which the unit of work never retries.
          Effect.retry(changed, {
            times: 4,
            while: (failure) => expected === undefined && isConflict(failure),
          }),
        ),
      );
    }),
  };
  return implementation;
});
