/** What `Assets` does, over the stores. */

import * as Asset from "@thomasfosterau/effect-biz/assets/Asset";
import * as AssetEvent from "@thomasfosterau/effect-biz/assets/AssetEvent";
import type * as Assets from "@thomasfosterau/effect-biz/assets/Assets";
import * as Placement from "@thomasfosterau/effect-biz/assets/Placement";
import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import type * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Company from "@thomasfosterau/effect-biz/Company";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Money from "@thomasfosterau/effect-biz/Money";
import * as NumberSequence from "@thomasfosterau/effect-biz/NumberSequence";
import {
  documents,
  everyPage,
  expecting,
  fieldsOf,
  happened,
  type Happened,
  lifecycleTools,
  patched,
  refuseIf,
  todayAt,
} from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import { placing } from "./placing.js";
import { AssetStores } from "./stores.js";

const given = Option.fromUndefinedOr;

const working = Asset.WorkingStatus.literals;

/** A rule of this module that a command breaks. */
const violation = (code: string, reason: string) =>
  new BizError.BusinessRuleViolation({ code: `assets.${code}`, reason, details: Option.none() });

/** An asset with some fields changed. */
const withFields = (current: Asset.Asset, changes: Partial<Asset.Asset>) =>
  new Asset.Asset({ ...fieldsOf(current), ...changes });

/** The fields of its own in which an asset is not as it was. */
const changedFrom = (current: Asset.Asset, next: Asset.Asset) =>
  Array.filter(
    AssetEvent.ChangedField.literals,
    (field) => !Equal.equals(current[field], next[field]),
  );

/** Refuses an asset that the company has parted with. */
const stillHad = (asset: Asset.Asset, command: string) =>
  expecting<Asset.Status>(Asset.ENTITY, asset, working, command);

const ofCompany =
  (companyId: Tenancy.CompanyId) =>
  <A, E, R>(self: Effect.Effect<A, E, R>) =>
    Tenancy.withCompany(self, companyId);

/** Refuses an amount that the company does not keep its books in. */
const checkAmount = (
  { baseCurrency }: Company.Company,
  field: string,
  amount: Option.Option<Money.Money>,
) =>
  refuseIf(
    Option.exists(
      amount,
      (money) => money.currency !== baseCurrency || Result.isFailure(Money.toMinorUnits(money)),
    ),
    () => BizError.invalid([field], `Not a whole amount in ${baseCurrency}`),
  );

/** What `Assets` calls. */
export const assets = Effect.fnUntraced(function* () {
  const { assets: repository, placements, hold } = yield* AssetStores;
  const companies = yield* Company.CompanyRepository;
  const numbers = yield* NumberSequence.NumberSequences;
  const { unitOfWork, recorder, ids } = yield* lifecycleTools;
  const checkPlacing = yield* placing;
  const store = documents(Asset.ENTITY, repository, recorder);

  const generate = <I extends string>(schema: Id.IdSchema<Id.BrandKey<I>>) =>
    Effect.provideService(Id.generate(schema), Id.IdGenerator, ids);

  /** The day given, which is not to come, or else today. */
  const dayOf = Effect.fnUntraced(function* (
    company: Company.Company,
    field: string,
    day?: CalendarDate.CalendarDate,
  ) {
    const today = yield* todayAt(company);
    const on = day ?? today;
    yield* refuseIf(on > today, () => BizError.invalid([field], "The day is yet to come"));

    return on;
  });

  /** Checks an asset's own fields that are checked against the company. */
  const checkOwn = Effect.fnUntraced(function* (
    company: Company.Company,
    { cost, acquiredOn }: Pick<Asset.Asset, "cost" | "acquiredOn">,
  ) {
    yield* checkAmount(company, "cost", cost);
    yield* dayOf(company, "acquiredOn", Option.getOrUndefined(acquiredOn));
  });

  /** Refuses what an asset can't be a part of: another company's, one archived or gone, itself. */
  const checkParent = Effect.fnUntraced(function* (
    self: Pick<Asset.Asset, "id" | "companyId">,
    parentId: Option.Option<Asset.AssetId>,
  ) {
    const climb = (
      id: Option.Option<Asset.AssetId>,
    ): Effect.Effect<
      void,
      BizError.BusinessRuleViolation | BizError.Unavailable,
      Tenancy.TenantContext
    > =>
      Option.match(id, {
        onNone: () => Effect.void,
        onSome: (above) =>
          Effect.andThen(
            refuseIf(above === self.id, () =>
              violation("parent-cycle", "An asset is not part of itself"),
            ),
            Effect.flatMap(repository.getMany([above]), (found) =>
              climb(Option.flatMap(Array.head(found), (each) => each.parentId)),
            ),
          ),
      });
    if (Option.isNone(parentId)) return;
    yield* climb(parentId);
    const [parent] = yield* repository.getMany([parentId.value]);
    yield* refuseIf(
      parent === undefined ||
        parent.companyId !== self.companyId ||
        Audit.isArchived(parent) ||
        parent.status === "disposed",
      () => BizError.invalid(["parentId"], "Not an asset that the company has"),
    );
  });

  /** What is directly part of some assets, and not archived or gone. */
  const partsOf = (
    parentIds: ReadonlyArray<Asset.AssetId>,
  ): Effect.Effect<ReadonlyArray<Asset.Asset>, BizError.Unavailable, Tenancy.TenantContext> =>
    everyPage((page) => repository.find({ parentIds, in: { status: working } }, page)).pipe(
      Effect.catchTag("ValidationError", Effect.die),
    );

  /** Everything that is part of some assets, at any depth. */
  const within = (parents: ReadonlyArray<Asset.Asset>): ReturnType<typeof partsOf> =>
    Array.isReadonlyArrayNonEmpty(parents)
      ? Effect.flatMap(partsOf(Array.map(parents, ({ id }) => id)), (parts) =>
          Effect.map(within(parts), Array.prependAll(parts)),
        )
      : Effect.succeed([]);

  /** Runs a command on a stored asset for its company, in one unit of work. */
  const command = <A, E, R>(
    id: Asset.AssetId,
    version: Option.Option<number>,
    run: (current: Asset.Asset, company: Company.Company) => Effect.Effect<A, E, R>,
  ) =>
    UnitOfWork.within(
      unitOfWork,
      Effect.gen(function* () {
        const current = yield* store.load(id, Option.getOrUndefined(version));
        const company = yield* companies.get(current.companyId);
        return yield* run(current, company).pipe(ofCompany(company.id));
      }),
    );

  /** As `command`, with what is part of what in the company held. */
  const holding = <A, E, R>(
    id: Asset.AssetId,
    version: Option.Option<number>,
    run: (current: Asset.Asset, company: Company.Company) => Effect.Effect<A, E, R>,
  ) =>
    UnitOfWork.within(
      unitOfWork,
      Effect.andThen(
        Effect.flatMap(repository.get(id), ({ companyId }) => hold(companyId)),
        command(id, version, run),
      ),
    );

  /** Writes down where an asset is from the day it was placed on. */
  const place = (asset: Asset.Asset, id: Placement.PlacementId) =>
    Effect.flatMap(Audit.created, (audit) =>
      placements
        .insert(
          new Placement.Placement({
            id,
            companyId: asset.companyId,
            assetId: asset.id,
            assetVersion: asset.audit.version,
            startsOn: asset.placedOn,
            place: asset.place,
            custodianId: asset.custodianId,
            departmentId: asset.departmentId,
            audit,
          }),
        )
        .pipe(Effect.catchTag("AlreadyExists", Effect.die)),
    );

  /** Moves one asset, unless it is there already. */
  const move = Effect.fnUntraced(function* (
    current: Asset.Asset,
    { on: _, ...changes }: Asset.TransferInput,
    on: CalendarDate.CalendarDate,
  ) {
    const placed = new Asset.Asset(patched(current, changes));
    if (Equal.equals(placed, current)) return current;
    yield* refuseIf(on < current.placedOn, () =>
      BizError.invalid(["on"], `Asset ${current.number} has been moved since`),
    );
    const placementId = yield* generate(Placement.PlacementId);
    const stored = yield* store.save(current, {
      next: withFields(placed, { placedOn: on }),
      events: [
        happened(AssetEvent.Transferred, {
          ...AssetEvent.payloadOf(current),
          category: current.category,
          cost: current.cost,
          placementId,
          on,
          fromDepartmentId: current.departmentId,
          toDepartmentId: placed.departmentId,
        }),
      ],
    });
    yield* place(stored, placementId);

    return stored;
  });

  /** Takes one asset off the register. */
  const disposeOf = Effect.fnUntraced(function* (current: Asset.Asset, disposal: Asset.Disposal) {
    yield* refuseIf(
      disposal.on < current.placedOn ||
        Option.exists(current.acquiredOn, (day) => disposal.on < day),
      () => BizError.invalid(["on"], `The company got or moved asset ${current.number} since`),
    );
    const { on, method, proceeds, withId } = disposal;
    return yield* store.save(current, {
      next: withFields(current, { status: "disposed", disposal: Option.some(disposal) }),
      events: [
        happened(AssetEvent.Disposed, {
          ...AssetEvent.payloadOf(current),
          category: current.category,
          cost: current.cost,
          on,
          method,
          proceeds,
          withId,
        }),
      ],
    });
  });

  const changeTo = (current: Asset.Asset, next: Asset.Asset, event: Happened) =>
    store.save(current, { next, events: [event] });

  const implementation: Assets.Implementation = {
    get: repository.get,
    find: repository.find,
    create: Effect.fnUntraced(function* (input) {
      const companyId = yield* Tenancy.currentCompany;
      const id = yield* generate(Asset.AssetId);
      const placementId = yield* generate(Placement.PlacementId);
      const parentId = given(input.parentId);
      return yield* UnitOfWork.within(
        unitOfWork,
        Effect.gen(function* () {
          if (Option.isSome(parentId)) yield* hold(companyId);
          const company = yield* companies.get(companyId);
          const own = { cost: given(input.cost), acquiredOn: given(input.acquiredOn) };
          yield* checkOwn(company, own);
          yield* checkParent({ id, companyId }, parentId);
          const placedOn = yield* dayOf(company, "placedOn", input.placedOn);
          const placed = {
            place: given(input.place),
            custodianId: given(input.custodianId),
            departmentId: given(input.departmentId),
          };
          yield* checkPlacing(placed, companyId, placedOn);
          const number = input.number ?? (yield* numbers.next(companyId, Asset.documentType));
          const { items: numbered } = yield* repository.find(
            { eq: { companyId, number }, archived: "include" },
            { limit: 1 },
          );
          yield* refuseIf(
            Array.isReadonlyArrayNonEmpty(numbered),
            () => new BizError.AlreadyExists({ entity: Asset.ENTITY, key: number }),
          );
          const next = new Asset.Asset({
            id,
            companyId,
            number,
            category: input.category,
            description: input.description,
            make: given(input.make),
            model: given(input.model),
            serialNumber: given(input.serialNumber),
            parentId,
            ...own,
            warrantyEndsOn: given(input.warrantyEndsOn),
            insuredUntil: given(input.insuredUntil),
            status: input.status ?? "in-service",
            ...placed,
            placedOn,
            disposal: Option.none(),
            audit: yield* Audit.created,
          });
          yield* store.insert({
            next,
            events: [happened(AssetEvent.Created, AssetEvent.payloadOf(next))],
          });
          yield* place(next, placementId);

          return next;
        }),
      );
    }),
    update: (id, input, version) =>
      (input.parentId === undefined ? command : holding)(id, given(version), (current, company) =>
        Effect.gen(function* () {
          yield* stillHad(current, "update");
          const next = new Asset.Asset(patched(current, input));
          yield* checkOwn(company, next);
          if (input.parentId !== undefined) yield* checkParent(current, input.parentId);
          const changed = changedFrom(current, next);
          const event = happened(AssetEvent.Updated, { ...AssetEvent.payloadOf(next), changed });
          return yield* changeTo(current, next, event);
        }),
      ),
    setStatus: (id, status, version) =>
      command(id, given(version), (current) =>
        Effect.andThen(
          stillHad(current, "set-status"),
          changeTo(
            current,
            withFields(current, { status }),
            happened(AssetEvent.StatusChanged, AssetEvent.payloadOf(current)),
          ),
        ),
      ),
    transfer: (id, input, version) =>
      holding(id, given(version), (current, company) =>
        Effect.gen(function* () {
          yield* stillHad(current, "transfer");
          const on = yield* dayOf(company, "on", input.on);
          yield* checkPlacing(input, company.id, on);
          const moved = yield* move(current, input, on);
          const parts = yield* within([current]);
          yield* Effect.forEach(parts, (part) => move(part, input, on), {
            concurrency: 1,
            discard: true,
          });

          return moved;
        }),
      ),
    dispose: (id, input, version) =>
      holding(id, given(version), (current, company) =>
        Effect.gen(function* () {
          yield* stillHad(current, "dispose");
          const proceeds = given(input.proceeds);
          yield* checkAmount(company, "proceeds", proceeds);
          const disposal: Asset.Disposal = {
            on: yield* dayOf(company, "on", input.on),
            method: input.method,
            reason: given(input.reason),
            proceeds,
            withId: Option.none(),
          };
          const parts = yield* within([current]);
          const withWhole = { ...disposal, proceeds: Option.none(), withId: Option.some(id) };
          yield* Effect.forEach(parts, (part) => disposeOf(part, withWhole), {
            concurrency: 1,
            discard: true,
          });
          return yield* disposeOf(current, disposal);
        }),
      ),
    placements: (id, request) =>
      Effect.andThen(repository.get(id), placements.of({ assetId: id, order: "asc" }, request)),
    placementOn: (id, day) =>
      Effect.gen(function* () {
        const { disposal } = yield* repository.get(id);
        if (Option.exists(disposal, ({ on }) => on < day)) return Option.none();
        const { items } = yield* placements.of(
          { assetId: id, startedBy: day, order: "desc" },
          { limit: 1 },
        );

        return Array.head(items);
      }),
    archive: (id, version) =>
      holding(id, given(version), (current) =>
        Effect.gen(function* () {
          yield* stillHad(current, "archive");
          const parts = yield* partsOf([id]);
          yield* refuseIf(Array.isReadonlyArrayNonEmpty(parts), () =>
            violation("has-parts", "Something is part of the asset"),
          );
          const stored = yield* repository.archive(id, current.audit.version);
          yield* store.record(stored, [
            happened(AssetEvent.Archived, AssetEvent.payloadOf(stored)),
          ]);

          return stored;
        }),
      ),
    restore: (id, version) =>
      holding(id, given(version), (current) =>
        Effect.gen(function* () {
          yield* checkParent(current, current.parentId);
          const stored = yield* repository.restore(id, current.audit.version);
          yield* store.record(stored, [
            happened(AssetEvent.Restored, AssetEvent.payloadOf(stored)),
          ]);

          return stored;
        }),
      ),
  };

  return implementation;
});
