import { layer } from "@effect/vitest";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Testing from "@thomasfosterau/effect-biz/Testing";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Struct from "effect/Struct";
import * as Ticket from "../src/Ticket.ts";
import * as TicketRepository from "../src/TicketRepository.ts";
import { makeTicket } from "./fixtures.ts";

const cases = Testing.repositoryContract({
  repository: Effect.service(TicketRepository.TicketRepository),
  make: makeTicket(),
  change: (ticket) =>
    new Ticket.Ticket({ ...Struct.omit(ticket, ["subject"]), subject: "Renamed" }),
});

layer(Layer.merge(TicketRepository.layerMemory, Id.layerSequential), { buildPerTest: true })(
  "the repository contract over TicketRepository.layerMemory",
  (it) => {
    Arr.forEach(cases, (contractCase) => it.effect(contractCase.name, () => contractCase.run));
  },
);
