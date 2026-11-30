import { MessageFlags, SlashCommandBuilder } from "discord.js";
import { COLORS, styledEmbed } from "./embeds.js";
import { UserError, describeError } from "./errors.js";
import {
  MAX_FEEDBACK_LENGTH,
  MAX_FEEDBACK_POINTS,
  normalizeReputation,
} from "./reputation.js";
import { syncUserPost } from "./userposts.js";

/** Any member can use this — it is how reputation grows. */
export const REP_COMMANDS = [
  new SlashCommandBuilder()
    .setName("give-reputation")
    .setDescription("Send a student feedback and give them reputation points.")
    .addStringOption((option) =>
      option
        .setName("username")
        .setDescription("Their database username")
        .setRequired(true)
        .setMaxLength(32),
    )
    .addStringOption((option) =>
      option
        .setName("feedback")
        .setDescription("What they did well — it stays on their record")
        .setRequired(true)
        .setMaxLength(MAX_FEEDBACK_LENGTH),
    )
    .addIntegerOption((option) =>
      option
        .setName("amount")
        .setDescription("Points to give (default 1)")
        .setMinValue(1)
        .setMaxValue(MAX_FEEDBACK_POINTS),
    ),
];

const nameOf = (record) =>
  `**${record.firstName} ${record.lastName}** (\`${record.username}\`)`;

const HANDLERS = {
  async "give-reputation"({ interaction, guild, options, users, changes, forum }) {
    const username = options.getString("username", true);
    const target = users.findByUsername(guild.id, username);
    if (!target) throw new UserError(`No record with the username **${username}**.`);

    const { record, entry } = users.giveReputation({
      guildId: guild.id,
      recordId: target.id,
      fromId: interaction.user.id,
      amount: options.getInteger("amount"),
      feedback: options.getString("feedback", true),
    });

    changes?.log({
      guildId: guild.id,
      action: "reputation",
      record,
      by: interaction.user.id,
      points: entry.points,
      note: entry.text,
    });

    const embed = styledEmbed({
      colour: COLORS.record,
      title: "⭐ Reputation given",
      description:
        `${nameOf(record)} received **+${entry.points}** reputation from ` +
        `<@${interaction.user.id}>.`,
      fields: [
        { name: "Feedback", value: entry.text, inline: false },
        {
          name: "Their reputation",
          value: `${normalizeReputation(record.reputation)} ⭐`,
          inline: true,
        },
      ],
      footer: `Record ${record.username}`,
    });

    // The forum post is the public copy of the record, so it follows the card.
    const threadId = await syncUserPost({ forum, users, guild, record });

    // Public on purpose: praise for a student is worth everyone seeing.
    return {
      message:
        `⭐ ${nameOf(record)} — **+${entry.points}** reputation from ` +
        `<@${interaction.user.id}>.` +
        (threadId ? `\nTheir forum post is up to date: <#${threadId}>.` : ""),
      embeds: [embed],
    };
  },
};

/**
 * Run one reputation command. Returns false when the command isn't ours, so the
 * other handlers can try next. Successes are public; mistakes are private.
 */
export async function runRepCommand(interaction, context = {}) {
  const name = interaction.commandName;
  const handler = HANDLERS[name];
  if (!handler) return false;

  try {
    if (!interaction.guild) throw new UserError("Reputation only works inside a server.");
    if (!context.users) throw new UserError("The user database isn't running.");

    const result = await handler({
      interaction,
      options: interaction.options,
      ...context,
    });

    const { message, ...rest } = result;
    await interaction.reply({ ...(message ? { content: message } : {}), ...rest });
  } catch (error) {
    const text = error instanceof UserError ? error.message : `That failed — ${describeError(error)}`;
    await interaction.reply({ content: `⚠️ ${text}`, flags: MessageFlags.Ephemeral }).catch(() => {});
  }

  return true;
}
