import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { UserError } from "./errors.js";

const clean = (value) => String(value ?? "").trim();

/** ticket-0001, closed-0001 — one naming scheme for open and closed tickets. */
export function ticketChannelName(number, prefix = "ticket") {
  return `${prefix}-${String(number).padStart(4, "0")}`;
}

/**
 * Tickets: where the panel lives, which role answers, and one record per
 * channel opened. Kept in its own file so restarts don't lose open tickets.
 */
export function createTicketStore({ file = null, guildId = null } = {}) {
  let guilds = {};

  if (file && existsSync(file)) {
    try {
      const parsed = JSON.parse(readFileSync(file, "utf8"));
      guilds = parsed && typeof parsed.guilds === "object" && parsed.guilds ? parsed.guilds : {};
      for (const guild of Object.values(guilds)) {
        guild.tickets ??= {};
        const counter = Math.trunc(Number(guild.counter ?? 0));
        guild.counter = Number.isFinite(counter) && counter > 0 ? counter : 0;
      }
    } catch (error) {
      console.warn(`Could not read ${file}, starting with no tickets: ${error.message}`);
    }
  }

  function save() {
    if (!file) return;
    try {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, `${JSON.stringify({ guilds }, null, 2)}\n`);
    } catch (error) {
      console.error(`Could not save tickets to ${file}: ${error.message}`);
    }
  }

  function bucket(gid = guildId) {
    if (!gid) throw new UserError("A server is required for tickets.");
    const guild = (guilds[gid] ??= {});
    guild.tickets ??= {};
    return guild;
  }

  function settingsOf(gid) {
    const guild = bucket(gid);
    return {
      channelId: guild.channelId ?? null,
      staffRoleId: guild.staffRoleId ?? null,
      counter: guild.counter ?? 0,
    };
  }

  return {
    settings(gid = guildId) {
      return settingsOf(gid);
    },

    /** Where the panel goes and who answers. */
    configure({ guildId: gid = guildId, channelId, staffRoleId = null } = {}) {
      if (!channelId) throw new UserError("Pick the channel the ticket panel goes in.");

      const guild = bucket(gid);
      guild.channelId = clean(channelId);
      guild.staffRoleId = staffRoleId ? clean(staffRoleId) : null;
      save();
      return settingsOf(gid);
    },

    /** Ticket numbers only ever go up, so a closed ticket's name is never reused. */
    nextNumber(gid = guildId) {
      const guild = bucket(gid);
      const counter = Math.trunc(Number(guild.counter ?? 0));
      guild.counter = (Number.isFinite(counter) && counter > 0 ? counter : 0) + 1;
      save();
      return guild.counter;
    },

    /** The member's open ticket, or null when they don't have one. */
    forUser(gid = guildId, userId) {
      const needle = clean(userId);
      if (!needle) return null;
      return (
        Object.values(bucket(gid).tickets).find(
          (ticket) => ticket.userId === needle && ticket.status === "open",
        ) ?? null
      );
    },

    get(gid = guildId, channelId) {
      return bucket(gid).tickets[clean(channelId)] ?? null;
    },

    open({ guildId: gid = guildId, channelId, userId, number, openedBy = null } = {}) {
      const guild = bucket(gid);
      const id = clean(channelId);
      const member = clean(userId);
      if (!id || !member || !number) {
        throw new UserError("A ticket needs a channel, a member and a number.");
      }

      const now = new Date().toISOString();
      const ticket = {
        channelId: id,
        userId: member,
        number: Math.trunc(Number(number)),
        status: "open",
        openedAt: now,
        openedBy: openedBy ? clean(openedBy) : member,
        closedAt: null,
        closedBy: null,
      };
      guild.tickets[id] = ticket;
      save();
      return ticket;
    },

    close({ guildId: gid = guildId, channelId, closedBy = null, now = new Date() } = {}) {
      const guild = bucket(gid);
      const id = clean(channelId);
      const existing = guild.tickets[id];
      if (!existing) throw new UserError("This channel isn't a ticket.");
      if (existing.status !== "open") throw new UserError("This ticket is already closed.");

      const ticket = {
        ...existing,
        status: "closed",
        closedAt: new Date(now).toISOString(),
        closedBy: closedBy ? clean(closedBy) : null,
      };
      guild.tickets[id] = ticket;
      save();
      return ticket;
    },

    count(gid = guildId) {
      return Object.values(bucket(gid).tickets).length;
    },
  };
}
