import { layer } from "@effect/vitest";
import * as BlobStore from "@thomasfosterau/effect-biz/BlobStore";
import { locale } from "../../../core/tests/party/fixtures.ts";
import * as Importer from "@thomasfosterau/effect-biz/imports/Importer";
import type * as ImportJob from "@thomasfosterau/effect-biz/imports/ImportJob";
import * as ImportJobs from "@thomasfosterau/effect-biz/imports/ImportJobs";
import * as Localisation from "@thomasfosterau/effect-biz/Localisation";
import type * as Money from "@thomasfosterau/effect-biz/Money";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as ContactImporter from "@thomasfosterau/effect-biz/party/ContactImporter";
import * as PartyAddressImporter from "@thomasfosterau/effect-biz/party/PartyAddressImporter";
import * as ProfileImporter from "@thomasfosterau/effect-biz/party/ProfileImporter";
import * as Profiles from "@thomasfosterau/effect-biz/party/Profiles";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as PartyImporter from "@thomasfosterau/effect-biz/party/PartyImporter";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import { expect } from "vite-plus/test";
import * as Hr from "../../src/hr/Hr.ts";
import * as Imports from "../../src/imports/Imports.ts";
import * as PartyDirectory from "../../src/party/PartyDirectory.ts";
import * as Foundation from "../../src/sql/Foundation.ts";
import * as Migrator from "../../src/sql/Migrator.ts";
import type { Database, On } from "../databases.ts";
import * as HrFixtures from "../hr/fixtures.ts";
import { checked, imported, problemsOf } from "./fixtures.ts";

const servicesOn = <E>(database: Layer.Layer<Database, E>) =>
  Imports.layer.pipe(
    Layer.provideMerge(
      Importer.layer(
        Effect.all(
          [
            PartyImporter.parties,
            PartyAddressImporter.addresses,
            ContactImporter.contacts,
            ProfileImporter.customerProfiles,
            ProfileImporter.supplierProfiles,
            ProfileImporter.creditHolds,
          ],
          { concurrency: 1 },
        ),
      ),
    ),
    Layer.provideMerge(BlobStore.layerMemory),
    Layer.provideMerge(
      Layer.effectDiscard(
        Effect.orDie(
          Migrator.run([Foundation.module, PartyDirectory.module, Hr.module, Imports.module]),
        ),
      ).pipe(Layer.provideMerge(HrFixtures.servicesOn(database, Localisation.layer([locale])))),
    ),
  );

const { inCompany } = HrFixtures;

const importer = { importer: PartyImporter.NAME };

const fileOf = (...lines: ReadonlyArray<string>) => ["id,legalName,email", ...lines].join("\n");

/** Somebody who is here already, entered by hand. */
const entered = (legalName: string) =>
  Parties.Parties.use((service) =>
    service.create({ details: new Party.Organisation({ legalName, tradingNames: [] }) }),
  ).pipe(Effect.map(({ id }) => id));

/** The names of every party there is, in order. */
const names = Parties.Parties.use((service) => service.find({})).pipe(
  Effect.map(({ items }) =>
    Array.sort(
      Array.map(items, ({ displayName }) => displayName),
      Order.String,
    ),
  ),
);

/** What each row was found to be like, by its line. */
const matchesOf = (id: ImportJob.ImportJobId) =>
  ImportJobs.ImportJobs.use((jobs) => jobs.problems(id)).pipe(
    Effect.map(({ items }) =>
      Array.map(items, ({ line, matches }) => [line, Option.getOrElse(matches, () => [])]),
    ),
  );

const counted = (counts: Partial<ImportJob.Counts>) => ({
  created: 0,
  updated: 0,
  skipped: 0,
  failed: 0,
  ...counts,
});

const choose = (id: ImportJob.ImportJobId, ...choices: ImportJob.ChooseInput["choices"]) =>
  ImportJobs.ImportJobs.use((jobs) => Effect.andThen(jobs.choose(id, { choices }), jobs.check(id)));

const lines = (...given: ReadonlyArray<string>) => given.join("\n");

const run = (name: string, content: string) =>
  Effect.map(imported(content, { importer: name }), ({ counts }) => counts);

/** The party of this name. */
const named = Effect.fnUntraced(function* (name: string) {
  const { items } = yield* Parties.Parties.use((service) => service.find({}));
  const found = Array.findFirst(items, ({ displayName }) => displayName === name);
  return yield* Effect.orDie(Effect.fromOption(found));
});

/** What a party has, without the ids in it. */
const holdingsOf = (party: Party.Party) => ({
  roles: party.roles,
  tags: party.tags,
  identifiers: Array.map(party.identifiers, ({ scheme, value }) => `${scheme} ${value}`),
  reaches: Array.map(party.contactMechanisms, ({ value, isPreferred }) => [value, isPreferred]),
  addresses: Array.map(party.addresses, ({ type, address, isDefault }) => [
    type,
    address.lines.join(", "),
    isDefault,
  ]),
});

const shown = ({ amount, currency }: Money.Money) => `${currency} ${BigDecimal.format(amount)}`;

/** The terms that the current company has with a party, as a customer and as a supplier. */
const termsWith = Effect.fnUntraced(function* (partyId: Party.PartyId) {
  const profiles = yield* Profiles.Profiles;
  const companyId = yield* Tenancy.currentCompany;
  const buys = yield* profiles.getCustomerProfile(companyId, partyId);
  const sells = yield* profiles.getSupplierProfile(companyId, partyId);

  return {
    limit: Option.map(buys.creditLimit, shown),
    terms: buys.paymentTerms,
    group: buys.group,
    salesRepId: buys.salesRepId,
    onCreditHold: buys.onCreditHold,
    minimum: Option.map(sells.minimumOrder, shown),
    leadTimeDays: sells.leadTimeDays,
  };
});

/** Bringing in parties that may be here already, on one database. */
export const partiesSuite = <E>({ name, database, guard }: On<E>): void =>
  layer(servicesOn(database), { buildPerTest: true })(`imports of parties, ${name}`, (it) => {
    it.effect("joins a likely duplicate to nobody until it is told to", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const acme = yield* entered("Acme Pty Ltd");
        const beta = yield* entered("Beta Brewing");
        const cora = yield* entered("Cora Foods");
        const file = fileOf(
          "1,Acme Limited,hello@acme.example",
          "2,Beta Brewing Ltd,",
          "3,Cora Foods Inc,",
          "4,Delta Dental,",
        );
        const { id, counts } = yield* checked(file, importer);
        expect(counts).toEqual(counted({ created: 1, failed: 3 }));
        expect(yield* problemsOf(id)).toEqual([
          [2, "", "imports.likely-match"],
          [3, "", "imports.likely-match"],
          [4, "", "imports.likely-match"],
        ]);
        expect(yield* matchesOf(id)).toEqual([
          [2, [acme]],
          [3, [beta]],
          [4, [cora]],
        ]);

        const told = yield* choose(
          id,
          { line: 2, choice: { _tag: "Join", entityId: acme } },
          { line: 3, choice: { _tag: "Add" } },
          { line: 4, choice: { _tag: "Skip" } },
        );
        expect(told.counts).toEqual(counted({ created: 2, updated: 1, skipped: 1 }));
        const done = yield* ImportJobs.ImportJobs.use((jobs) => jobs.commit(id));
        expect([done.status, done.counts]).toEqual(["completed", told.counts]);
        const after = ["Acme Limited", "Beta Brewing", "Beta Brewing Ltd", "Cora Foods"];
        expect(yield* names).toEqual([...after, "Delta Dental"]);
        const joined = yield* Parties.Parties.use((service) => service.get(acme));
        expect(Array.map(joined.contactMechanisms, ({ value }) => value)).toEqual([
          "hello@acme.example",
        ]);

        // The next file knows who was joined, and asks again of whoever was left out.
        const again = yield* checked(file, importer);
        expect(again.counts).toEqual(counted({ skipped: 3, failed: 1 }));
      }).pipe(inCompany),
    );

    it.effect("leaves a likely duplicate out when the others are saved without an answer", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        yield* entered("Acme Pty Ltd");
        const jobs = yield* ImportJobs.ImportJobs;
        const { id } = yield* checked(fileOf("1,Acme Limited,", "2,Delta Dental,"), importer);
        // Somebody enters it after the dry run.
        yield* entered("Delta Dental");
        const { counts } = yield* jobs.commit(id, { skipFailed: true });
        expect(counts).toEqual(counted({ failed: 2 }));
        expect(yield* names).toEqual(["Acme Pty Ltd", "Delta Dental"]);
      }).pipe(inCompany),
    );

    it.effect("keeps a joined party as it is when changes are to be skipped", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const acme = yield* entered("Acme Pty Ltd");
        const jobs = yield* ImportJobs.ImportJobs;
        const given = { ...importer, onChange: "skip" } as const;
        const { id } = yield* checked(fileOf("1,Acme Limited,"), given);
        yield* choose(id, { line: 2, choice: { _tag: "Join", entityId: acme } });
        expect((yield* jobs.commit(id)).counts).toEqual(counted({ skipped: 1 }));
        expect(yield* names).toEqual(["Acme Pty Ltd"]);

        // It was joined all the same.
        yield* imported(fileOf("1,Acme Holdings,"), importer);
        expect(yield* names).toEqual(["Acme Holdings"]);
      }).pipe(inCompany),
    );

    it.effect("asks nothing of two that one source tells apart", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const file = fileOf("1,Acme Pty Ltd,", "2,Acme Limited,");
        expect((yield* imported(file, importer)).counts).toEqual(counted({ created: 2 }));
        const more = yield* imported(fileOf("3,Acme,"), importer);
        expect(more.counts).toEqual(counted({ created: 1 }));
        const other = yield* checked(fileOf("1,Acme,"), { ...importer, source: "new" });
        expect(other.counts).toEqual(counted({ failed: 1 }));
      }).pipe(inCompany),
    );

    it.effect("joins a row only to what it looks like, and goes by the last choice", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const acme = yield* entered("Acme Pty Ltd");
        const zest = yield* entered("Zest Juices");
        const jobs = yield* ImportJobs.ImportJobs;
        const { id } = yield* checked(fileOf("1,Acme Limited,"), importer);
        const to = (entityId: string) => ({ line: 2, choice: { _tag: "Join", entityId } }) as const;
        expect((yield* choose(id, to(zest))).counts.failed).toBe(1);
        expect(yield* problemsOf(id)).toEqual([[2, "", "imports.not-a-match"]]);
        const twice = yield* Effect.flip(jobs.choose(id, { choices: [to(zest), to(acme)] }));
        expect(twice).toMatchObject({ issues: [{ path: ["choices"] }] });

        expect((yield* choose(id, to(acme))).counts.updated).toBe(1);
        yield* jobs.choose(id, { choices: [to(acme)] });
        const unchecked = yield* Effect.flip(jobs.commit(id));
        expect(unchecked._tag).toBe("InvalidTransition");
        yield* jobs.check(id);
        yield* jobs.commit(id);
        const late = yield* Effect.flip(jobs.choose(id, { choices: [to(acme)] }));
        expect(late._tag).toBe("InvalidTransition");
      }).pipe(inCompany),
    );

    it.effect("brings in all that a row says of a party, and takes nothing away after", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const header =
          "id,legalName,tradingName,roles,tags,identifierScheme,identifier,email,website,address1,address2,locality,postcode,country";
        yield* run(
          "party.parties",
          lines(
            header,
            "1,Acme Pty Ltd,Acme,customer; supplier,vip,AU.TEST,123 456,a@acme.example,https://acme.example,1 High St,Level 2,Sydney,2000,AU",
          ),
        );
        expect(holdingsOf(yield* named("Acme"))).toEqual({
          roles: ["customer", "supplier"],
          tags: ["vip"],
          identifiers: ["AU.TEST 123456"],
          reaches: [
            ["a@acme.example", true],
            ["https://acme.example", true],
          ],
          addresses: [["billing", "1 High St, Level 2", true]],
        });

        yield* run(
          "party.parties",
          lines(
            header,
            "1,Acme Pty Ltd,Acme,partner,,AU.TEST,654321,b@acme.example,,9 Low Rd,,Sydney,2000,AU",
          ),
        );
        expect(holdingsOf(yield* named("Acme"))).toEqual({
          roles: ["customer", "supplier", "partner"],
          tags: ["vip"],
          identifiers: ["AU.TEST 654321"],
          reaches: [
            ["a@acme.example", false],
            ["https://acme.example", true],
            ["b@acme.example", true],
          ],
          addresses: [
            ["billing", "1 High St, Level 2", false],
            ["billing", "9 Low Rd", true],
          ],
        });
      }).pipe(inCompany),
    );

    it.effect("says which column the host's rules refuse", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const { id } = yield* checked(
          lines(
            "id,legalName,identifierScheme,identifier,address1,postcode,country",
            "1,Acme,AU.TEST,12,,,",
            "2,Beta,,,1 High St,20,AU",
            "3,Cora,,123456,1 High St,,",
          ),
          importer,
        );
        expect(yield* problemsOf(id)).toEqual([
          [2, "identifier", "imports.invalid-value"],
          [3, "postcode", "imports.invalid-value"],
          [4, "identifierScheme", "imports.invalid-value"],
          [4, "country", "imports.invalid-value"],
        ]);
      }).pipe(inCompany),
    );

    it.effect("brings in more addresses and contacts, and changes them in place", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        yield* run("party.parties", fileOf("1,Acme,", "2,Beta,"));
        const places = "id,party,label,address1,country";
        yield* run(
          "party.addresses",
          lines(places, "a,1,Depot,1 Dock Rd,AU", "b,1,Shop,2 Shop St,AU"),
        );
        yield* run("party.addresses", lines("id,party,address1,country", "a,1,3 Dock Rd,AU"));
        const acme = yield* named("Acme");
        expect(
          Array.map(acme.addresses, ({ label, type, address, isDefault }) => [
            Option.getOrElse(label, () => ""),
            type,
            address.lines[0],
            isDefault,
          ]),
        ).toEqual([
          ["Depot", "shipping", "3 Dock Rd", true],
          ["Shop", "shipping", "2 Shop St", false],
        ]);

        const people = "id,organisation,givenName,familyName,email,role,title";
        yield* run(
          "party.contacts",
          lines(people, "1,1,Ana,Lim,ana@acme.example,accounts,Head of Accounts", "2,2,Ben,Ray,,,"),
        );
        const contact = Effect.map(named("Ana Lim"), ({ relationships }) =>
          Array.map(relationships, ({ kind, partyId, role, title }) => ({
            kind,
            partyId,
            role: Option.getOrElse(role, () => ""),
            title: Option.getOrElse(title, () => ""),
          })),
        );
        const before = {
          kind: "contact-of",
          partyId: acme.id,
          role: "accounts",
          title: "Head of Accounts",
        };
        expect(yield* contact).toEqual([before]);
        yield* run(
          "party.contacts",
          lines("id,organisation,givenName,familyName,title", "1,1,Ana,Lim,Director"),
        );
        expect(yield* contact).toEqual([{ ...before, title: "Director" }]);

        // Somebody who was entered by hand is asked about, as an organisation is.
        const cy = yield* Parties.Parties.use((service) =>
          service.create({
            details: new Party.Person({
              givenName: "Cy",
              familyName: Option.none(),
              preferredName: Option.none(),
            }),
            contactMechanisms: [{ kind: "email", value: "cy@acme.example" }],
          }),
        );
        const { id } = yield* checked(lines(people, "3,1,Cyrus,,cy@acme.example,,Driver"), {
          importer: "party.contacts",
        });
        expect(yield* matchesOf(id)).toEqual([[2, [cy.id]]]);
        yield* choose(id, { line: 2, choice: { _tag: "Join", entityId: cy.id } });
        yield* ImportJobs.ImportJobs.use((jobs) => jobs.commit(id));
        expect((yield* named("Cyrus")).relationships).toMatchObject([{ partyId: acme.id }]);
      }).pipe(inCompany),
    );

    it.effect(
      "brings in terms over those set by hand, and keeps what it has no column for",
      (ctx) =>
        Effect.gen(function* () {
          yield* guard(ctx);
          yield* run(
            "party.parties",
            lines("id,legalName,givenName,roles", "1,Acme,,", "rep,,Ana,employee"),
          );
          const { id } = yield* named("Acme");
          const rep = yield* named("Ana");
          const companyId = yield* Tenancy.currentCompany;
          yield* Profiles.Profiles.use((service) =>
            service.setCustomerProfile(companyId, id, { group: "wholesale", paymentTerms: "NET7" }),
          );
          yield* run(
            "party.customer-profiles",
            lines(
              "party,currency,creditLimit,salesRep,paymentTerms,group",
              "1,AUD,5000.50,rep,NET30,",
            ),
          );
          yield* run(
            "party.supplier-profiles",
            lines("party,currency,minimumOrder,leadTimeDays", "1,AUD,100,14"),
          );
          yield* run("party.credit-holds", lines("party,onCreditHold", "1,Yes"));
          const first = {
            limit: Option.some("AUD 5000.5"),
            terms: Option.some("NET30"),
            group: Option.some("wholesale"),
            salesRepId: Option.some(rep.id),
            onCreditHold: true,
            minimum: Option.some("AUD 100"),
            leadTimeDays: Option.some(14),
          };
          expect(yield* termsWith(id)).toEqual(first);

          yield* run("party.customer-profiles", lines("party,paymentTerms,group", "1,NET60,"));
          yield* run("party.credit-holds", lines("party,onCreditHold", "1,no"));
          expect(yield* termsWith(id)).toEqual({
            ...first,
            terms: Option.some("NET60"),
            group: Option.none(),
            onCreditHold: false,
          });

          const { id: wrong } = yield* checked(lines("party,creditLimit", "1,10", "7,", "1x,"), {
            importer: "party.customer-profiles",
          });
          expect(yield* problemsOf(wrong)).toEqual([
            [2, "currency", "imports.invalid-value"],
            [3, "party", "imports.unknown-reference"],
            [4, "party", "imports.unknown-reference"],
          ]);
        }).pipe(inCompany),
    );
  });
