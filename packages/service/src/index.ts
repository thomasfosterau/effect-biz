/**
 * Customer service: support tickets, their conversations, and what a customer
 * may see of them. See {@link name} for an example.
 *
 * @module
 */

/**
 * The published name of this package, for diagnostics and logging.
 *
 * @example
 * ```ts
 * import { name } from "@thomasfosterau/effect-biz-service";
 *
 * console.log(name); // "@thomasfosterau/effect-biz-service"
 * ```
 */
export const name = "@thomasfosterau/effect-biz-service";

export * as CustomerTickets from "./CustomerTickets.js";
export * as Sql from "./Sql.js";
export * as Ticket from "./Ticket.js";
export * as TicketAccess from "./TicketAccess.js";
export * as TicketEvent from "./TicketEvent.js";
export * as TicketRepository from "./TicketRepository.js";
export * as TicketSubscriber from "./TicketSubscriber.js";
export * as Tickets from "./Tickets.js";
