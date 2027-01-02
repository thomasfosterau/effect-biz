/** What only a SQL store can get wrong: two commands that commit at once. */
import { expect } from "vite-plus/test";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Identifier from "@thomasfosterau/effect-biz/Identifier";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import {
  as,
  newParty,
  organisation,
  otherTenant,
  person,
  takeEvents,
  withFields,
} from "../../../core/tests/party/fixtures.ts";
import { PartyStores } from "../../src/party/internal/stores.ts";
import { type Store, suite } from "./stores.ts";

const identifiers = [new Identifier.Identifier({ scheme: "AU.TEST", value: "123456" })];

const failures = <A, E>(outcomes: ReadonlyArray<Result.Result<A, E>>): ReadonlyArray<E> =>
  Array.getSomes(Array.map(outcomes, Result.getFailure));

export const uniqueSuite = (store: Store): void =>
  suite(store)("uniqueness", (it) => {
    it.effect("gives an identifier to one of two parties created at once", () =>
      Effect.gen(function* () {
        const parties = yield* Parties.Parties;
        const create = parties.create({ details: organisation("Acme Pty Ltd"), identifiers });
        const outcomes = yield* Effect.all([Effect.result(create), Effect.result(create)], {
          concurrency: "unbounded",
        });
        expect(failures(outcomes)).toEqual([
          new BizError.AlreadyExists({ entity: "PartyIdentifier", key: "AU.TEST" }),
        ]);
        expect((yield* parties.find({})).items).toHaveLength(1);
        expect(yield* takeEvents()).toHaveLength(1);
        // Another tenant's is its own.
        yield* create.pipe(as("ana", otherTenant));
      }).pipe(as("ana")),
    );

    it.effect("gives an account to one of two people linked to it at once", () =>
      Effect.gen(function* () {
        const parties = yield* Parties.Parties;
        const create = parties.create({ details: person("Sam", "Lee") });
        const people = [yield* create, yield* create];
        const outcomes = yield* Effect.forEach(
          people,
          ({ id }) => Effect.result(parties.linkAccount(id, { type: "User", id: "u1" })),
          { concurrency: "unbounded" },
        );
        expect(Array.map(failures(outcomes), ({ _tag }) => _tag)).toEqual(["AlreadyExists"]);
      }).pipe(as("ana")),
    );

    it.effect("refuses a write that takes another party's identifier, and keeps none of it", () =>
      Effect.gen(function* () {
        const repository = yield* PartyStores.from("parties");
        const holder = yield* newParty();
        yield* repository.insert(withFields(holder, { identifiers }));
        const other = yield* newParty();
        yield* repository.insert(other);
        const taken = withFields(other, { displayName: "Taken", identifiers });
        expect(yield* Effect.flip(repository.update(taken))).toBeInstanceOf(
          BizError.ConcurrencyConflict,
        );
        expect(yield* repository.get(other.id)).toEqual(other);
        expect((yield* repository.find({ search: "taken" })).items).toEqual([]);
      }).pipe(as("ana")),
    );

    it.effect("stores a party with more to look up than D1 binds in one statement", () =>
      Effect.gen(function* () {
        const repository = yield* PartyStores.from("parties");
        const party = withFields(yield* newParty(), {
          tags: Array.makeBy(150, (index) => `tag ${index}`),
        });
        yield* repository.insert(party);
        expect((yield* repository.find({ tag: "tag 149" })).items).toEqual([party]);
      }).pipe(as("ana")),
    );
  });
