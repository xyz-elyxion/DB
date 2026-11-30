/**
 * The preview server is there to be looked at, not talked to.
 *
 * A command used in the preview still does its work, but its private reply —
 * the one Discord tags "Only you can see this" — is taken back as soon as the
 * command has finished, so the mirror never collects the bot's own notes.
 * Public replies (a `/level public:true`, say) are left alone: they were asked
 * for, and everyone can see them anyway.
 *
 * Returns true when a private reply was removed, false when there was nothing
 * to take back or Discord refused, so callers can ignore the result.
 */
export async function takeBackPrivateReply(interaction) {
  if (!interaction) return false;
  if (interaction.ephemeral !== true) return false;
  if (!interaction.replied && !interaction.deferred) return false;
  if (typeof interaction.deleteReply !== "function") return false;

  return interaction.deleteReply().then(
    () => true,
    () => false,
  );
}
