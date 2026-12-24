import { expect } from "vite-plus/test";
import { it, layer } from "@effect/vitest";
import * as Attachments from "@thomasfosterau/effect-biz/Attachments";
import * as AuditTrail from "@thomasfosterau/effect-biz/AuditTrail";
import * as Dispatcher from "@thomasfosterau/effect-biz/Dispatcher";
import * as PersonalData from "@thomasfosterau/effect-biz/PersonalData";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as R from "effect/Record";
import * as Ticket from "../../src/service/Ticket.ts";
import * as Tickets from "../../src/service/Tickets.ts";
import * as TicketSubscriber from "../../src/service/TicketSubscriber.ts";
import { as, newPerson, request, servicesOver, storesMemory, withCompany } from "./fixtures.ts";
import { ticketsSuite } from "./ticketsSuite.ts";

ticketsSuite({ name: "in memory", stores: storesMemory });

it("marks what a customer wrote, and how to reach a guest, as personal data", () => {
  const personal = R.filter(
    {
      subject: Ticket.Ticket.fields.subject,
      requester: Ticket.Ticket.fields.requester,
      body: Ticket.TicketMessage.fields.body,
      email: Ticket.GuestContact.fields.email,
      name: Ticket.GuestContact.fields.name,
    },
    (schema) => !PersonalData.isPersonal(schema),
  );
  expect(R.keys(personal)).toEqual([]);
});

layer(Layer.merge(servicesOver(storesMemory), AuditTrail.layerMemory), { buildPerTest: true })(
  "the audit trail of a message's files",
  (it) => {
    it.effect("is the ticket's as well as the message's, from sending a file to erasing it", () =>
      Effect.gen(function* () {
        const tickets = yield* Tickets.Tickets;
        const attachments = yield* Attachments.Attachments;
        const trail = yield* AuditTrail.AuditTrail;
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
        const typesOf = (entityKind: string, entityId: string) =>
          Effect.map(trail.of({ entityKind, entityId }), ({ items }) =>
            items.map(({ type }) => type),
          );
        const both = [Attachments.Added.type, Attachments.Erased.type];
        expect(yield* typesOf("Ticket", id)).toEqual(both);
        expect(yield* typesOf("TicketMessage", note.id)).toEqual(both);
        expect(yield* typesOf("Party", requesterId)).toEqual([Attachments.Added.type]);
      }).pipe(withCompany, as("ana")),
    );
  },
);
