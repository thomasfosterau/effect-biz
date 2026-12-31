import { expect } from "vite-plus/test";
import { it, layer } from "@effect/vitest";
import * as Attachments from "@thomasfosterau/effect-biz/Attachments";
import * as AuditTrail from "@thomasfosterau/effect-biz/AuditTrail";
import * as Dispatcher from "@thomasfosterau/effect-biz/Dispatcher";
import * as PersonalData from "@thomasfosterau/effect-biz/PersonalData";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Record from "effect/Record";
import * as Parties from "../../src/party/Parties.ts";
import * as PartyEvent from "../../src/party/PartyEvent.ts";
import * as Ticket from "../../src/service/Ticket.ts";
import * as TicketEvent from "../../src/service/TicketEvent.ts";
import * as Tickets from "../../src/service/Tickets.ts";
import * as TicketSubscriber from "../../src/service/TicketSubscriber.ts";
import { as, newPerson, request, servicesOver, storesMemory, withCompany } from "./fixtures.ts";
import { ticketsSuite } from "./ticketsSuite.ts";

ticketsSuite({ name: "in memory", stores: storesMemory });

it("marks what a customer wrote, and how to reach a guest, as personal data", () => {
  const personal = Record.filter(
    {
      subject: Ticket.Ticket.fields.subject,
      requester: Ticket.Ticket.fields.requester,
      body: Ticket.TicketMessage.fields.body,
      email: Ticket.GuestContact.fields.email,
      name: Ticket.GuestContact.fields.name,
    },
    (schema) => !PersonalData.isPersonal(schema),
  );
  expect(Record.keys(personal)).toEqual([]);
});

/** The types of the events in a record's trail. */
const trailOf = Effect.fnUntraced(function* (entityKind: string, entityId: string) {
  const trail = yield* AuditTrail.AuditTrail;
  const { items } = yield* trail.of({ entityKind, entityId });

  return items.map(({ type }) => type);
});

layer(Layer.merge(servicesOver(storesMemory), AuditTrail.layerMemory), { buildPerTest: true })(
  "the audit trail of a ticket",
  (it) => {
    it.effect("has its messages, and a merge is in the trail of both parties", () =>
      Effect.gen(function* () {
        const tickets = yield* Tickets.Tickets;
        const parties = yield* Parties.Parties;
        const requesterId = yield* newPerson("Sam");
        const twinId = yield* newPerson("Samuel");
        const { id } = yield* tickets.open({ ...request, requesterId, channel: "web" });
        const note = yield* tickets.addInternalNote(id, { body: "See this." });
        yield* parties.merge(requesterId, [twinId]);

        const subscriber = yield* AuditTrail.subscriber([
          ...PartyEvent.auditTrail,
          ...TicketEvent.auditTrail,
        ]);
        yield* (yield* Dispatcher.make([subscriber])).drain;
        const opened = TicketEvent.Opened.type;
        const noted = TicketEvent.NoteAdded.type;
        const merged = PartyEvent.Merged.type;
        const created = PartyEvent.Created.type;
        expect(yield* trailOf("Ticket", id)).toEqual([opened, noted]);
        expect(yield* trailOf("TicketMessage", note.id)).toEqual([noted]);
        expect(yield* trailOf("Party", requesterId)).toEqual([created, merged]);
        expect(yield* trailOf("Party", twinId)).toEqual([created, merged]);
      }).pipe(withCompany, as("ana")),
    );

    it.effect("is the ticket's as well as the message's, from sending a file to erasing it", () =>
      Effect.gen(function* () {
        const tickets = yield* Tickets.Tickets;
        const attachments = yield* Attachments.Attachments;
        const requesterId = yield* newPerson("Sam");
        const { id } = yield* tickets.open({ ...request, requesterId, channel: "web" });
        const file = { name: "a.txt", contentType: "text/plain", content: Uint8Array.of(1) };
        const note = yield* tickets.addInternalNote(id, { body: "See this.", attachments: [file] });
        yield* attachments.add({ entity: { entityKind: "Party", entityId: requesterId }, ...file });
        yield* Effect.forEach(note.attachments, (each) => attachments.erase(each.id), {
          concurrency: 1,
        });

        const subscriber = yield* AuditTrail.subscriber([
          ...Attachments.auditTrail,
          ...(yield* TicketSubscriber.attachmentTrail),
        ]);
        yield* (yield* Dispatcher.make([subscriber])).drain;
        const both = [Attachments.Added.type, Attachments.Erased.type];
        expect(yield* trailOf("Ticket", id)).toEqual(both);
        expect(yield* trailOf("TicketMessage", note.id)).toEqual(both);
        expect(yield* trailOf("Party", requesterId)).toEqual([Attachments.Added.type]);
      }).pipe(withCompany, as("ana")),
    );
  },
);
