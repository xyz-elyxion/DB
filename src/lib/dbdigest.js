import { dayKey, formatDigest } from "./dbchanges.js";

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Posts each server's database summary once a day at the hour it chose.
 *
 * The check runs every minute rather than sleeping until the exact time, so a
 * restart, a slow tick or a missed minute can't skip a day: the first tick at
 * or after the hour catches up, and `lastAnnouncedDay` stops a second post.
 */
export function createDailyDigest({
  changes,
  client,
  intervalMs = 60_000,
  now = () => new Date(),
  log = console,
} = {}) {
  if (!changes) throw new Error("A database change store is required for the digest.");

  let timer = null;
  const warned = new Set();

  async function guildFor(guildId) {
    const cached = client?.guilds?.cache?.get?.(guildId) ?? null;
    if (cached) return cached;
    if (typeof client?.guilds?.fetch !== "function") return null;
    return (await client.guilds.fetch(guildId).catch(() => null)) ?? null;
  }

  async function channelFor(guild, channelId) {
    const cached = guild?.channels?.cache?.get?.(channelId) ?? null;
    if (cached) return cached;
    if (typeof guild?.channels?.fetch !== "function") return null;
    return (await guild.channels.fetch(channelId).catch(() => null)) ?? null;
  }

  async function postFor(guild, settings, at) {
    const channel = await channelFor(guild, settings.channelId);
    if (typeof channel?.send !== "function") {
      if (!warned.has(settings.channelId)) {
        warned.add(settings.channelId);
        log.warn(
          `The database summary channel (${settings.channelId}) was not found — ` +
            "run `/database-digest` again to pick a new one.",
        );
      }
      return false;
    }
    warned.delete(settings.channelId);

    // The first summary covers the last day; later ones cover everything since
    // the last post, so a bot that was offline for a few days misses nothing.
    const since = settings.lastAnnouncedAt
      ? new Date(settings.lastAnnouncedAt)
      : new Date(at.getTime() - DAY_MS);
    const entries = changes.since(settings.guildId, since);

    await channel.send({
      content: formatDigest(entries, { now: at }),
      // Names are mentioned as text only: a daily list must never ping anyone.
      allowedMentions: { parse: [] },
    });
    return true;
  }

  /** Post any summary that is due. Returns how many servers were posted to. */
  async function runOnce(at = now()) {
    const time = new Date(at);
    if (Number.isNaN(time.getTime())) throw new Error("That date isn't valid.");

    let posted = 0;
    for (const settings of changes.announced()) {
      if (time.getHours() < settings.hour) continue;
      if (settings.lastAnnouncedDay === dayKey(time)) continue;

      const guild = await guildFor(settings.guildId);
      if (!guild) continue;
      if (!(await postFor(guild, settings, time))) continue;

      changes.markAnnounced(settings.guildId, time);
      posted += 1;
    }
    return posted;
  }

  return {
    runOnce,

    start() {
      if (timer) return;
      runOnce().catch((error) => log.error("Database digest failed:", error.message));
      timer = setInterval(() => {
        runOnce().catch((error) => log.error("Database digest failed:", error.message));
      }, intervalMs);
      if (typeof timer.unref === "function") timer.unref();
    },

    stop() {
      if (timer) clearInterval(timer);
      timer = null;
    },
  };
}
