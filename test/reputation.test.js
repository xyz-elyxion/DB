import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  MAX_REPUTATION,
  normalizeReputation,
  parseReputation,
} from "../src/lib/reputation.js";
import { createUserStore } from "../src/lib/users.js";

const FIELDS = {
  firstName: "Ada",
  lastName: "Lovelace",
  email: "ada@example.com",
  username: "ada.l",
  dateOfBirth: "1990-12-10",
  class: "10A",
  gender: "Female",
  roles: "Student",
};

test("reputation reads as a whole number, however it was saved", () => {
  assert.equal(normalizeReputation(undefined), 0);
  assert.equal(normalizeReputation(4), 4);
  assert.equal(normalizeReputation("7"), 7);
  assert.equal(normalizeReputation({ score: 6 }), 6, "older saves held an object");
  assert.equal(normalizeReputation({ score: "x" }), 0);
});

test("points typed into a command have to be a whole number in range", () => {
  assert.equal(parseReputation(undefined), 0);
  assert.equal(parseReputation("5"), 5);
  assert.equal(parseReputation(0), 0);
  assert.throws(() => parseReputation("two"), /whole number/);
  assert.throws(() => parseReputation(1.5), /whole number/);
  assert.throws(() => parseReputation(-1), /between 0 and/);
  assert.throws(() => parseReputation(MAX_REPUTATION + 1), /between 0 and/);
});

test("reputation is a field on the record, changed like the rest of it", () => {
  const users = createUserStore({ guildId: "g1" });
  const ada = users.create({ guildId: "g1", userId: "u2", ...FIELDS, reputation: 3 });
  assert.equal(ada.reputation, 3, "staff can start a record with points");

  const { record, changed } = users.update({ guildId: "g1", recordId: ada.id, reputation: 9 });
  assert.deepEqual(changed, ["reputation"]);
  assert.equal(record.reputation, 9);
  assert.equal(users.get("g1", "u2").reputation, 9);

  users.update({ guildId: "g1", recordId: ada.id, reputation: 0 });
  assert.equal(users.get("g1", "u2").reputation, 0, "zero clears the points");
});

test("records start at zero and the points survive a restart", () => {
  const folder = mkdtempSync(join(tmpdir(), "rep-"));
  const file = join(folder, "users.json");

  try {
    const users = createUserStore({ file, guildId: "g1" });
    const ada = users.create({ guildId: "g1", userId: "u2", ...FIELDS });
    assert.equal(ada.reputation, 0);

    users.update({ guildId: "g1", recordId: ada.id, reputation: 12 });

    const again = createUserStore({ file, guildId: "g1" });
    assert.equal(again.get("g1", "u2").reputation, 12);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test("member feedback adds points and keeps the note on the record", () => {
  const users = createUserStore({ guildId: "g1" });
  const ada = users.create({ guildId: "g1", userId: "u2", ...FIELDS });

  const { record, entry } = users.giveReputation({
    guildId: "g1",
    recordId: ada.id,
    fromId: "u3",
    amount: 2,
    feedback: "  Helped me with   the homework ",
  });

  assert.equal(entry.points, 2);
  assert.equal(entry.text, "Helped me with the homework");
  assert.equal(record.reputation, 2);
  assert.equal(users.get("g1", "u2").feedback[0].fromId, "u3");
});

test("feedback gives one point unless another amount is asked for", () => {
  const users = createUserStore({ guildId: "g1" });
  const ada = users.create({ guildId: "g1", userId: "u2", ...FIELDS });

  const { record } = users.giveReputation({
    guildId: "g1",
    recordId: ada.id,
    fromId: "u3",
    feedback: "Thanks!",
  });

  assert.equal(record.reputation, 1);
});

test("one member can praise another once a day", () => {
  const users = createUserStore({ guildId: "g1" });
  const ada = users.create({ guildId: "g1", userId: "u2", ...FIELDS });
  const grace = users.create({
    guildId: "g1",
    userId: "u3",
    ...FIELDS,
    email: "grace@example.com",
    username: "grace.h",
  });

  users.giveReputation({
    guildId: "g1",
    recordId: ada.id,
    fromId: "u3",
    feedback: "Great help",
    now: new Date("2026-01-01T10:00:00Z"),
  });

  assert.throws(
    () =>
      users.giveReputation({
        guildId: "g1",
        recordId: ada.id,
        fromId: "u3",
        feedback: "Again",
        now: new Date("2026-01-02T09:00:00Z"),
      }),
    /already gave/,
    "the same member can't farm points in a day",
  );

  // Somebody else can still praise them, and Ada can't praise herself.
  users.giveReputation({
    guildId: "g1",
    recordId: ada.id,
    fromId: "u4",
    feedback: "Kind too",
    now: new Date("2026-01-02T09:00:00Z"),
  });
  assert.throws(
    () =>
      users.giveReputation({
        guildId: "g1",
        recordId: ada.id,
        fromId: "u2",
        feedback: "Me",
        now: new Date("2026-01-02T09:00:00Z"),
      }),
    /yourself/,
  );

  // A day after the first note the cooldown is over.
  const { record } = users.giveReputation({
    guildId: "g1",
    recordId: ada.id,
    fromId: "u3",
    feedback: "The next day",
    now: new Date("2026-01-02T10:01:00Z"),
  });
  assert.equal(record.reputation, 3);
  assert.equal(record.feedback.length, 3, "every note is kept, newest first");
  assert.equal(grace.reputation, 0);
});

test("feedback and its points survive a restart", () => {
  const folder = mkdtempSync(join(tmpdir(), "rep-"));
  const file = join(folder, "users.json");

  try {
    const users = createUserStore({ file, guildId: "g1" });
    const ada = users.create({ guildId: "g1", userId: "u2", ...FIELDS });
    users.giveReputation({
      guildId: "g1",
      recordId: ada.id,
      fromId: "u3",
      amount: 3,
      feedback: "Helped at the science fair",
    });

    const again = createUserStore({ file, guildId: "g1" });
    const record = again.get("g1", "u2");
    assert.equal(record.reputation, 3);
    assert.equal(record.feedback[0].text, "Helped at the science fair");
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test("old saves load their score, and records with none read zero", () => {
  const folder = mkdtempSync(join(tmpdir(), "rep-"));
  const file = join(folder, "users.json");
  writeFileSync(
    file,
    JSON.stringify({
      guilds: {
        g1: {
          users: {
            u2: {
              id: "u2",
              userId: "u2",
              firstName: "Ada",
              lastName: "Lovelace",
              email: "ada@example.com",
              username: "ada.l",
              class: "10A",
              gender: "Female",
              roles: [],
              reputation: { score: 5, entries: [], givers: {} },
            },
            u3: {
              id: "u3",
              userId: "u3",
              firstName: "Grace",
              lastName: "Hopper",
              email: "grace@example.com",
              username: "grace.h",
              class: "11B",
              gender: "Female",
              roles: [],
            },
          },
        },
      },
    }),
  );

  try {
    const users = createUserStore({ file, guildId: "g1" });
    assert.equal(users.get("g1", "u2").reputation, 5);
    assert.equal(users.get("g1", "u3").reputation, 0);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
