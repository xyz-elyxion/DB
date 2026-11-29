import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createTicketStore, ticketChannelName } from "../src/lib/tickets.js";

test("ticket channels are numbered and zero-padded", () => {
  assert.equal(ticketChannelName(1), "ticket-0001");
  assert.equal(ticketChannelName(42), "ticket-0042");
  assert.equal(ticketChannelName(7, "closed"), "closed-0007");
});

test("tickets need a setup before members can open one", () => {
  const tickets = createTicketStore({ guildId: "g1" });
  assert.deepEqual(tickets.settings("g1"), {
    channelId: null,
    staffRoleId: null,
    counter: 0,
  });
  assert.equal(tickets.forUser("g1", "u1"), null);
});

test("setup, numbers and open/closed tickets survive a restart", () => {
  const folder = mkdtempSync(join(tmpdir(), "tickets-"));
  const file = join(folder, "tickets.json");

  try {
    const tickets = createTicketStore({ file, guildId: "g1" });
    tickets.configure({ guildId: "g1", channelId: "panel", staffRoleId: "staff" });

    const first = tickets.nextNumber("g1");
    tickets.open({ guildId: "g1", channelId: "channel-1", userId: "u1", number: first });
    const second = tickets.nextNumber("g1");
    tickets.open({ guildId: "g1", channelId: "channel-2", userId: "u2", number: second });

    assert.equal(tickets.forUser("g1", "u1").channelId, "channel-1");
    tickets.close({ guildId: "g1", channelId: "channel-1", closedBy: "mod" });

    const again = createTicketStore({ file, guildId: "g1" });
    assert.deepEqual(again.settings("g1"), {
      channelId: "panel",
      staffRoleId: "staff",
      counter: 2,
    });
    assert.equal(again.get("g1", "channel-1").status, "closed");
    assert.equal(again.get("g1", "channel-1").closedBy, "mod");
    assert.equal(again.forUser("g1", "u1"), null, "a closed ticket isn't their open one");
    assert.equal(again.forUser("g1", "u2").channelId, "channel-2");
    assert.equal(again.count("g1"), 2);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test("closing twice, or closing a channel that isn't a ticket, is refused", () => {
  const tickets = createTicketStore({ guildId: "g1" });
  const number = tickets.nextNumber("g1");
  tickets.open({ guildId: "g1", channelId: "channel-1", userId: "u1", number });

  tickets.close({ guildId: "g1", channelId: "channel-1", closedBy: "mod" });
  assert.throws(
    () => tickets.close({ guildId: "g1", channelId: "channel-1" }),
    /already closed/,
  );
  assert.throws(() => tickets.close({ guildId: "g1", channelId: "general" }), /isn't a ticket/);
});

test("ticket records need a channel, a member and a number", () => {
  const tickets = createTicketStore({ guildId: "g1" });
  assert.throws(() => tickets.open({ guildId: "g1", channelId: "c" }), /needs a channel/);
  assert.throws(() => tickets.configure({ guildId: "g1" }), /Pick the channel/);
});
