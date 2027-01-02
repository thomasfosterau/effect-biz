/** What `StoredValues` and `StoredValueExpiry` do, over their tables. */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Company from "@thomasfosterau/effect-biz/Company";
import type * as EntityRef from "@thomasfosterau/effect-biz/EntityRef";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as CardCode from "@thomasfosterau/effect-biz/pos/CardCode";
import * as ExpirySettings from "@thomasfosterau/effect-biz/pos/ExpirySettings";
import * as ExpirySettingsEvent from "@thomasfosterau/effect-biz/pos/ExpirySettingsEvent";
import { Tills, Values } from "@thomasfosterau/effect-biz/pos/ProviderInternal";
import * as StoredValue from "@thomasfosterau/effect-biz/pos/StoredValue";
import * as StoredValueEntry from "@thomasfosterau/effect-biz/pos/StoredValueEntry";
import type * as StoredValueExpiry from "@thomasfosterau/effect-biz/pos/StoredValueExpiry";
import type * as StoredValues from "@thomasfosterau/effect-biz/pos/StoredValues";
import {
  dateAt,
  documents,
  everyPage,
  fieldsOf,
  happened,
  refuseIf,
} from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Array from "effect/Array";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { partiesAs } from "../../party/internal/reading.js";
import { posLookUp } from "./lookUp.js";
import { PosStores } from "./repositories.js";

const dependencies = Effect.all(
  {
    repositories: PosStores,
    companies: Company.CompanyRepository,
    parties: partiesAs(posLookUp),
    recorder: EventRecorder.EventRecorder,
    ids: Id.IdGenerator,
    unitOfWork: UnitOfWork.UnitOfWork,
    digest: Digest.Digest,
    random: SecureRandom.SecureRandom,
  },
  { concurrency: 1 },
);

type Dependencies = Effect.Success<typeof dependencies>;

const unknownCode = () => Tills.violation("unknown-code", "No gift card has this code");

/** Whatever version is stored. */
const latest = Option.none<number>();

/** One that a command leaves as it is. */
const unchanged = (next: StoredValue.StoredValue): Values.Changed => ({
  next,
  entries: [],
  events: [],
});

const serviceOf = ({
  repositories: { storedValues, entries, expirySettings },
  companies,
  parties,
  recorder,
  ids,
  unitOfWork,
  digest,
  random,
}: Dependencies): StoredValues.Implementation => {
  const store = documents(StoredValue.ENTITY, storedValues, recorder);
  const generate = <K extends string>(schema: Id.IdSchema<Id.BrandKey<K>>) =>
    Effect.provideService(Id.generate(schema), Id.IdGenerator, ids);

  /** When it is, by the clock and in a company. */
  const whenAt = Effect.fnUntraced(function* (companyId: Tenancy.CompanyId) {
    const now = yield* DateTime.now;
    const company = yield* companies.get(companyId);

    return yield* Effect.map(dateAt(company, now), (today) => ({ now, today }));
  });

  const termsOf = (companyId: Tenancy.CompanyId) =>
    Effect.map(
      expirySettings.of(companyId),
      Option.getOrElse(() => ExpirySettings.unset),
    );

  /** What is kept of a code, if it can be one. */
  const digestOf = (given: CardCode.Given) =>
    Effect.fromOption(CardCode.normalise(given), unknownCode).pipe(
      Effect.flatMap(CardCode.digestOf),
      Effect.provideService(Digest.Digest, digest),
    );

  /** Writes a change's entries. */
  const note = ({ next: { id: storedValueId, companyId }, entries: made }: Values.Changed) =>
    Effect.forEach(
      made,
      Effect.fnUntraced(function* (noted) {
        const id = yield* generate(StoredValueEntry.StoredValueEntryId);
        const audit = yield* Audit.created;
        yield* entries
          .insert(
            new StoredValueEntry.StoredValueEntry({
              id,
              companyId,
              storedValueId,
              ...noted,
              audit,
            }),
          )
          .pipe(Effect.catchTag("AlreadyExists", Effect.die));
      }),
      { concurrency: 1, discard: true },
    );

  /**
   * Changes one. Each writes its row at the version that was read, so of two
   * at once the later starts again, and decides on what the first left.
   */
  const changing = <E, R>(
    id: StoredValue.StoredValueId,
    version: Option.Option<number>,
    decide: (
      current: StoredValue.StoredValue,
      when: Values.When,
    ) => Effect.Effect<Values.Changed, E, R>,
  ) =>
    UnitOfWork.within(
      unitOfWork,
      Effect.gen(function* () {
        const current = yield* store.load(id, Option.getOrUndefined(version));
        const changed = yield* decide(current, yield* whenAt(current.companyId));
        yield* note(changed);
        const next = yield* store.save(current, changed);

        return { ...changed, next };
      }),
    );

  /** Changes one, and gives it as it is stored. */
  const change = <E, R>(...command: Parameters<typeof changing<E, R>>) =>
    Effect.map(changing(...command), ({ next }) => next);

  /** Makes a new one, in the open unit of work. */
  const issue = Effect.fnUntraced(function* (
    facts: Pick<StoredValue.StoredValue, "id" | "kind" | "customerId" | "ending">,
    input: StoredValue.IssueInput,
  ) {
    const companyId = yield* Tenancy.currentCompany;
    const made = yield* Effect.fromResult(
      Values.issued(
        { ...facts, companyId, audit: yield* Audit.created },
        input,
        yield* termsOf(companyId),
        yield* whenAt(companyId),
      ),
    );
    yield* note(made);
    return yield* store.insert(made);
  });

  const hasPaid = (id: StoredValue.StoredValueId, { entityKind, entityId }: EntityRef.EntityRef) =>
    entries
      .find({ eq: { storedValueId: id, kind: "spent", entityKind, entityId } }, { limit: 1 })
      .pipe(
        Effect.map(({ items }) => Array.isReadonlyArrayNonEmpty(items)),
        Effect.catchTag("ValidationError", Effect.die),
      );

  return {
    issueCard: Effect.fnUntraced(function* (input) {
      const id = yield* generate(StoredValue.StoredValueId);
      const code = yield* Effect.provideService(
        CardCode.generate,
        SecureRandom.SecureRandom,
        random,
      );
      const kept = yield* digestOf(code);
      const card = yield* UnitOfWork.within(
        unitOfWork,
        Effect.gen(function* () {
          yield* storedValues.keepCode(id, kept);
          return yield* issue(
            {
              id,
              kind: "gift-card",
              customerId: Option.none(),
              ending: Option.some(CardCode.endingOf(code)),
            },
            input,
          );
        }),
      );

      return { card, code };
    }),
    giveCredit: Effect.fnUntraced(function* ({ customerId, ...input }) {
      const id = yield* generate(StoredValue.StoredValueId);
      return yield* UnitOfWork.within(
        unitOfWork,
        Effect.gen(function* () {
          const customer = yield* parties.get(customerId);
          yield* refuseIf(Audit.isArchived(customer), () =>
            BizError.invalid(["customerId"], "Not an active party"),
          );
          return yield* issue(
            {
              id,
              kind: "store-credit",
              customerId: Option.some(customer.id),
              ending: Option.none(),
            },
            input,
          );
        }),
      );
    }),
    add: (id, input, version) =>
      change(id, Option.fromUndefinedOr(version), (current, when) =>
        Effect.flatMap(termsOf(current.companyId), (terms) =>
          Effect.fromResult(Values.added(current, input, terms, when)),
        ),
      ),
    get: storedValues.get,
    find: storedValues.find,
    entries: entries.find,
    lookUp: Effect.fnUntraced(function* (code) {
      const found = yield* storedValues.withCode(yield* digestOf(code));
      const id = yield* Effect.fromOption(found, unknownCode);
      // A code is written with its card, so one without it is a fault of ours.
      return yield* storedValues.get(id).pipe(Effect.catchTag("NotFound", Effect.die));
    }),
    hold: (id, { code, ...input }) =>
      change(id, latest, (current, when) =>
        Effect.gen(function* () {
          if (current.kind === "gift-card") {
            const given = yield* Effect.fromOption(Option.fromUndefinedOr(code), unknownCode);
            const found = yield* storedValues.withCode(yield* digestOf(given));
            yield* refuseIf(!Option.contains(found, id), unknownCode);
          }
          yield* refuseIf(yield* hasPaid(id, input.about), () =>
            Tills.violation("already-spent", "It has paid for the document", { storedValueId: id }),
          );
          return yield* Effect.fromResult(Values.held(current, input, when));
        }),
      ),
    release: (id, about) =>
      change(id, latest, (current) => Effect.succeed(Values.released(current, about))),
    spend: (id, about) =>
      change(id, latest, (current) =>
        Effect.flatMap(hasPaid(id, about), (isPaid) =>
          isPaid
            ? Effect.succeed(unchanged(current))
            : Effect.fromResult(Values.spent(current, about)),
        ),
      ),
    refund: (id, input, version) =>
      change(id, Option.fromUndefinedOr(version), (current, when) =>
        Effect.fromResult(Values.refunded(current, input, when)),
      ),
    block: (id, version) =>
      change(id, Option.fromUndefinedOr(version), (current) =>
        Effect.succeed(Values.blocked(current, true)),
      ),
    unblock: (id, version) =>
      change(id, Option.fromUndefinedOr(version), (current) =>
        Effect.succeed(Values.blocked(current, false)),
      ),
    expireDue: Effect.gen(function* () {
      const companyId = yield* Tenancy.currentCompany;
      const { today } = yield* whenAt(companyId);
      const due = yield* everyPage((page) =>
        storedValues.find({ eq: { companyId, isEmpty: false }, expiredOn: today }, page),
      );
      const expired = yield* Effect.forEach(
        due,
        ({ id }) =>
          Effect.map(
            changing(id, latest, (current, when) =>
              Effect.succeed(
                // None is lost when it was renewed or emptied since it was found, or a sale holds it.
                Option.getOrElse(Values.expired(current, when), () => unchanged(current)),
              ),
            ),
            ({ entries: lost }) => (Array.isReadonlyArrayNonEmpty(lost) ? [id] : []),
          ),
        { concurrency: 1 },
      );

      return Array.flatten(expired);
    }),
  };
};

/** What `StoredValues` calls. */
export const storedValues = Effect.map(dependencies, serviceOf);

const configured = (next: ExpirySettings.ExpirySettings) => ({
  next,
  events: [happened(ExpirySettingsEvent.Configured, ExpirySettingsEvent.payloadOf(next))],
});

/** What `StoredValueExpiry` calls. */
export const expiry = Effect.map(
  dependencies,
  ({
    repositories: { expirySettings },
    recorder,
    ids,
    unitOfWork,
  }): StoredValueExpiry.Implementation => {
    const store = documents(ExpirySettings.ENTITY, expirySettings, recorder);
    return {
      get: Effect.flatMap(Tenancy.currentCompany, expirySettings.of),
      configure: Effect.fnUntraced(function* (input) {
        const companyId = yield* Tenancy.currentCompany;
        const id = yield* Effect.provideService(
          Id.generate(ExpirySettings.ExpirySettingsId),
          Id.IdGenerator,
          ids,
        );
        return yield* UnitOfWork.within(
          unitOfWork,
          Effect.gen(function* () {
            const current = yield* expirySettings.of(companyId);
            if (Option.isSome(current)) {
              const { value } = current;
              const next = new ExpirySettings.ExpirySettings({ ...fieldsOf(value), ...input });
              return yield* store.save(value, configured(next));
            }
            const audit = yield* Audit.created;
            return yield* store.insert(
              configured(
                new ExpirySettings.ExpirySettings({
                  id,
                  companyId,
                  ...ExpirySettings.unset,
                  ...input,
                  audit,
                }),
              ),
            );
          }),
        );
      }),
    };
  },
);
