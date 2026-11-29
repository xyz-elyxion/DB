import { MessageFlags, SlashCommandBuilder } from "discord.js";
import { COLORS, styledEmbed } from "./embeds.js";
import { UserError, describeError } from "./errors.js";
import {
  MAX_FEEDBACK_LENGTH,
  MAX_FEEDBACK_POINTS,
  normalizeReputation,
} from "./reputation.js";

/** Any member can use this — it is how reputation grows. */
export const REP_COMMANDS = [
  new SlashCommandBuilder()
    .setName("give-reputation")
    .setDescription("Send a member feedback and give them reputation points.")
    .addUserOption((option) =>
      option.setName("member").setDescription("Who you're praising").setRequired(true),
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

const HANDLERS = {
  async "give-reputation"({ interaction, guild, options, users }) {
    const member = options.getUser("member", true);
    if (member.bot) throw new UserError("Bots don't collect reputation.");
    if (member.id === interaction.user?.id) {
      throw new UserError("You can't give reputation to yourself.");
    }

    const target = users.get(guild.id, member.id);
    if (!target) {
      throw new UserError(
        `<@${member.id}> doesn't have a record yet, so there's nothing to add it to.`,
      );
    }

    const { record, entry } = users.giveReputation({
      guildId: guild.id,
      recordId: target.id,
      fromId: interaction.user.id,
      amount: options.getInteger("amount"),
      feedback: options.getString("feedback", true),
    });

    const embed = styledEmbed({
      colour: COLORS.record,
      title: "⭐ Reputation given",
      description:
        `<@${member.id}> received **+${entry.points}** reputation from ` +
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

    // Public on purpose: the praise is the point, and it pings the member.
    return {
      message:
        `⭐ <@${member.id}> — **+${entry.points}** reputation from ` +
        `<@${interaction.user.id}>.`,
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
