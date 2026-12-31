/** What `TaxCodes` and `TaxSettings` do, over their tables. */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Entity from "@thomasfosterau/effect-biz/Entity";
import {
  documents,
  everyPage,
  fieldsOf,
  happened,
  lifecycle,
  lifecycleTools,
  patched,
  refuseIf,
} from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Settings from "@thomasfosterau/effect-biz/tax/Settings";
import * as SettingsEvent from "@thomasfosterau/effect-biz/tax/SettingsEvent";
import * as TaxCode from "@thomasfosterau/effect-biz/tax/TaxCode";
import * as TaxCodeEvent from "@thomasfosterau/effect-biz/tax/TaxCodeEvent";
import type * as TaxCodes from "@thomasfosterau/effect-biz/tax/TaxCodes";
import type * as TaxSettings from "@thomasfosterau/effect-biz/tax/TaxSettings";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as String from "effect/String";
import * as Repository from "../../Repository.js";
import { tables } from "./tables.js";

/** What `TaxCodes` and `TaxSettings` call. */
export const implementations = Effect.fnUntraced(function* () {
  const { codes, settings } = yield* tables;
  const codeRepository = yield* Repository.make({
    table: codes,
    entity: Entity.make(TaxCode.ENTITY, TaxCode.TaxCode),
    filterable: { companyId: "id", code: "text", name: "text", use: "text", kind: "text" },
    searchable: ["code", "name"],
  });
  const settingsRepository = yield* Repository.make({
    table: settings,
    entity: Entity.make(Settings.ENTITY, Settings.Settings),
    filterable: { companyId: "id" },
  });
  const tools = yield* lifecycleTools;
  const { transact, insert, change, generate, archive, ...common } = lifecycle(tools, {
    entity: TaxCode.ENTITY,
    repository: codeRepository,
    events: TaxCodeEvent,
    payload: TaxCodeEvent.payloadOf,
  });
  const store = documents(Settings.ENTITY, settingsRepository, tools.recorder);

  const settingsOf = (companyId: Tenancy.CompanyId) =>
    settingsRepository.find({ eq: { companyId } }, { limit: 1 }).pipe(
      Effect.catchTag("ValidationError", Effect.die),
      Effect.map(({ items }) => Array.head(items)),
    );

  /** The codes of a company, which has few, so all are read. */
  const codesOf = (companyId: Tenancy.CompanyId) =>
    everyPage((request) =>
      codeRepository.find({ eq: { companyId }, archived: "include" }, request),
    );

  const taxCodes: TaxCodes.Implementation = {
    ...common,
    create: Effect.fnUntraced(function* (input) {
      const companyId = yield* Tenancy.currentCompany;
      const id = yield* generate(TaxCode.TaxCodeId);
      const audit = yield* Audit.created;
      const next = new TaxCode.TaxCode({ rates: [], ...input, id, companyId, audit });
      return yield* transact(
        Effect.gen(function* () {
          yield* refuseIf(
            Array.some(
              yield* codesOf(companyId),
              ({ code }) => String.toLowerCase(code) === String.toLowerCase(input.code),
            ),
            () => new BizError.AlreadyExists({ entity: TaxCode.ENTITY, key: input.code }),
          );
          return yield* insert(next);
        }),
      );
    }),
    update: (id, input, version) =>
      change(id, Option.fromUndefinedOr(version), (current) => {
        const next = new TaxCode.TaxCode(patched(current, input));
        return Effect.as(Effect.fromResult(TaxCode.checkRates(next)), next);
      }),
    archive: Effect.fnUntraced(function* (id, version) {
      return yield* transact(
        Effect.gen(function* () {
          const { companyId, code } = yield* codeRepository.get(id);
          const current = yield* settingsOf(companyId);
          yield* refuseIf(
            Option.exists(current, ({ rules }) =>
              Array.some(rules, ({ taxCodeId }) => taxCodeId === id),
            ),
            () =>
              new BizError.BusinessRuleViolation({
                code: "tax.code-in-use",
                reason: `A rule of the company's tax settings gives ${code}`,
                details: Option.some({ code }),
              }),
          );
          return yield* archive(id, version);
        }),
      );
    }),
  };

  const taxSettings: TaxSettings.Implementation = {
    get: Effect.gen(function* () {
      return yield* settingsOf(yield* Tenancy.currentCompany);
    }),
    configure: Effect.fnUntraced(function* (input) {
      const companyId = yield* Tenancy.currentCompany;
      const id = yield* generate(Settings.SettingsId);
      return yield* transact(
        Effect.gen(function* () {
          const current = yield* settingsOf(companyId);
          yield* Effect.fromResult(
            Settings.checkRules(input.rules ?? [], yield* codesOf(companyId)),
          );
          const event = (next: Settings.Settings) => [
            happened(SettingsEvent.Configured, { settingsId: next.id, companyId }),
          ];
          if (Option.isSome(current)) {
            const next = new Settings.Settings({ ...fieldsOf(current.value), ...input });
            return yield* store.save(current.value, { next, events: event(next) });
          }
          const audit = yield* Audit.created;
          const next = new Settings.Settings({
            ...Settings.unset,
            ...input,
            id,
            companyId,
            audit,
          });
          return yield* store.insert({ next, events: event(next) });
        }),
      );
    }),
  };
  return { taxCodes, taxSettings };
});
