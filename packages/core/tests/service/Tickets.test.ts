import { expect } from "vite-plus/test";
import { it } from "@effect/vitest";
import * as PersonalData from "@thomasfosterau/effect-biz/PersonalData";
import * as R from "effect/Record";
import * as Ticket from "../../src/service/Ticket.ts";
import { storesMemory } from "./fixtures.ts";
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
