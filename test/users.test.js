import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  ageFromDateOfBirth,
  createUserStore,
  normalizeProfile,
  parseDateOfBirth,
  parseRoles,
} from "../src/lib/users.js";

const FIELDS = {
  firstName: "Ada",
  lastName: "Lovelace",
  email: "Ada@Example.com",
  username: "ada.l",
  dateOfBirth: "10/12/1990",
  class: "10A",
  gender: "Female",
  roles: "Student, Prefect, student",
};

test("dates of birth can be ISO or day-first", () => {
  assert.equal(parseDateOfBirth("2005-04-12"), "2005-04-12");
  assert.equal(parseDateOfBirth("12/04/2005"), "2005-04-12");
  assert.equal(parseDateOfBirth("12-04-2005"), "2005-04-12");
  assert.equal(parseDateOfBirth("31/02/2000"), null);
  assert.equal(parseDateOfBirth("2999-01-01"), null);
  assert.equal(parseDateOfBirth("2005-13-01"), null);
  assert.equal(parseDateOfBirth("not a date"), null);
});

test("age is counted in whole years", () => {
  const now = new Date("2026-11-25T12:00:00Z");
  assert.equal(ageFromDateOfBirth("2005-11-25", { now }), 21);
  assert.equal(ageFromDateOfBirth("2005-11-26", { now }), 20);
  assert.equal(ageFromDateOfBirth("nope"), null);
});

test("roles are split, trimmed and de-duplicated", () => {
  assert.deepEqual(parseRoles("Student, Prefect , student"), ["Student", "Prefect"]);
  assert.deepEqual(parseRoles(""), []);
  assert.throws(() => parseRoles("x".repeat(33)), /32 characters or fewer/);
  assert.throws(
    () => parseRoles(Array.from({ length: 11 }, (_, index) => `role${index}`).join(",")),
    /at most 10/,
  );
});

test("a profile is tidied and validated", () => {
  const profile = normalizeProfile(FIELDS);
  assert.equal(profile.email, "ada@example.com");
  assert.equal(profile.dateOfBirth, "1990-12-10");
  assert.deepEqual(profile.roles, ["Student", "Prefect"]);

  assert.throws(() => normalizeProfile({ ...FIELDS, email: "nope" }), /email/i);
  assert.throws(() => normalizeProfile({ ...FIELDS, username: "no spaces" }), /Username/);
  assert.throws(() => normalizeProfile({ ...FIELDS, dateOfBirth: "2999-01-01" }), /past/);
  assert.throws(() => normalizeProfile({ ...FIELDS, firstName: "   " }), /First name is required/);
  assert.throws(() => normalizeProfile({ ...FIELDS, gender: "" }), /Gender is required/);
});

test("the birthday is optional", () => {
  const profile = normalizeProfile({ ...FIELDS, dateOfBirth: "" });
  assert.equal(profile.dateOfBirth, null);

  const store = createUserStore();
  const record = store.create({ guildId: "g1", ...FIELDS, dateOfBirth: "" });
  assert.equal(record.dateOfBirth, null);
  assert.throws(() => normalizeProfile({ ...FIELDS, dateOfBirth: "nope" }), /real date/);
});

test("creating, finding and persisting records", () => {
  const dir = mkdtempSync(join(tmpdir(), "users-"));
  const file = join(dir, "users.json");

  try {
    const store = createUserStore({ file });
    const record = store.create({ guildId: "g1", createdBy: "mod", ...FIELDS });

    assert.equal(record.firstName, "Ada");
    assert.equal("userId" in record, false, "records have no Discord member");
    assert.ok(record.id.startsWith("student-"));
    assert.equal(store.count("g1"), 1);
    assert.equal(store.get("g1", record.id).username, "ada.l");
    assert.equal(store.findByUsername("g1", "ADA.L").id, record.id);
    assert.equal(store.findByUsername("g1", "missing"), null);

    const reloaded = createUserStore({ file });
    assert.equal(reloaded.get("g1", record.id).email, "ada@example.com");
    assert.equal(reloaded.get("g2", record.id), null, "guilds are isolated");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("records are unique by username and email", () => {
  const store = createUserStore();
  store.create({ guildId: "g1", ...FIELDS });

  assert.throws(
    () => store.create({ guildId: "g1", ...FIELDS, email: "other@example.com" }),
    /already used/,
  );
  assert.throws(
    () => store.create({ guildId: "g1", ...FIELDS, username: "another" }),
    /already registered/,
  );
});

test("a clash names the person the username or email belongs to", () => {
  const store = createUserStore();
  store.create({ guildId: "g1", ...FIELDS });

  assert.throws(
    () => store.create({ guildId: "g1", ...FIELDS, email: "other@example.com" }),
    /already used by \*\*Ada Lovelace\*\*/,
  );
  assert.throws(
    () => store.create({ guildId: "g1", ...FIELDS, username: "another" }),
    /already registered to \*\*Ada Lovelace\*\*/,
  );
});

test("updating only touches the given fields", () => {
  const store = createUserStore();
  const created = store.create({ guildId: "g1", ...FIELDS });
  const before = store.get("g1", created.id);

  const { record, changed } = store.update({
    guildId: "g1",
    recordId: created.id,
    class: "11B",
    roles: "",
  });

  assert.deepEqual(changed.sort(), ["class", "roles"]);
  assert.equal(record.class, "11B");
  assert.deepEqual(record.roles, []);
  assert.equal(record.email, before.email);
  assert.equal(record.createdAt, before.createdAt);

  assert.throws(
    () => store.update({ guildId: "g1", recordId: "nope", class: "10A" }),
    /doesn't exist/,
  );
  assert.throws(
    () => store.update({ guildId: "g1", recordId: created.id }),
    /at least one field/,
  );
});

test("every record gets its own id and can be edited and removed", () => {
  const store = createUserStore();
  const record = store.create({ guildId: "g1", ...FIELDS });

  assert.ok(record.id);
  assert.equal(store.get("g1", record.id).username, "ada.l");
  assert.equal(store.findByUsername("g1", "ada.l").id, record.id);

  const { record: updated } = store.update({
    guildId: "g1",
    recordId: record.id,
    class: "11B",
  });
  assert.equal(updated.class, "11B");
  assert.equal("userId" in updated, false);
  assert.equal(store.remove("g1", record.id).id, record.id);
  assert.equal(store.count("g1"), 0);
});

test("removing a record returns it and forgets it", () => {
  const store = createUserStore();
  const record = store.create({ guildId: "g1", ...FIELDS });

  assert.equal(store.remove("g1", record.id).id, record.id);
  assert.equal(store.get("g1", record.id), null);
  assert.equal(store.remove("g1", record.id), null);
});

test("old saves lose their member link but keep their id and points", () => {
  const dir = mkdtempSync(join(tmpdir(), "users-"));
  const file = join(dir, "users.json");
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
              reputation: { score: 5 },
            },
          },
        },
      },
    }),
  );

  try {
    const store = createUserStore({ file });
    const record = store.findByUsername("g1", "ada.l");
    assert.equal(record.id, "u2");
    assert.equal("userId" in record, false);
    assert.equal(record.reputation, 5);
    assert.equal(store.get("g1", "u2").id, "u2");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
