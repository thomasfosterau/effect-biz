import * as Auth from "@thomasfosterau/effect-auth";
import { layer } from "@effect/vitest";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import type * as Provider from "@thomasfosterau/effect-biz/Provider";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Account from "../../src/ledger/Account.ts";
import * as Accounts from "../../src/ledger/Accounts.ts";
import * as Journal from "../../src/ledger/Journal.ts";
import * as Journals from "../../src/ledger/Journals.ts";
import * as Testing from "../../src/ledger/Testing.ts";
import { fieldsOf } from "../../src/internal/copying.ts";
import { asLee, inCompany, servicesOver, storesMemory } from "./fixtures.ts";

const asAna = Auth.Authorizer.CurrentPrincipal.provide(Auth.Entity.ref("User", "ana"));

/** An answer without its revision, from a ledger that is asked as one user of its own. */
const accountFrom = <E extends BizError.BizError, R>(
  call: Effect.Effect<Account.Account, E | BizError.Forbidden, R>,
) =>
  asAna(call).pipe(
    Effect.catchTag("Forbidden", Effect.die),
    Effect.map((each) => new Account.Account({ ...fieldsOf(each), revision: Option.none() })),
  );

const journalFrom = <E extends BizError.BizError, R>(
  call: Effect.Effect<Journal.Journal, E | BizError.Forbidden, R>,
) =>
  asAna(call).pipe(
    Effect.catchTag("Forbidden", Effect.die),
    Effect.map((each) => new Journal.Journal({ ...fieldsOf(each), revision: Option.none() })),
  );

/** A provider that can do less: it has no groups, and does not compare revisions. */
const lesser = Layer.mergeAll(
  Layer.effect(
    Accounts.Accounts,
    Effect.flatMap(Accounts.Accounts, (theirs) =>
      Accounts.make({
        comparesRevisions: false,
        create: (input): ReturnType<Provider.Implementation<Accounts.Service>["create"]> =>
          input.isGroup === true
            ? Effect.fail(new BizError.Unsupported({ service: "Lesser", feature: "groups" }))
            : accountFrom(theirs.create(input)),
        update: (id, input) => accountFrom(theirs.update(id, input)),
        archive: (id) => accountFrom(theirs.archive(id)),
        restore: (id) => accountFrom(theirs.restore(id)),
        get: (id) => accountFrom(theirs.get(id)),
        find: (query, request) =>
          asAna(theirs.find(query, request)).pipe(Effect.catchTag("Forbidden", Effect.die)),
      }),
    ),
  ),
  Layer.effect(
    Journals.Journals,
    Effect.flatMap(Journals.Journals, (theirs) =>
      Journals.make({
        comparesRevisions: false,
        create: (input) => journalFrom(theirs.create(input)),
        update: (id, input) => journalFrom(theirs.update(id, input)),
        post: (id) => journalFrom(theirs.post(id)),
        cancel: (id) => journalFrom(theirs.cancel(id)),
        reverse: (id, input) => journalFrom(theirs.reverse(id, input)),
        get: (id) => journalFrom(theirs.get(id)),
        find: (query, request) =>
          asAna(theirs.find(query, request)).pipe(Effect.catchTag("Forbidden", Effect.die)),
      }),
    ),
  ),
).pipe(Layer.provideMerge(servicesOver(storesMemory)));

layer(lesser, { buildPerTest: true })("The contract, on a provider that can do less", (it) =>
  Arr.forEach(Testing.contract({ denied: asLee }), ({ name, run }) =>
    it.effect(name, () => inCompany(run)),
  ),
);
