import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

/**
 * Every change to the student database is recorded here, so the daily summary
 * can say what happened even though the bot may have restarted in between.
 */
export const CHANGE_ACTIONS = ["create", "update", "delete", "reputation"];

const ACTION_TITLES = {
  create: "Added",
  update: "Edited",
  delete: "Deleted",
  reputation: "Reputation",
};

const FIELD_LABELS = {
  firstName: "First name",
  lastName: "Last name",
  username: "Username",
  email: "Email",
  dateOfBirth: "Date of birth",
  class: "Class",
  gender: "Gender",
  reputation: "Reputation",
  roles: "Roles",
};

/** Changes are kept for a month, which is plenty for a daily summary. */
export const CHANGE_KEEP_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_ENTRIES = 5000;
const MAX_PER_SECTION = 12;
const DEFAULT_DIGEST_HOUR = 18;

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

export function changeFieldLabel(field) {
  return FIELD_LABELS[field] ?? String(field ?? "");
}

/** A stored value as it reads in the summary; empty things show as a dash. */
export function formatChangeValue(value) {
  if (value === null || value === undefined) return "—";
  if (Array.isArray(value)) return value.length > 0 ? value.join(", ") : "—";
  const text = String(value).trim();
  return text || "—";
}

/** "29 November 2026" in the bot's own time zone. */
export function digestDayLabel(date = new Date()) {
  const day = new Date(date);
  return `${day.getDate()} ${MONTHS[day.getMonth()]} ${day.getFullYear()}`;
}

/** Local calendar day, used so a restart can't announce the same day twice. */
export function dayKey(date = new Date()) {
  const day = new Date(date);
  return (
    `${day.getFullYear()}-` +
    `${String(day.getMonth() + 1).padStart(2, "0")}-` +
    `${String(day.getDate()).padStart(2, "0")}`
  );
}

const nameOf = (record) => {
  const name = [record?.firstName, record?.lastName].filter(Boolean).join(" ").trim();
  return name || String(record?.username ?? record?.id ?? "a record");
};

function describeEntry(entry) {
  const who = `**${entry.name}**`;
  const tag = entry.username ? ` (\`${entry.username}\`)` : "";
  const by = entry.by ? ` — by <@${entry.by}>` : "";

  if (entry.action === "create") return `${who}${tag}${by}`;
  if (entry.action === "delete") return `${who}${tag}${by}`;

  if (entry.action === "reputation") {
    const points = Number(entry.points) || 0;
    const note = entry.note ? `: “${entry.note}”` : "";
    const from = entry.by ? ` from <@${entry.by}>` : "";
    return `${who}${tag} **${points >= 0 ? "+" : ""}${points}** reputation${from}${note}`;
  }

  const changed = (entry.fields ?? [])
    .map(
      (field) =>
        `${changeFieldLabel(field.field)}: ${formatChangeValue(field.from)} → ` +
        `${formatChangeValue(field.to)}`,
    )
    .join("; ");
  return `${who}${tag}${changed ? ` — ${changed}` : ""}${by}`;
}

function shorten(text, max = 1900) {
  if (text.length <= max) return text;
  return `${text.slice(0, max - 24).trimEnd()}\n… (summary shortened)`;
}

/** The daily announcement for a list of logged changes. */
export function formatDigest(entries, { now = new Date(), max = 1900 } = {}) {
  const list = Array.isArray(entries) ? entries : [];
  const lines = [`🗂️ **Database changes — ${digestDayLabel(now)}**`];

  if (list.length === 0) {
    lines.push("No changes were made to the database.");
    return lines.join("\n");
  }

  const counts = CHANGE_ACTIONS.map((action) => [
    action,
    list.filter((entry) => entry.action === action).length,
  ]).filter(([, count]) => count > 0);

  lines.push(
    counts
      .map(([action, count]) => `**${count}** ${ACTION_TITLES[action].toLowerCase()}`)
      .join(" · "),
  );

  for (const action of CHANGE_ACTIONS) {
    const group = list.filter((entry) => entry.action === action);
    if (group.length === 0) continue;

    lines.push("", `**${ACTION_TITLES[action]}**`);
    for (const entry of group.slice(0, MAX_PER_SECTION)) {
      lines.push(`• ${describeEntry(entry)}`);
    }
    if (group.length > MAX_PER_SECTION) {
      lines.push(`• …and **${group.length - MAX_PER_SECTION}** more.`);
    }
  }

  return shorten(lines.join("\n"), max);
}

/**
 * JSON-backed log of database changes plus where each server's daily summary
 * goes. Written by the database and reputation commands, read by the digest.
 */
export function createDbChangeStore({ file = null, guildId = null, keepMs = CHANGE_KEEP_MS } = {}) {
  let guilds = {};

  if (file && existsSync(file)) {
    try {
      const parsed = JSON.parse(readFileSync(file, "utf8"));
      guilds = parsed && typeof parsed.guilds === "object" && parsed.guilds ? parsed.guilds : {};
      for (const [id, guild] of Object.entries(guilds)) {
        if (!guild || typeof guild !== "object") {
          delete guilds[id];
          continue;
        }
        guild.changes = Array.isArray(guild.changes)
          ? guild.changes.filter(
              (entry) =>
                entry &&
                typeof entry === "object" &&
                typeof entry.at === "string" &&
                CHANGE_ACTIONS.includes(entry.action),
            )
          : [];

        const hour = Math.trunc(Number(guild.digestHour ?? DEFAULT_DIGEST_HOUR));
        guild.digestHour = Number.isFinite(hour) && hour >= 0 && hour <= 23 ? hour : DEFAULT_DIGEST_HOUR;
        guild.digestChannelId =
          typeof guild.digestChannelId === "string" && guild.digestChannelId
            ? guild.digestChannelId
            : null;
        guild.lastAnnouncedAt = typeof guild.lastAnnouncedAt === "string" ? guild.lastAnnouncedAt : null;
        guild.lastAnnouncedDay =
          typeof guild.lastAnnouncedDay === "string" ? guild.lastAnnouncedDay : null;
      }
    } catch (error) {
      console.warn(`Could not read ${file}, starting with no change log: ${error.message}`);
    }
  }

  function save() {
    if (!file) return;
    try {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, `${JSON.stringify({ guilds }, null, 2)}\n`);
    } catch (error) {
      console.error(`Could not save the database change log to ${file}: ${error.message}`);
    }
  }

  function bucket(gid = guildId) {
    if (!gid) throw new Error("A server is required to record a database change.");
    const guild = (guilds[gid] ??= {});
    guild.changes ??= [];
    return guild;
  }

  function prune(guild, now) {
    const cutoff = new Date(now).getTime() - keepMs;
    guild.changes = guild.changes
      .filter((entry) => new Date(entry.at).getTime() >= cutoff)
      .slice(-MAX_ENTRIES);
  }

  function settingsOf(gid) {
    const guild = bucket(gid);
    return {
      guildId: gid,
      channelId: guild.digestChannelId ?? null,
      hour: Number.isInteger(guild.digestHour) ? guild.digestHour : DEFAULT_DIGEST_HOUR,
      lastAnnouncedAt: guild.lastAnnouncedAt ?? null,
      lastAnnouncedDay: guild.lastAnnouncedDay ?? null,
    };
  }

  return {
    /** Remember one change: who did it, to whom, and what moved. */
    log({
      guildId: gid = guildId,
      action,
      record = null,
      by = null,
      fields = null,
      points = null,
      note = null,
      now = new Date(),
    } = {}) {
      if (!CHANGE_ACTIONS.includes(action)) throw new Error(`Unknown change action: ${action}`);

      const at = new Date(now);
      if (Number.isNaN(at.getTime())) throw new Error("That date isn't valid.");

      const guild = bucket(gid);
      const entry = {
        at: at.toISOString(),
        action,
        name: nameOf(record),
        username: record?.username ? String(record.username) : null,
        by: by ? String(by) : null,
      };

      if (action === "update" && Array.isArray(fields)) {
        entry.fields = fields
          .filter((field) => field && field.field)
          .map((field) => ({
            field: String(field.field),
            from: field.from ?? null,
            to: field.to ?? null,
          }));
      }
      if (action === "reputation") {
        entry.points = Number(points) || 0;
        if (note) entry.note = String(note);
      }

      guild.changes.push(entry);
      prune(guild, at);
      save();
      return entry;
    },

    /** Changes at or after `since`, oldest first. */
    since(gid = guildId, since = null) {
      const from = since ? new Date(since).getTime() : 0;
      return bucket(gid).changes
        .filter((entry) => new Date(entry.at).getTime() >= from)
        .sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime());
    },

    count(gid = guildId) {
      return bucket(gid).changes.length;
    },

    settings(gid = guildId) {
      return settingsOf(gid);
    },

    /** Where and when this server's daily summary is posted. */
    configure({ guildId: gid = guildId, channelId, hour = null } = {}) {
      const channel = String(channelId ?? "").trim();
      if (!channel) throw new Error("Pick the channel the daily summary goes in.");

      const guild = bucket(gid);
      guild.digestChannelId = channel;
      if (hour !== null && hour !== undefined) {
        const value = Math.trunc(Number(hour));
        if (Number.isFinite(value) && value >= 0 && value <= 23) guild.digestHour = value;
      }
      save();
      return settingsOf(gid);
    },

    /** Every server that has a digest channel, for the scheduler. */
    announced() {
      return Object.keys(guilds)
        .filter((gid) => guilds[gid]?.digestChannelId)
        .map((gid) => settingsOf(gid));
    },

    /** Remember that today's summary went out, so a restart doesn't repeat it. */
    markAnnounced(gid = guildId, now = new Date()) {
      const guild = bucket(gid);
      guild.lastAnnouncedAt = new Date(now).toISOString();
      guild.lastAnnouncedDay = dayKey(now);
      save();
      return settingsOf(gid);
    },
  };
}
