import { UserError } from "./errors.js";

export const MAX_REPUTATION = 1_000_000;

/** What one piece of member feedback may award, and how long it may be. */
export const MAX_FEEDBACK_POINTS = 10;
export const DEFAULT_FEEDBACK_POINTS = 1;
export const MAX_FEEDBACK_LENGTH = 500;
/** One piece of feedback per member per day, so points can't be farmed. */
export const FEEDBACK_COOLDOWN_MS = 24 * 60 * 60 * 1000;
/** Only the newest notes are kept on the record; older ones would bloat the file. */
export const MAX_FEEDBACK_ENTRIES = 20;

/**
 * Reputation is one whole number kept on the record, beside the name, class and
 * the rest of the profile. Saves written when it was a bigger object stored a
 * `score` inside it; only that number matters now, so both shapes read the same.
 */
export function normalizeReputation(value) {
  const source = value && typeof value === "object" ? value.score : value;
  const points = Math.trunc(Number(source ?? 0));
  return Number.isFinite(points) ? points : 0;
}

/** Validate the points staff type into /edit-user. */
export function parseReputation(value) {
  if (value === undefined || value === null || value === "") return 0;

  const points = Number(value);
  if (!Number.isInteger(points)) {
    throw new UserError("Reputation has to be a whole number of points.");
  }
  if (points < 0 || points > MAX_REPUTATION) {
    throw new UserError(`Reputation has to be between 0 and ${MAX_REPUTATION}.`);
  }
  return points;
}

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();

/** Points typed into /give-reputation: 1–10, one by default. */
export function parseFeedbackPoints(value) {
  if (value === undefined || value === null || value === "") return DEFAULT_FEEDBACK_POINTS;

  const points = Number(value);
  if (!Number.isInteger(points) || points < 1 || points > MAX_FEEDBACK_POINTS) {
    throw new UserError(
      `Reputation points have to be a whole number between 1 and ${MAX_FEEDBACK_POINTS}.`,
    );
  }
  return points;
}

/** The feedback note itself, tidied to one line. */
export function parseFeedbackText(value) {
  const text = clean(value);
  if (!text) throw new UserError("Write the feedback you want to send with the reputation.");
  if (text.length > MAX_FEEDBACK_LENGTH) {
    throw new UserError(`Feedback must be ${MAX_FEEDBACK_LENGTH} characters or fewer.`);
  }
  return text;
}

/**
 * The feedback history on a record, however it was saved: entries that lost
 * their author, text or date are dropped instead of breaking the card.
 */
export function normalizeFeedback(value) {
  if (!Array.isArray(value)) return [];

  const entries = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;

    const fromId = clean(item.fromId);
    const text = clean(item.text).slice(0, MAX_FEEDBACK_LENGTH);
    const points = Math.trunc(Number(item.points ?? DEFAULT_FEEDBACK_POINTS));
    const at = new Date(item.at ?? NaN);

    if (!fromId || !text) continue;
    if (!Number.isFinite(points) || points < 1 || points > MAX_FEEDBACK_POINTS) continue;
    if (Number.isNaN(at.getTime())) continue;

    entries.push({ fromId, points, text, at: at.toISOString() });
    if (entries.length >= MAX_FEEDBACK_ENTRIES) break;
  }

  return entries;
}
