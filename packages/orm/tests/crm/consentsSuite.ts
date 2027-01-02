/** What the consent service does, whatever stores the consents. */
import { expect } from "vite-plus/test";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import type * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as TestClock from "effect/testing/TestClock";
import type * as Consent from "@thomasfosterau/effect-biz/crm/Consent";
import * as ConsentEvent from "@thomasfosterau/effect-biz/crm/ConsentEvent";
import * as Consents from "@thomasfosterau/effect-biz/crm/Consents";
import * as ConsentSubscriber from "../../src/crm/ConsentSubscriber.ts";
import { as, handleAll, organisation, otherTenant, refusalsOf, takeEvents } from "./fixtures.ts";
import { type Storage, suite } from "./suites.ts";

/** What each change recorded: its channel, what it became, and where. */
const events = Effect.map(takeEvents([ConsentEvent.Changed]), (found) =>
  Array.map(found, ({ payload }) => payload),
);

const newParty = Effect.fnUntraced(function* (name: string) {
  const parties = yield* Parties.Parties;

  return (yield* parties.create({ details: organisation(name) })).id;
});

const express: Consent.GrantInput = {
  channel: "email",
  basis: "express",
  source: "checkout",
  wordingVersion: "2026-01",
};

const agreed = {
  status: "granted",
  basis: "express",
  source: "old-system",
  wordingVersion: "2020-01",
} as const;

/** So many days after the test's clock starts. */
const day = (days: number) => DateTime.makeUnsafe(days * 24 * 60 * 60 * 1000);

const inferred: Consent.GrantInput = {
  channel: "email",
  basis: "inferred",
  source: "membership",
};

const statusOf = Effect.fnUntraced(function* (partyId: Party.PartyId) {
  const consents = yield* Consents.Consents;

  return Array.map(yield* consents.forParty(partyId), ({ channel, status, basis }) => [
    channel,
    status,
    Option.getOrNull(basis),
  ]);
});

export const consentsSuite = <E>(storage: Storage<E>): void =>
  suite("consents", storage, (test) => {
    test("keeps the evidence of a grant and of what ended it", () =>
      Effect.gen(function* () {
        const consents = yield* Consents.Consents;
        const id = yield* newParty("Acme");
        yield* consents.grant(id, express);
        yield* TestClock.adjust("1 day");
        yield* consents.unsubscribe(id, { source: "unsubscribe-link", channels: ["email"] });

        const [consent] = yield* consents.forParty(id);
        expect(consent?.status).toBe("withdrawn");
        expect(
          Array.map(consent?.changes ?? [], ({ status, source, wordingVersion, by }) => ({
            status,
            source,
            wording: Option.getOrNull(wordingVersion),
            by,
          })),
        ).toEqual([
          { status: "granted", source: "checkout", wording: "2026-01", by: "ana" },
          { status: "withdrawn", source: "unsubscribe-link", wording: null, by: "ana" },
        ]);
        expect(yield* events).toMatchObject([
          { partyId: id, channel: "email", status: "granted", basis: "express" },
          { partyId: id, channel: "email", status: "withdrawn", basis: null },
        ]);
      }).pipe(as("ana")));

    test("says who may be sent marketing: nobody without a record", () =>
      Effect.gen(function* () {
        const consents = yield* Consents.Consents;
        const [yes, no, unknown] = [
          yield* newParty("Yes"),
          yield* newParty("No"),
          yield* newParty("Unknown"),
        ];
        yield* consents.grant(yes, inferred);
        yield* consents.unsubscribe(no, { source: "phone-call" });

        expect(yield* consents.granted([unknown, no, yes], "email")).toEqual([yes]);
        expect(yield* consents.granted([yes], "sms")).toEqual([]);
      }).pipe(as("ana")));

    test("unsubscribes from every channel, agreed to before or not", () =>
      Effect.gen(function* () {
        const consents = yield* Consents.Consents;
        const id = yield* newParty("Acme");
        yield* consents.grant(id, express);
        yield* consents.unsubscribe(id, { source: "unsubscribe-link" });
        expect(yield* statusOf(id)).toEqual([
          ["email", "withdrawn", null],
          ["sms", "withdrawn", null],
          ["phone", "withdrawn", null],
          ["post", "withdrawn", null],
        ]);
      }).pipe(as("ana")));

    test("takes only express consent once it was withdrawn", () =>
      Effect.gen(function* () {
        const consents = yield* Consents.Consents;
        const id = yield* newParty("Acme");
        yield* consents.unsubscribe(id, { source: "phone-call", channels: ["email"] });
        const refused = yield* Effect.flip(consents.grant(id, inferred));
        expect(refused).toMatchObject({
          _tag: "BusinessRuleViolation",
          code: "crm.consent-withdrawn",
        });
        expect((yield* consents.grant(id, express)).status).toBe("granted");
      }).pipe(as("ana")));

    test("records a grant once, and does not let an inferred one weaken it", () =>
      Effect.gen(function* () {
        const consents = yield* Consents.Consents;
        const id = yield* newParty("Acme");
        yield* consents.grant(id, inferred);
        yield* consents.grant(id, express);
        yield* consents.grant(id, express);
        const same = yield* consents.grant(id, inferred);
        expect(Option.getOrNull(same.basis)).toBe("express");
        expect(same.changes).toHaveLength(2);
        const reworded = yield* consents.grant(id, { ...express, wordingVersion: "2026-02" });
        expect(reworded.changes).toHaveLength(3);
      }).pipe(as("ana")));

    test("brings merged parties' consents together, a withdrawal by either standing", () =>
      Effect.gen(function* () {
        const consents = yield* Consents.Consents;
        const parties = yield* Parties.Parties;
        const survivor = yield* newParty("Acme");
        const merged = yield* newParty("Acme again");
        yield* consents.unsubscribe(merged, { source: "phone-call", channels: ["email"] });
        yield* consents.grant(merged, { ...inferred, channel: "sms" });
        yield* consents.grant(merged, { ...inferred, channel: "post" });
        yield* TestClock.adjust("1 day");
        yield* consents.grant(survivor, express);
        yield* consents.grant(survivor, { ...express, channel: "post" });
        yield* events;

        yield* parties.merge(survivor, [merged]);
        yield* handleAll(yield* ConsentSubscriber.absorbMerged);

        expect(yield* statusOf(survivor)).toEqual([
          ["email", "withdrawn", null],
          ["sms", "granted", "inferred"],
          ["post", "granted", "express"],
        ]);
        const [email] = yield* consents.forParty(merged);
        expect(email?.partyId).toBe(survivor);
        expect(Array.map(email?.changes ?? [], ({ source }) => source)).toEqual([
          "phone-call",
          "checkout",
          "party-merge",
        ]);
        // Post stays as it was, so it says nothing.
        expect(yield* events).toMatchObject([
          { channel: "email", status: "withdrawn", source: "party-merge" },
          { channel: "sms", status: "granted", source: "party-merge" },
        ]);
      }).pipe(as("ana")));

    test("imports past changes in the order they were made, whatever order they come in", () =>
      Effect.gen(function* () {
        yield* TestClock.adjust("100 days");
        const consents = yield* Consents.Consents;
        const id = yield* newParty("Acme");
        const granted = { ...agreed, at: day(10) };
        const withdrew = { status: "withdrawn", source: "old-system", at: day(20) } as const;
        const imported = yield* consents.importChanges(id, {
          channel: "email",
          changes: [withdrew, granted],
        });
        expect(imported.status).toBe("withdrawn");
        expect(Array.map(imported.changes, ({ at, status }) => [at, status])).toEqual([
          [day(10), "granted"],
          [day(20), "withdrawn"],
        ]);
        expect(yield* consents.granted([id], "email")).toEqual([]);

        // The same import again changes nothing, whoever runs it.
        const again = yield* consents.importChanges(id, { channel: "email", changes: [granted] });
        expect(again.audit.version).toBe(1);
        // Inferred consent is kept as evidence, and ends no withdrawal.
        const membership = {
          status: "granted",
          basis: "inferred",
          source: "membership",
          at: day(30),
        } as const;
        const kept = yield* consents.importChanges(id, {
          channel: "email",
          changes: [membership],
        });
        expect([kept.status, kept.changes.length]).toEqual(["withdrawn", 3]);
        // They said yes again before the import: that does.
        const renewed = yield* consents.importChanges(id, {
          channel: "email",
          changes: [{ ...agreed, at: day(40) }],
        });
        expect([renewed.status, Option.getOrNull(renewed.basis)]).toEqual(["granted", "express"]);
        expect(yield* events).toMatchObject([{ status: "withdrawn" }, { status: "granted" }]);
      }).pipe(as("ana")));

    test("leaves a withdrawal standing when an older grant is imported, a merge's too", () =>
      Effect.gen(function* () {
        yield* TestClock.adjust("100 days");
        const consents = yield* Consents.Consents;
        const parties = yield* Parties.Parties;
        const id = yield* newParty("Acme");
        const merged = yield* newParty("Acme again");
        const changes: Consent.ImportInput["changes"] = [{ ...agreed, at: day(50) }];
        yield* consents.unsubscribe(id, { source: "phone-call", channels: ["sms"] });
        const sms = yield* consents.importChanges(id, { channel: "sms", changes });
        expect([sms.status, sms.changes.length]).toEqual(["withdrawn", 2]);

        yield* consents.importChanges(id, { channel: "email", changes });
        yield* consents.importChanges(merged, {
          channel: "email",
          changes: [{ status: "withdrawn", source: "old-system", at: day(5) }],
        });
        yield* parties.merge(id, [merged]);
        yield* handleAll(yield* ConsentSubscriber.absorbMerged);
        const email = yield* consents.importChanges(id, {
          channel: "email",
          changes: [{ ...agreed, at: day(60) }],
        });
        expect(email.status).toBe("withdrawn");
      }).pipe(as("ana")));

    test("records against the party that replaced the one named", () =>
      Effect.gen(function* () {
        const consents = yield* Consents.Consents;
        const parties = yield* Parties.Parties;
        const survivor = yield* newParty("Acme");
        const merged = yield* newParty("Acme again");
        yield* parties.merge(survivor, [merged]);
        expect((yield* consents.grant(merged, express)).partyId).toBe(survivor);
      }).pipe(as("ana")));

    test("refuses who may not, a party of another tenant, and a malformed source", () =>
      Effect.gen(function* () {
        const consents = yield* Consents.Consents;
        const id = yield* newParty("Acme").pipe(as("ana"));
        const refusals = yield* refusalsOf([
          consents.grant(id, express).pipe(as("lee")),
          consents.unsubscribe(id, { source: "phone-call" }).pipe(as("lee")),
          consents.forParty(id).pipe(as("lee")),
          consents.granted([id], "email").pipe(as("lee")),
          consents
            .importChanges(id, { channel: "email", changes: [{ ...agreed, at: day(0) }] })
            .pipe(as("lee")),
          consents.grant(id, express).pipe(as("ana", otherTenant)),
          consents.grant(id, { ...express, source: "The Checkout" }).pipe(as("ana")),
          consents
            .importChanges(id, { channel: "email", changes: [{ ...agreed, at: day(1) }] })
            .pipe(as("ana")),
        ]);
        expect(refusals).toEqual([
          "Forbidden",
          "Forbidden",
          "Forbidden",
          "Forbidden",
          "Forbidden",
          "NotFound",
          "ValidationError",
          "ValidationError",
        ]);
      }));
  });
