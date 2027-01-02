/** What becomes of the profiles of parties that are merged. */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import type * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as Profile from "@thomasfosterau/effect-biz/party/Profile";
import * as ProfileEvent from "@thomasfosterau/effect-biz/party/ProfileEvent";
import { ProfileCommands as Commands } from "@thomasfosterau/effect-biz/party/ProviderInternal";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Struct from "effect/Struct";
import type { PartyStores } from "./stores.js";

type Repositories = PartyStores["Service"]["profiles"];
type Recorder = EventRecorder.EventRecorder["Service"];

/** Which of a merge's addresses stands for each. */
type KeptFor = (id: Party.PartyAddressId) => Party.PartyAddressId;

/**
 * Leaves the survivor one customer profile with a company, from those of
 * every party in a merge: its own, or the first there is. It is on hold if any
 * of them was. The rest are archived.
 */
export const customers = (
  repository: Repositories["customers"],
  recorder: Recorder,
  survivorId: Party.PartyId,
  keptFor: KeptFor,
) =>
  Effect.fnUntraced(function* (profiles: Array.NonEmptyReadonlyArray<Profile.CustomerProfile>) {
    const first = Array.headNonEmpty(profiles);
    const onCreditHold = Array.some(profiles, (each) => each.onCreditHold);
    yield* archiveOthers(repository, profiles, survivorId);
    if (first.partyId === survivorId) {
      if (onCreditHold) {
        yield* repository
          .execute(
            Commands.customerAggregate,
            first.id,
            new Commands.PlaceHold(),
            first.audit.version,
          )
          .pipe(Effect.provideService(EventRecorder.EventRecorder, recorder));
      }
      return;
    }
    const moved = new Profile.CustomerProfile({
      ...Struct.omit(first, [
        "id",
        "partyId",
        "onCreditHold",
        "billingAddressId",
        "shippingAddressId",
        "audit",
      ]),
      id: Profile.profileIdOf(first.companyId, survivorId),
      partyId: survivorId,
      onCreditHold,
      billingAddressId: Option.map(first.billingAddressId, keptFor),
      shippingAddressId: Option.map(first.shippingAddressId, keptFor),
      audit: yield* Audit.created,
    });
    yield* repository.insert(moved);
    yield* recorder.record(
      ProfileEvent.CustomerProfileSet.of({
        aggregate: { kind: Profile.CUSTOMER_ENTITY, id: moved.id, version: 1 },
        payload: Commands.payloadOf(moved),
      }),
    );
  });

/** Leaves the survivor one supplier profile with a company, as {@link customers} does a customer's. */
export const suppliers = (
  repository: Repositories["suppliers"],
  recorder: Recorder,
  survivorId: Party.PartyId,
  keptFor: KeptFor,
) =>
  Effect.fnUntraced(function* (profiles: Array.NonEmptyReadonlyArray<Profile.SupplierProfile>) {
    const first = Array.headNonEmpty(profiles);
    yield* archiveOthers(repository, profiles, survivorId);
    if (first.partyId === survivorId) return;
    const moved = new Profile.SupplierProfile({
      ...Struct.omit(first, ["id", "partyId", "remittanceAddressId", "audit"]),
      id: Profile.profileIdOf(first.companyId, survivorId),
      partyId: survivorId,
      remittanceAddressId: Option.map(first.remittanceAddressId, keptFor),
      audit: yield* Audit.created,
    });
    yield* repository.insert(moved);
    yield* recorder.record(
      ProfileEvent.SupplierProfileSet.of({
        aggregate: { kind: Profile.SUPPLIER_ENTITY, id: moved.id, version: 1 },
        payload: Commands.payloadOf(moved),
      }),
    );
  });

/** Archives the profiles of a merge's other parties. */
const archiveOthers = <B, E, R>(
  {
    archive,
  }: { readonly archive: (id: Profile.ProfileId, version: number) => Effect.Effect<B, E, R> },
  profiles: ReadonlyArray<Pick<Profile.CustomerProfile, "id" | "partyId" | "audit">>,
  survivorId: Party.PartyId,
) =>
  Effect.forEach(
    Array.filter(profiles, ({ partyId }) => partyId !== survivorId),
    ({ id, audit }) => archive(id, audit.version),
    { concurrency: 1, discard: true },
  );
