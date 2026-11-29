import test from "node:test";
import assert from "node:assert/strict";
import { USER_COMMANDS, runUserCommand } from "../src/lib/usercommands.js";
import { createDbChangeStore } from "../src/lib/dbchanges.js";
import { createUserStore } from "../src/lib/users.js";

const OPTIONS = {
  "first-name": "Ada",
  "last-name": "Lovelace",
  username: "ada.l",
  "date-of-birth": "1990-12-10",
  class: "10A",
  gender: "Female",
};

const FIELDS = {
  firstName: "Ada",
  lastName: "Lovelace",
  email: "ada@example.com",
  username: "ada.l",
  dateOfBirth: "1990-12-10",
  class: "10A",
  gender: "Female",
  roles: "Student, Prefect",
};

function interactionFor({ commandName, options = {}, can = true, userId = "mod" }) {
  const replies = [];
  const guild = { id: "g1", name: "Main" };

  return {
    commandName,
    guild,
    guildId: guild.id,
    user: { id: userId, username: "Moderator" },
    member: { id: userId, permissions: { has: () => can } },
    options: {
      getString(name, required) {
        const value = options[name] ?? null;
        if (required && value === null) throw new Error(`missing ${name}`);
        return value;
      },
      getBoolean(name) {
        return options[name] ?? null;
      },
      getInteger(name) {
        return options[name] ?? null;
      },
      getChannel(name) {
        return options[name] ?? null;
      },
    },
    async reply(payload) {
      replies.push(payload);
    },
    replies,
  };
}

const store = () => createUserStore({ guildId: "g1" });

test("the database has create, view, edit and delete commands", () => {
  assert.deepEqual(
    USER_COMMANDS.map((command) => command.name).sort(),
    [
      "clean-user-forum",
      "create-user",
      "database-digest",
      "delete-user",
      "edit-user",
      "mass-add-users",
      "user-info",
    ],
  );
});

test("every command payload is valid for Discord", () => {
  const NAME = /^[-_\p{L}\p{N}]{1,32}$/u;

  for (const command of USER_COMMANDS) {
    const json = command.toJSON();
    assert.match(json.name, NAME);
    assert.ok(json.description.length <= 100, `${json.name} description is too long`);

    const names = (json.options ?? []).map((option) => option.name);
    assert.equal(
      new Set(names).size,
      names.length,
      `${json.name} repeats an option name: ${names.join(", ")}`,
    );

    for (const option of json.options ?? []) {
      assert.match(option.name, NAME, `${json.name} has an invalid option name`);
      assert.ok(
        option.description.length <= 100,
        `${json.name} ${option.name} has a description that is too long`,
      );
    }
  }
});

test("records aren't tied to members or typed-in emails", () => {
  const optionNames = (command) =>
    (USER_COMMANDS.find((entry) => entry.name === command).toJSON().options ?? []).map(
      (option) => option.name,
    );

  assert.equal(optionNames("create-user").includes("member"), false);
  assert.equal(optionNames("create-user").includes("email"), false);
  assert.equal(optionNames("edit-user").includes("member"), false);
  assert.equal(optionNames("delete-user").includes("member"), false);
  assert.equal(optionNames("user-info").includes("member"), false);
});

test("/create-user needs Manage Server and stores the record", async () => {
  const users = store();

  const denied = interactionFor({ commandName: "create-user", can: false, options: OPTIONS });
  await runUserCommand(denied, { users });
  assert.match(denied.replies[0].content, /Manage Server/);
  assert.equal(users.count("g1"), 0);

  const interaction = interactionFor({
    commandName: "create-user",
    options: { ...OPTIONS, roles: "Student, Prefect" },
  });
  assert.equal(await runUserCommand(interaction, { users }), true);

  const record = users.findByUsername("g1", "ada.l");
  assert.equal(record.firstName, "Ada");
  assert.equal(record.email, "ada.l@schools.vic.edu.au", "the email follows the username");
  assert.equal("userId" in record, false, "a record has no Discord member");
  assert.equal(record.createdBy, "mod");
  assert.deepEqual(record.roles, ["Student", "Prefect"]);
  assert.match(interaction.replies[0].content, /Created \*\*Ada Lovelace\*\*/);
  assert.match(interaction.replies[0].content, /\/user-info username:ada\.l/);
  assert.equal(interaction.replies[0].flags, 64, "private by default");
});

test("/create-user explains a taken username", async () => {
  const users = store();
  users.create({ guildId: "g1", ...FIELDS });

  const interaction = interactionFor({
    commandName: "create-user",
    options: { ...OPTIONS, "first-name": "Grace", "last-name": "Hopper" },
  });
  await runUserCommand(interaction, { users });

  assert.match(interaction.replies[0].content, /username \*\*ada\.l\*\* is already used/);
});

test("/user-info shows every field", async () => {
  const users = store();
  users.create({ guildId: "g1", ...FIELDS });

  const interaction = interactionFor({
    commandName: "user-info",
    options: { username: "ADA.L" },
  });
  await runUserCommand(interaction, { users });

  const embed = interaction.replies[0].embeds[0].toJSON();
  const fields = Object.fromEntries(embed.fields.map((field) => [field.name, field.value]));

  assert.equal(embed.title, "👤 Ada Lovelace");
  assert.match(embed.description, /ada\.l/, "the database username under the title");
  assert.equal(embed.author.name, "ada.l");
  assert.equal(fields.Email, "ada@example.com");
  assert.equal(fields.Reputation, "0 ⭐", "reputation is part of the record card");
  assert.match(fields["Date of birth"], /1990-12-10/);
  assert.equal(fields.Class, "10A");
  assert.equal(fields.Gender, "Female");
  assert.equal(fields.Discord, undefined, "no Discord link on the card");
  assert.equal(fields.Roles, "`Student`, `Prefect`");
  assert.equal(interaction.replies[0].flags, 64, "private by default");
});

test("/user-info can post publicly", async () => {
  const users = store();
  users.create({ guildId: "g1", ...FIELDS });

  const interaction = interactionFor({
    commandName: "user-info",
    options: { username: "ada.l", public: true },
  });
  await runUserCommand(interaction, { users });

  assert.match(interaction.replies[0].embeds[0].toJSON().title, /Ada Lovelace/);
  assert.equal(interaction.replies[0].flags, undefined, "public when asked");
});

test("/user-info explains when there is no record", async () => {
  const users = store();

  const missing = interactionFor({
    commandName: "user-info",
    options: { username: "nobody" },
  });
  await runUserCommand(missing, { users });
  assert.match(missing.replies[0].content, /No record with the username \*\*nobody\*\*/);
});

test("reputation isn't part of /create-user; staff correct it with /edit-user", async () => {
  const json = USER_COMMANDS.find((command) => command.name === "create-user").toJSON();
  assert.equal(
    (json.options ?? []).some((option) => option.name === "reputation"),
    false,
    "new records start at zero",
  );

  const users = store();
  const created = interactionFor({
    commandName: "create-user",
    options: { ...OPTIONS, reputation: 4 },
  });
  await runUserCommand(created, { users });
  assert.equal(users.findByUsername("g1", "ada.l").reputation, 0);

  const edited = interactionFor({
    commandName: "edit-user",
    options: { "record-username": "ada.l", reputation: 6 },
  });
  await runUserCommand(edited, { users });
  assert.equal(users.findByUsername("g1", "ada.l").reputation, 6);
  assert.match(edited.replies[0].content, /Reputation/);
});

test("changing a username moves the email with it", async () => {
  const users = store();
  users.create({ guildId: "g1", ...FIELDS });

  const interaction = interactionFor({
    commandName: "edit-user",
    options: { "record-username": "ada.l", username: "ada.new" },
  });
  await runUserCommand(interaction, { users });

  const record = users.findByUsername("g1", "ada.new");
  assert.equal(record.email, "ada.new@schools.vic.edu.au");
  assert.match(interaction.replies[0].content, /Username, Email/);
});

test("/edit-user changes only the fields it is given, by record username", async () => {
  const users = store();
  users.create({ guildId: "g1", ...FIELDS });

  const interaction = interactionFor({
    commandName: "edit-user",
    options: { "record-username": "ada.l", class: "11B", "clear-roles": true },
  });
  await runUserCommand(interaction, { users });

  const record = users.findByUsername("g1", "ada.l");
  assert.equal(record.class, "11B");
  assert.equal(record.email, "ada@example.com");
  assert.deepEqual(record.roles, []);
  assert.match(interaction.replies[0].content, /Class, Roles/);

  const empty = interactionFor({
    commandName: "edit-user",
    options: { "record-username": "ada.l" },
  });
  await runUserCommand(empty, { users });
  assert.match(empty.replies[0].content, /at least one field/);

  const missing = interactionFor({
    commandName: "edit-user",
    options: { "record-username": "nobody", class: "11B" },
  });
  await runUserCommand(missing, { users });
  assert.match(missing.replies[0].content, /No record with the username \*\*nobody\*\*/);
});

test("/delete-user removes the record by username", async () => {
  const users = store();
  users.create({ guildId: "g1", ...FIELDS });

  const interaction = interactionFor({
    commandName: "delete-user",
    options: { username: "ada.l" },
  });
  await runUserCommand(interaction, { users });

  assert.equal(users.get("g1", users.findByUsername("g1", "ada.l")?.id ?? "none"), null);
  assert.equal(users.count("g1"), 0);
  assert.match(interaction.replies[0].content, /Deleted the record of \*\*Ada Lovelace\*\*/);
  assert.match(interaction.replies[0].content, /ada\.l/);

  const again = interactionFor({
    commandName: "delete-user",
    options: { username: "ada.l" },
  });
  await runUserCommand(again, { users });
  assert.match(again.replies[0].content, /No record with the username/);
});

test("a slow command acknowledges at once and fills the reply in later", async () => {
  const users = store();
  const deferred = [];
  const edits = [];

  const interaction = {
    commandName: "create-user",
    guild: { id: "g1", name: "Main" },
    guildId: "g1",
    user: { id: "mod", username: "Moderator" },
    member: { id: "mod", permissions: { has: () => true } },
    options: {
      getString: (name) => OPTIONS[name] ?? null,
      getBoolean: () => null,
      getInteger: () => null,
    },
    async deferReply(payload) {
      deferred.push(payload ?? {});
    },
    async editReply(payload) {
      edits.push(payload);
    },
    async reply() {
      throw new Error("nothing should be replied directly once deferred");
    },
  };

  assert.equal(await runUserCommand(interaction, { users }), true);
  assert.deepEqual(deferred, [{ flags: 64 }], "acknowledged privately and immediately");
  assert.equal(edits.length, 1);
  assert.match(edits[0].content, /Created \*\*Ada Lovelace\*\*/);
});

test("database changes are recorded for the daily summary", async () => {
  const users = store();
  const changes = createDbChangeStore({ guildId: "g1" });

  await runUserCommand(interactionFor({ commandName: "create-user", options: OPTIONS }), {
    users,
    changes,
  });
  await runUserCommand(
    interactionFor({
      commandName: "edit-user",
      options: { "record-username": "ada.l", class: "11B" },
    }),
    { users, changes },
  );
  await runUserCommand(
    interactionFor({ commandName: "delete-user", options: { username: "ada.l" } }),
    { users, changes },
  );

  const entries = changes.since("g1");
  assert.deepEqual(
    entries.map((entry) => entry.action),
    ["create", "update", "delete"],
  );
  assert.equal(entries[0].by, "mod");
  assert.equal(entries[0].name, "Ada Lovelace");
  assert.deepEqual(entries[1].fields, [{ field: "class", from: "10A", to: "11B" }]);
  assert.equal(entries[2].username, "ada.l");
});

test("/database-digest remembers the channel and hour", async () => {
  const users = store();
  const changes = createDbChangeStore({ guildId: "g1" });

  const interaction = interactionFor({
    commandName: "database-digest",
    options: { channel: { id: "db-updates" }, hour: 7 },
  });
  assert.equal(await runUserCommand(interaction, { users, changes }), true);

  const settings = changes.settings("g1");
  assert.equal(settings.channelId, "db-updates");
  assert.equal(settings.hour, 7);
  assert.match(interaction.replies[0].content, /<#db-updates>/);
  assert.match(interaction.replies[0].content, /07:00/);
  assert.equal(interaction.replies[0].flags, 64, "private confirmation");

  const denied = interactionFor({
    commandName: "database-digest",
    options: { channel: { id: "db-updates" } },
    can: false,
  });
  await runUserCommand(denied, { users, changes });
  assert.match(denied.replies[0].content, /Manage Server/);
});

test("commands that are not user commands are left for the other handlers", async () => {
  const interaction = interactionFor({ commandName: "rank" });
  assert.equal(await runUserCommand(interaction, { users: store() }), false);
  assert.equal(interaction.replies.length, 0);
});
