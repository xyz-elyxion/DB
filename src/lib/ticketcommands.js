import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from "discord.js";
import { COLORS, styledEmbed } from "./embeds.js";
import { UserError, describeError } from "./errors.js";
import { ticketChannelName } from "./tickets.js";

export const TICKET_OPEN_ID = "ticket:open";
export const TICKET_CLOSE_ID = "ticket:close";

/** What the member opening the ticket, and the staff role, may do in it. */
const MEMBER_PERMISSIONS = [
  PermissionFlagsBits.ViewChannel,
  PermissionFlagsBits.SendMessages,
  PermissionFlagsBits.ReadMessageHistory,
  PermissionFlagsBits.AttachFiles,
  PermissionFlagsBits.EmbedLinks,
];

const GUARDS = {
  "ticket-setup": { bit: PermissionFlagsBits.ManageGuild, label: "Manage Server" },
};

const padded = (number) => String(number).padStart(4, "0");

export const TICKET_COMMANDS = [
  new SlashCommandBuilder()
    .setName("ticket-setup")
    .setDescription("Post the Open a ticket panel and choose the role that answers.")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addChannelOption((option) =>
      option
        .setName("channel")
        .setDescription("Where the ticket panel is posted")
        .setRequired(true)
        .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement),
    )
    .addRoleOption((option) =>
      option
        .setName("staff-role")
        .setDescription("Role that can see and answer every ticket (optional)"),
    ),

  new SlashCommandBuilder()
    .setName("ticket-close")
    .setDescription("Close the ticket in this channel."),
];

/** The pinned panel, with the button members press to open a ticket. */
export function ticketPanel() {
  return {
    embeds: [
      styledEmbed({
        colour: COLORS.join,
        title: "🎟️ Need help?",
        description:
          "Press **Open a ticket** and I'll make a private channel for you and the staff.\n\n" +
          "Describe what you need there — nobody else can see it.",
        footer: "One open ticket per member",
      }),
    ],
    components: [
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId(TICKET_OPEN_ID)
          .setLabel("Open a ticket")
          .setEmoji("🎟️")
          .setStyle(ButtonStyle.Primary),
      ),
    ],
  };
}

/** The first message inside a new ticket. */
export function ticketWelcome({ userId, number, staffRoleId = null }) {
  return {
    content:
      `🎟️ <@${userId}> — this is your ticket **#${padded(number)}**. ` +
      (staffRoleId ? `<@&${staffRoleId}> will be with you shortly.` : "Staff will be with you shortly.") +
      "\n\nDescribe what you need in this channel. The person who opened it or a manager " +
      "can close it with the button below.",
    components: [
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId(TICKET_CLOSE_ID)
          .setLabel("Close ticket")
          .setStyle(ButtonStyle.Danger),
      ),
    ],
    allowedMentions: {
      users: [userId],
      roles: staffRoleId ? [staffRoleId] : [],
    },
  };
}

/** Who may close a ticket: the member who opened it, or a manager. */
function canClose(interaction, ticket) {
  if (String(ticket.userId) === String(interaction.user?.id ?? "")) return true;
  return interaction.member?.permissions?.has?.(PermissionFlagsBits.ManageGuild) === true;
}

/**
 * Create the private channel for a member, record it and post the welcome
 * message. Called by the panel button.
 */
async function openTicket(interaction, tickets) {
  const guild = interaction.guild;
  const settings = tickets.settings(guild.id);
  if (!settings.channelId) {
    throw new UserError("Tickets aren't set up yet — a manager can run `/ticket-setup`.");
  }

  const existing = tickets.forUser(guild.id, interaction.user.id);
  if (existing) {
    throw new UserError(`You already have an open ticket: <#${existing.channelId}>.`);
  }

  const everyoneId = guild.roles?.everyone?.id ?? guild.id;
  const staffRoleId = settings.staffRoleId;

  const permissionOverwrites = [
    { id: everyoneId, deny: [PermissionFlagsBits.ViewChannel] },
    { id: interaction.user.id, allow: MEMBER_PERMISSIONS },
  ];
  if (interaction.client?.user?.id) {
    permissionOverwrites.push({
      id: interaction.client.user.id,
      allow: [...MEMBER_PERMISSIONS, PermissionFlagsBits.ManageChannels],
    });
  }
  if (staffRoleId) {
    permissionOverwrites.push({ id: staffRoleId, allow: MEMBER_PERMISSIONS });
  }

  const number = tickets.nextNumber(guild.id);
  const channel = await guild.channels.create({
    name: ticketChannelName(number),
    type: ChannelType.GuildText,
    parent: interaction.channel?.parentId ?? undefined,
    topic: `Ticket #${padded(number)} for ${
      interaction.user.tag ?? interaction.user.username ?? interaction.user.id
    }`,
    permissionOverwrites,
    reason: "Support ticket",
  });

  tickets.open({
    guildId: guild.id,
    channelId: channel.id,
    userId: interaction.user.id,
    number,
    openedBy: interaction.user.id,
  });

  await channel.send(ticketWelcome({ userId: interaction.user.id, number, staffRoleId }));
  return { channel, number };
}

/**
 * Close the ticket in a channel: post a notice, lock it, rename it closed-####
 * and mark the store. Closing keeps the history, so nothing is lost.
 */
async function closeTicket({ interaction, guild, tickets, channelId }) {
  const ticket = tickets.get(guild.id, channelId);
  if (!ticket) throw new UserError("This channel isn't a ticket.");
  if (ticket.status !== "open") throw new UserError("This ticket is already closed.");
  if (!canClose(interaction, ticket)) {
    throw new UserError(
      "Only the person who opened this ticket or a manager can close it.",
    );
  }

  const closed = tickets.close({
    guildId: guild.id,
    channelId,
    closedBy: interaction.user?.id ?? null,
  });

  const channel =
    guild.channels?.cache?.get?.(channelId) ??
    (await guild.channels?.fetch?.(channelId).catch(() => null));

  const who = interaction.user?.id ? `<@${interaction.user.id}>` : "a manager";
  await channel
    ?.send?.({ content: `🔒 Ticket **#${padded(closed.number)}** closed by ${who}.` })
    .catch(() => {});

  if (typeof channel?.setName === "function") {
    await channel
      .setName(ticketChannelName(closed.number, "closed"), "Ticket closed")
      .catch((error) => console.error("Could not rename a closed ticket:", error.message));
  }

  // Stop the conversation without deleting anything: managers can still read it.
  const everyoneId = guild.roles?.everyone?.id ?? guild.id;
  await channel?.permissionOverwrites
    ?.edit?.(everyoneId, { SendMessages: false })
    .catch(() => {});

  return closed;
}

const HANDLERS = {
  async "ticket-setup"({ guild, options, tickets }) {
    const channel = options.getChannel("channel", true);
    const staffRole = options.getRole("staff-role");
    const settings = tickets.configure({
      guildId: guild.id,
      channelId: channel.id,
      staffRoleId: staffRole?.id ?? null,
    });

    if (typeof channel.send !== "function") {
      throw new UserError(
        `I can't post in <#${channel.id}> — check that I can see it and send messages there.`,
      );
    }
    await channel.send(ticketPanel());

    return {
      message:
        `🎟️ Tickets are on — the panel is in <#${channel.id}>` +
        `${settings.staffRoleId ? ` and <@&${settings.staffRoleId}> answers new ones` : ""}.\n` +
        "Members press **Open a ticket** to get a private channel, and close it with " +
        "the button inside or `/ticket-close`.",
    };
  },

  async "ticket-close"({ interaction, guild, tickets }) {
    const ticket = await closeTicket({
      interaction,
      guild,
      tickets,
      channelId: interaction.channelId,
    });
    return { message: `🔒 Closed ticket **#${padded(ticket.number)}**.` };
  },
};

function requirePermission(member, guard) {
  const permissions = member?.permissions;
  const allowed =
    typeof permissions?.has === "function" ? permissions.has(guard.bit) : Boolean(permissions);
  if (!allowed) throw new UserError(`You need the **${guard.label}** permission for that.`);
}

/**
 * Run one ticket command. Returns false when the command isn't ours, so the
 * other handlers can try next.
 */
export async function runTicketCommand(interaction, context = {}) {
  const name = interaction.commandName;
  const handler = HANDLERS[name];
  if (!handler) return false;

  try {
    if (!interaction.guild) throw new UserError("Tickets only work inside a server.");
    if (!context.tickets) throw new UserError("Tickets aren't running.");

    const guard = GUARDS[name];
    if (guard) requirePermission(interaction.member, guard);

    const result = await handler({
      interaction,
      guild: interaction.guild,
      options: interaction.options,
      ...context,
    });

    const { message, ...rest } = result;
    await interaction.reply({
      ...(message ? { content: message } : {}),
      ...rest,
      flags: MessageFlags.Ephemeral,
    });
  } catch (error) {
    const text = error instanceof UserError ? error.message : `That failed — ${describeError(error)}`;
    await interaction.reply({ content: `⚠️ ${text}`, flags: MessageFlags.Ephemeral }).catch(() => {});
  }

  return true;
}

/**
 * The panel's Open button and every ticket's Close button. Returns false when
 * the button isn't one of ours, so other component handlers can try next.
 */
export async function handleTicketButton(interaction, context = {}) {
  if (typeof interaction.isButton !== "function" || !interaction.isButton()) return false;

  const customId = interaction.customId;
  if (customId !== TICKET_OPEN_ID && customId !== TICKET_CLOSE_ID) return false;

  // Creating a channel or renaming one can take longer than Discord's three
  // seconds, so acknowledge first and fill in the private reply afterwards.
  const deferred =
    typeof interaction.deferReply === "function" &&
    (await interaction
      .deferReply({ flags: MessageFlags.Ephemeral })
      .then(() => true)
      .catch(() => false));

  const respond = async (payload) => {
    if (deferred) {
      await interaction.editReply(payload).catch(() => {});
      return;
    }
    await interaction
      .reply({ ...payload, flags: MessageFlags.Ephemeral })
      .catch(() => {});
  };

  try {
    if (!interaction.guild) throw new UserError("Tickets only work inside a server.");
    if (!context.tickets) throw new UserError("Tickets aren't running.");

    if (customId === TICKET_OPEN_ID) {
      const { channel, number } = await openTicket(interaction, context.tickets);
      await respond({
        content: `🎟️ Your ticket is open: <#${channel.id}> (#${padded(number)}).`,
      });
    } else {
      const ticket = await closeTicket({
        interaction,
        guild: interaction.guild,
        tickets: context.tickets,
        channelId: interaction.channelId,
      });
      await respond({ content: `🔒 Closed ticket **#${padded(ticket.number)}**.` });
    }
  } catch (error) {
    const text = error instanceof UserError ? error.message : `That failed — ${describeError(error)}`;
    await respond({ content: `⚠️ ${text}` });
  }

  return true;
}
