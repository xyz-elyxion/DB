import { UserError } from "./errors.js";

export const MAX_MASS_RECORDS = 100;

const SEPARATORS = ["|", "\t", ";"];
/** Old lines that still begin with a member mention, id or dash. */
const MEMBER_PREFIX = /^(?:<@!?\d{16,20}>|\d{16,20}|-)$/;

function splitFields(line) {
  for (const separator of SEPARATORS) {
    if (line.includes(separator)) return line.split(separator).map((part) => part.trim());
  }
  return null;
}

/** An email column in an older line, before the email followed the username. */
const looksLikeEmail = (value) => String(value ?? "").includes("@");

/**
 * One record per line:
 *
 *   first name | last name | username | date of birth | class | gender | roles
 *
 * The email is not a column: it is always `username@schools.vic.edu.au`.
 * Blank lines and lines starting with # or // are ignored, so a pasted sheet
 * can keep its header commented out. Bad lines are reported, not fatal.
 *
 * Older lines still work: a leading member column (`<@id>`, a user ID or `-`)
 * is ignored, and so is an email column before the username. Records aren't
 * tied to Discord members, so neither column is needed.
 */
export function parseMassRecords(text) {
  const records = [];
  const problems = [];

  String(text ?? "")
    .split(/\r?\n/)
    .forEach((raw, index) => {
      const line = raw.trim();
      if (!line || line.startsWith("#") || line.startsWith("//")) return;

      const lineNumber = index + 1;
      try {
        const parts = splitFields(line);
        if (!parts) {
          throw new UserError("separate the fields with |, a tab or ;");
        }

        const hasMember = MEMBER_PREFIX.test(parts[0] ?? "");
        const columns = hasMember ? parts.slice(1) : parts;
        const hasEmail = columns.length >= 7 && looksLikeEmail(columns[2]);

        const minimum = hasEmail ? 7 : 6;
        const maximum = hasEmail ? 8 : 7;
        const expected = `${minimum} or ${maximum}`;

        if (columns.length < minimum) {
          throw new UserError(`expected ${expected} fields, found ${columns.length}`);
        }
        if (columns.length > maximum) {
          throw new UserError(
            `expected ${expected} fields, found ${columns.length} — put every role in one comma-separated field`,
          );
        }

        const [firstName, lastName] = columns;
        const username = hasEmail ? columns[3] : columns[2];
        const dateOfBirth = hasEmail ? columns[4] : columns[3];
        const className = hasEmail ? columns[5] : columns[4];
        const gender = hasEmail ? columns[6] : columns[5];
        const roles = (hasEmail ? columns[7] : columns[6]) ?? "";

        records.push({
          line: lineNumber,
          firstName,
          lastName,
          username,
          dateOfBirth,
          class: className,
          gender,
          roles,
        });
      } catch (error) {
        problems.push({
          line: lineNumber,
          text: line.length > 120 ? `${line.slice(0, 119)}…` : line,
          reason: error instanceof UserError ? error.message : String(error?.message ?? error),
        });
      }
    });

  return { records, problems };
}

/**
 * Add every valid line as its own record. A line that fails (bad username,
 * taken username) is reported and does not stop the rest.
 */
export function addMassRecords({ users, guildId, text, createdBy = null } = {}) {
  if (!users) throw new UserError("The user database isn't running.");

  const { records, problems } = parseMassRecords(text);
  if (records.length === 0 && problems.length === 0) {
    throw new UserError(
      "There was nothing to add — paste one record per line: " +
        "first name | last name | username | date of birth | class | gender | roles",
    );
  }
  if (records.length > MAX_MASS_RECORDS) {
    throw new UserError(
      `That's ${records.length} records — add at most ${MAX_MASS_RECORDS} at a time, then run it again.`,
    );
  }

  const added = [];
  for (const { line, ...fields } of records) {
    try {
      added.push(users.create({ guildId, createdBy, ...fields }));
    } catch (error) {
      problems.push({
        line,
        text: `${fields.firstName} ${fields.lastName}`.trim(),
        reason: error instanceof UserError ? error.message : String(error?.message ?? error),
      });
    }
  }

  problems.sort((a, b) => a.line - b.line);
  return { added, problems };
}
