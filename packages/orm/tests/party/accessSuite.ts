import { expect } from "vite-plus/test";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Effect from "effect/Effect";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import * as PartyDirectory from "../../src/party/PartyDirectory.ts";
import { as, organisation, otherTenant, person } from "../../../core/tests/party/fixtures.ts";
import { type Store, suite } from "./stores.ts";

const user = Auth.Entity.ref("User", "u1");
const party = (id: string) => Auth.Entity.entityValue(Auth.Entity.ref("Party", id));

export const accessSuite = (store: Store): void =>
  suite(store)("PartyDirectory.resolver", (it) => {
    it.effect(
      "adds the person and their organisations to the host's own entity, as they are now",
      () =>
        Effect.gen(function* () {
          const parties = yield* Parties.Parties;
          const own = Auth.Entity.entity(user, {
            attributes: { plan: "pro" },
            parents: [Auth.Entity.ref("Role", "member")],
          });
          const resolver = yield* PartyDirectory.resolver(
            Auth.Authorizer.memoryEntityResolver([own]),
          );
          const resolve = resolver.resolve([user]);
          expect(yield* resolve).toEqual([own]);

          const managed = yield* parties.create({ details: organisation("Managed Pty Ltd") });
          const other = yield* parties.create({ details: organisation("Other Pty Ltd") });
          const { id } = yield* parties.create({ details: person("Sam", "Lee") });
          yield* parties.linkAccount(id, user);
          yield* parties.relate(id, { kind: "contact-of", partyId: managed.id, role: "manager" });
          yield* parties.relate(id, { kind: "contact-of", partyId: other.id });
          expect(yield* resolve).toEqual([
            {
              ...own,
              attributes: {
                plan: "pro",
                party: party(id),
                contactOf: [party(managed.id), party(other.id)],
                managerOf: [party(managed.id)],
              },
            },
          ]);
          expect(yield* resolve.pipe(as("ana", otherTenant))).toEqual([own]);

          yield* parties.archive(id);
          expect(yield* resolve).toEqual([own]);
        }).pipe(as("ana")),
    );

    it.effect("fails without a tenant, so the decision is refused", () =>
      Effect.gen(function* () {
        const resolver = yield* PartyDirectory.resolver();
        expect(yield* Effect.flip(resolver.resolve([user]))).toMatchObject({ _tag: "AuthError" });
      }),
    );
  });
