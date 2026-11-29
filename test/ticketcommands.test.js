import test from "node:test";
import assert from "node:assert/strict";
import { PermissionFlagsBits } from "discord.js";
import {
  TICKET_CLOSE_ID,
  TICKET_COMMANDS,
  TICKET_OPEN_ID,
  handleTicketButton,
  runTicketCommand,
  ticketPanel,
} from "../src/lib/ticketcommands.js";
import { createTicketStore } from "../src/lib/tickets.js";

function fakeWorld() {
  const guild = {
    id: "g1",
    name: "Main",
    roles: { everyone: { id: "everyone" } },
    channels: {
      cache: new Map(),
      created: [],
      async create(payload) {
        const channel = {
          id: `channel-${guild.channels.created.length + 1}`,
          name: payload.name,
          parentId: payload.parent ?? null,
          topic: payload.topic ?? null,
          payload,
          sent: [],
          renames: [],
          locks: [],
          async send(message) {
            this.sent.push(message);
          },
          async setName(name) {
            this.name = name;
            this.renames.push(name);
          },
          permissionOverwrites: {
            async edit(id, overwrite) {
              channel.locks.push({ id, overwrite });
            },
          },
        };
        guild.channels.cache.set(channel.id, channel);
        guild.channels.created.push(channel);
        return channel;
      },
      async fetch(id) {
        return guild.channels.cache.get(id) ?? null;
      },
    },
  };

  const tickets = createTicketStore({ guildId: "g1" });
  return { guild, tickets };
}

function panelChannel() {
  const channel = {
    id: "panel",
    parentId: "category",
    sent: [],
    async send(message) {
      this.sent.push(message);
    },
  };
  return channel;
}

function commandInteraction({ commandName, options = {}, guild, can = true }) {
  const replies = [];
  return {
    commandName,
    guild,
    guildId: guild.id,
    channelId: "panel",
    user: { id: "mod", username: "Moderator" },
    member: { id: "mod", permissions: { has: () => can } },
    options: {
      getChannel(name, required) {
        const value = options[name] ?? null;
        if (required && value === null) throw new Error(`missing ${name}`);
        return value;
      },
      getRole(name) {
        return options[name] ?? null;
      },
    },
    async reply(payload) {
      replies.push(payload);
    },
    replies,
  };
}

function buttonInteraction({ customId, guild, userId = "u1", canManage = false, channelId = "panel" }) {
  const deferred = [];
  const edits = [];
  const replies = [];

  return {
    customId,
    guild,
    guildId: guild.id,
    channelId,
    channel: { id: channelId, parentId: "category" },
    user: { id: userId, username: "Ada", tag: "ada#0001" },
    member: {
      id: userId,
      permissions: {
        has: (bit) => canManage && bit === PermissionFlagsBits.ManageGuild,
      },
    },
    client: { user: { id: "bot" } },
    isButton: () => true,
    async deferReply(payload) {
      deferred.push(payload ?? {});
    },
    async editReply(payload) {
      edits.push(payload);
    },
    async reply(payload) {
      replies.push(payload);
    },
    deferred,
    edits,
    replies,
  };
}

test("ticket commands are valid, and only setup needs a permission", () => {
  assert.deepEqual(
    TICKET_COMMANDS.map((command) => command.name),
    ["ticket-setup", "ticket-close"],
  );

  for (const command of TICKET_COMMANDS) {
    const json = command.toJSON();
    assert.match(json.name, /^[-_\p{L}\p{N}]{1,32}$/u);
    assert.ok(json.description.length <= 100);
    for (const option of json.options ?? []) {
      assert.ok(option.description.length <= 100);
    }
  }

  const setup = TICKET_COMMANDS[0].toJSON();
  assert.ok(setup.default_member_permissions, "setup is for managers");
  const close = TICKET_COMMANDS[1].toJSON();
  assert.equal(close.default_member_permissions, undefined, "anyone in a ticket can use close");
});

test("the panel carries an Open a ticket button", () => {
  const panel = ticketPanel();
  const embed = panel.embeds[0].toJSON();
  const button = panel.components[0].toJSON().components[0];

  assert.match(embed.title, /Need help/);
  assert.equal(button.custom_id, TICKET_OPEN_ID);
  assert.equal(button.label, "Open a ticket");
});

test("/ticket-setup posts the panel and remembers where it is", async () => {
  const { guild, tickets } = fakeWorld();
  const panel = panelChannel();

  const denied = commandInteraction({
    commandName: "ticket-setup",
    options: { channel: panel },
    guild,
    can: false,
  });
  await runTicketCommand(denied, { tickets });
  assert.match(denied.replies[0].content, /Manage Server/);
  assert.equal(panel.sent.length, 0);

  const interaction = commandInteraction({
    commandName: "ticket-setup",
    options: { channel: panel, "staff-role": { id: "staff" } },
    guild,
  });
  assert.equal(await runTicketCommand(interaction, { tickets }), true);

  assert.deepEqual(tickets.settings("g1"), {
    channelId: "panel",
    staffRoleId: "staff",
    counter: 0,
  });
  assert.equal(panel.sent.length, 1);
  assert.equal(panel.sent[0].components[0].toJSON().components[0].custom_id, TICKET_OPEN_ID);
  assert.equal(interaction.replies[0].flags, 64, "the setup reply is private");
  assert.match(interaction.replies[0].content, /Tickets are on/);
});

test("pressing Open a ticket makes a private channel and records it", async () => {
  const { guild, tickets } = fakeWorld();
  tickets.configure({ guildId: "g1", channelId: "panel", staffRoleId: "staff" });

  const interaction = buttonInteraction({ customId: TICKET_OPEN_ID, guild });
  assert.equal(await handleTicketButton(interaction, { tickets }), true);

  assert.deepEqual(interaction.deferred, [{ flags: 64 }]);
  const [channel] = guild.channels.created;
  assert.equal(channel.name, "ticket-0001");
  assert.equal(channel.parentId, "category");
  assert.match(channel.topic, /Ticket #0001 for ada#0001/);

  const byId = new Map(channel.payload.permissionOverwrites.map((entry) => [entry.id, entry]));
  assert.ok(byId.get("everyone").deny.includes(PermissionFlagsBits.ViewChannel));
  assert.ok(byId.get("u1").allow.includes(PermissionFlagsBits.ViewChannel));
  assert.ok(byId.get("bot").allow.includes(PermissionFlagsBits.ManageChannels));
  assert.ok(byId.get("staff").allow.includes(PermissionFlagsBits.SendMessages));

  const ticket = tickets.get("g1", channel.id);
  assert.equal(ticket.status, "open");
  assert.equal(ticket.userId, "u1");
  assert.equal(tickets.forUser("g1", "u1").channelId, channel.id);

  const welcome = channel.sent[0];
  assert.match(welcome.content, /<@u1>/);
  assert.match(welcome.content, /<@&staff>/);
  assert.equal(welcome.components[0].toJSON().components[0].custom_id, TICKET_CLOSE_ID);

  assert.match(interaction.edits[0].content, new RegExp(channel.id));
});

test("one open ticket per member, and setup is required first", async () => {
  const { guild, tickets } = fakeWorld();

  const unset = buttonInteraction({ customId: TICKET_OPEN_ID, guild });
  await handleTicketButton(unset, { tickets });
  assert.match(unset.edits[0].content, /aren't set up/);

  tickets.configure({ guildId: "g1", channelId: "panel" });
  await handleTicketButton(buttonInteraction({ customId: TICKET_OPEN_ID, guild }), { tickets });

  const again = buttonInteraction({ customId: TICKET_OPEN_ID, guild });
  await handleTicketButton(again, { tickets });
  assert.match(again.edits[0].content, /already have an open ticket/);
  assert.equal(guild.channels.created.length, 1);
  assert.equal(guild.channels.created[0].name, "ticket-0001");
});

test("the opener closes their ticket with the button; history is kept", async () => {
  const { guild, tickets } = fakeWorld();
  tickets.configure({ guildId: "g1", channelId: "panel" });

  await handleTicketButton(buttonInteraction({ customId: TICKET_OPEN_ID, guild }), { tickets });
  const [channel] = guild.channels.created;

  const close = buttonInteraction({
    customId: TICKET_CLOSE_ID,
    guild,
    channelId: channel.id,
  });
  await handleTicketButton(close, { tickets });

  assert.equal(channel.name, "closed-0001");
  assert.deepEqual(channel.renames, ["closed-0001"]);
  assert.equal(channel.locks[0].id, "everyone");
  assert.equal(channel.locks[0].overwrite.SendMessages, false);
  assert.equal(tickets.get("g1", channel.id).status, "closed");
  assert.match(close.edits[0].content, /Closed ticket \*\*#0001\*\*/);

  // The closing notice is public in the ticket; the confirmation is private.
  assert.match(channel.sent.at(-1).content, /closed by <@u1>/);
});

test("only the opener or a manager can close a ticket", async () => {
  const { guild, tickets } = fakeWorld();
  tickets.configure({ guildId: "g1", channelId: "panel" });
  await handleTicketButton(buttonInteraction({ customId: TICKET_OPEN_ID, guild }), { tickets });
  const [channel] = guild.channels.created;

  const stranger = buttonInteraction({
    customId: TICKET_CLOSE_ID,
    guild,
    userId: "u9",
    channelId: channel.id,
  });
  await handleTicketButton(stranger, { tickets });
  assert.match(stranger.edits[0].content, /Only the person who opened/);
  assert.equal(tickets.get("g1", channel.id).status, "open");

  const manager = commandInteraction({
    commandName: "ticket-close",
    guild,
    can: true,
  });
  manager.user = { id: "mod", username: "Moderator" };
  manager.channelId = channel.id;
  manager.options.getChannel = () => null;
  await runTicketCommand(manager, { tickets });

  assert.equal(tickets.get("g1", channel.id).status, "closed");
  assert.equal(channel.name, "closed-0001");
  assert.match(manager.replies[0].content, /Closed ticket \*\*#0001\*\*/);
  assert.equal(manager.replies[0].flags, 64);
});

test("buttons that belong to something else are left alone", async () => {
  const { guild, tickets } = fakeWorld();
  const interaction = buttonInteraction({ customId: "count:refresh", guild });

  assert.equal(await handleTicketButton(interaction, { tickets }), false);
  assert.equal(interaction.deferred.length, 0);
});
