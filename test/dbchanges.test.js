import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createDbChangeStore,
  dayKey,
  digestDayLabel,
  formatChangeValue,
  formatDigest,
} from "../src/lib/dbchanges.js";

const ADA = { id: "student-1", firstName: "Ada", lastName: "Lovelace", username: "ada.l" };
const AT = new Date(2026, 10, 29, 19, 0, 0);

test("changes are logged with who, what and which fields moved", () => {
  const changes = createDbChangeStore({ guildId: "g1" });

  changes.log({ action: "create", record: ADA, by: "mod", now: AT });
  changes.log({
    action: "update",
    record: { ...ADA, class: "11B" },
    by: "mod",
    fields: [
      { field: "class", from: "10A", to: "11B" },
      { field: "roles", from: ["Student"], to: [] },
    ],
    now: AT,
  });
  changes.log({ action: "delete", record: ADA, by: "mod", now: AT });
  changes.log({ action: "reputation", record: ADA, by: "u2", points: 3, note: "Helped me", now: AT });

  assert.equal(changes.count("g1"), 4);

  const entries = changes.since("g1");
  assert.deepEqual(
    entries.map((entry) => entry.action),
    ["create", "update", "delete", "reputation"],
  );
  assert.equal(entries[0].name, "Ada Lovelace");
  assert.equal(entries[0].username, "ada.l");
  assert.equal(entries[0].by, "mod");
  assert.deepEqual(entries[1].fields, [
    { field: "class", from: "10A", to: "11B" },
    { field: "roles", from: ["Student"], to: [] },
  ]);
  assert.equal(entries[3].points, 3);
  assert.equal(entries[3].note, "Helped me");

  assert.equal(changes.since("g1", new Date(AT.getTime() + 1000)).length, 0);
  assert.throws(() => changes.log({ action: "renamed" }), /Unknown change action/);
});

test("the digest settings and log survive a restart", () => {
  const folder = mkdtempSync(join(tmpdir(), "dbchanges-"));
  const file = join(folder, "db-changes.json");

  try {
    const changes = createDbChangeStore({ file, guildId: "g1" });
    assert.deepEqual(changes.settings("g1"), {
      guildId: "g1",
      channelId: null,
      hour: 18,
      lastAnnouncedAt: null,
      lastAnnouncedDay: null,
    });
    assert.deepEqual(changes.announced(), []);

    changes.configure({ guildId: "g1", channelId: "db-updates", hour: 7 });
    changes.log({ action: "create", record: ADA, by: "mod", now: AT });
    changes.markAnnounced("g1", AT);

    const again = createDbChangeStore({ file, guildId: "g1" });
    assert.equal(again.settings("g1").channelId, "db-updates");
    assert.equal(again.settings("g1").hour, 7);
    assert.equal(again.settings("g1").lastAnnouncedAt, AT.toISOString());
    assert.equal(again.settings("g1").lastAnnouncedDay, dayKey(AT));
    assert.equal(again.count("g1"), 1);
    assert.deepEqual(
      again.announced().map((settings) => settings.channelId),
      ["db-updates"],
    );
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test("a new channel keeps the hour, and bad hours or no channel are refused", () => {
  const changes = createDbChangeStore({ guildId: "g1" });

  changes.configure({ guildId: "g1", channelId: "one", hour: 6 });
  const moved = changes.configure({ guildId: "g1", channelId: "two" });
  assert.equal(moved.channelId, "two");
  assert.equal(moved.hour, 6, "the hour stays unless a new one is given");

  assert.equal(changes.configure({ guildId: "g1", channelId: "two", hour: 42 }).hour, 6);
  assert.throws(() => changes.configure({ guildId: "g1" }), /Pick the channel/);
  assert.throws(() => changes.configure({ guildId: "g1", channelId: "  " }), /Pick the channel/);
});

test("changes older than the keep window are dropped", () => {
  const changes = createDbChangeStore({ guildId: "g1", keepMs: 1000 });

  changes.log({ action: "create", record: ADA, by: "mod", now: AT });
  changes.log({
    action: "delete",
    record: ADA,
    by: "mod",
    now: new Date(AT.getTime() + 2000),
  });

  const entries = changes.since("g1");
  assert.equal(entries.length, 1);
  assert.equal(entries[0].action, "delete");
});

test("the summary says what happened, with old and new values", () => {
  const entries = [
    { at: AT.toISOString(), action: "create", name: "Ada Lovelace", username: "ada.l", by: "mod" },
    {
      at: AT.toISOString(),
      action: "update",
      name: "Grace Hopper",
      username: "grace.h",
      by: "mod",
      fields: [
        { field: "class", from: "11B", to: "12A" },
        { field: "roles", from: ["Student"], to: [] },
      ],
    },
    { at: AT.toISOString(), action: "delete", name: "Old Record", username: "old.record", by: "mod" },
    {
      at: AT.toISOString(),
      action: "reputation",
      name: "Ada Lovelace",
      username: "ada.l",
      by: "u2",
      points: 3,
      note: "Helped with the homework",
    },
  ];

  const text = formatDigest(entries, { now: AT });
  assert.match(text, /Database changes — 29 November 2026/);
  assert.match(text, /\*\*1\*\* added · \*\*1\*\* edited · \*\*1\*\* deleted · \*\*1\*\* reputation/);
  assert.match(text, /\*\*Added\*\*\n• \*\*Ada Lovelace\*\* \(`ada\.l`\) — by <@mod>/);
  assert.match(text, /Class: 11B → 12A; Roles: Student → —/);
  assert.match(text, /\*\*Deleted\*\*\n• \*\*Old Record\*\*/);
  assert.match(text, /\*\*\+3\*\* reputation from <@u2>: “Helped with the homework”/);
});

test("a quiet day still gets a summary, and a busy one is shortened", () => {
  const quiet = formatDigest([], { now: AT });
  assert.match(quiet, /Database changes — 29 November 2026/);
  assert.match(quiet, /No changes were made to the database\./);

  const busy = Array.from({ length: 20 }, (_, index) => ({
    at: AT.toISOString(),
    action: "create",
    name: `Student ${index}`,
    username: `student.${index}`,
    by: "mod",
  }));
  const text = formatDigest(busy, { now: AT });
  assert.match(text, /…and \*\*8\*\* more\./);
  assert.ok(text.length <= 1900);
});

test("values read cleanly in the summary", () => {
  assert.equal(formatChangeValue(null), "—");
  assert.equal(formatChangeValue([]), "—");
  assert.equal(formatChangeValue(["Student", "Prefect"]), "Student, Prefect");
  assert.equal(formatChangeValue(" 10A "), "10A");
  assert.equal(digestDayLabel(new Date(2026, 0, 3)), "3 January 2026");
  assert.equal(dayKey(new Date(2026, 0, 3, 23, 59)), "2026-01-03");
});
