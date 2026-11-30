import test from "node:test";
import assert from "node:assert/strict";
import { REP_COMMANDS, runRepCommand } from "../src/lib/repcommands.js";
import { createDbChangeStore } from "../src/lib/dbchanges.js";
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

function interactionFor({ commandName = "give-reputation", options = {}, userId = "u2" } = {}) {
  const replies = [];
  const guild = { id: "g1", name: "Main" };

  return {
    commandName,
    guild,
    guildId: guild.id,
    user: { id: userId, username: "Giver" },
    member: { id: userId, permissions: { has: () => true } },
    options: {
      getString(name, required) {
        const value = options[name] ?? null;
        if (required && value === null) throw new Error(`missing ${name}`);
        return value;
      },
      getInteger(name) {
        return options[name] ?? null;
      },
    },
    async reply(payload) {
      replies.push(payload);
    },
    replies,
  };
}

function storeWithAda() {
  const users = createUserStore({ guildId: "g1" });
  const record = users.create({ guildId: "g1", ...FIELDS });
  return { users, record };
}

const ada = (users) => users.findByUsername("g1", "ada.l");

test("/give-reputation is a valid, member-usable command", () => {
  assert.deepEqual(
    REP_COMMANDS.map((command) => command.name),
    ["give-reputation"],
  );

  const json = REP_COMMANDS[0].toJSON();
  assert.match(json.name, /^[-_\p{L}\p{N}]{1,32}$/u);
  assert.ok(json.description.length <= 100);
  assert.equal(
    json.default_member_permissions,
    undefined,
    "any member can give reputation, not just managers",
  );

  const options = Object.fromEntries((json.options ?? []).map((option) => [option.name, option]));
  assert.deepEqual(Object.keys(options).sort(), ["amount", "feedback", "username"]);
  assert.equal(options.username.required, true, "records are looked up by username");
  assert.equal(options.member, undefined, "records aren't linked to Discord members");
  assert.equal(options.feedback.required, true, "feedback is the point of the command");
  assert.equal(options.amount.min_value, 1);
  assert.equal(options.amount.max_value, 10);

  for (const option of json.options ?? []) {
    assert.ok(option.description.length <= 100);
  }
});

test("a member gives points with feedback and the praise is public", async () => {
  const { users, record } = storeWithAda();

  const interaction = interactionFor({
    options: {
      username: "ADA.L",
      feedback: "Explained the homework really clearly",
      amount: 3,
    },
  });
  assert.equal(await runRepCommand(interaction, { users, guild: interaction.guild }), true);

  const saved = ada(users);
  assert.equal(saved.reputation, 3);
  assert.equal(saved.feedback[0].fromId, "u2");
  assert.equal(saved.feedback[0].text, "Explained the homework really clearly");
  assert.equal(saved.id, record.id);

  const reply = interaction.replies[0];
  assert.equal(reply.flags, undefined, "public, so the praise is visible");
  assert.match(reply.content, /\*\*Ada Lovelace\*\*/);
  assert.match(reply.content, /\+3/);

  const embed = reply.embeds[0].toJSON();
  const fields = Object.fromEntries(embed.fields.map((field) => [field.name, field.value]));
  assert.equal(fields.Feedback, "Explained the homework really clearly");
  assert.equal(fields["Their reputation"], "3 ⭐");
});

test("the amount is optional and defaults to one point", async () => {
  const { users } = storeWithAda();

  await runRepCommand(
    interactionFor({ options: { username: "ada.l", feedback: "Thank you" } }),
    { users, guild: { id: "g1" } },
  );

  assert.equal(ada(users).reputation, 1);
});

test("feedback needs a record and only one note per day", async () => {
  const { users } = storeWithAda();

  const missing = interactionFor({
    options: { username: "nobody", feedback: "Nice" },
  });
  await runRepCommand(missing, { users, guild: { id: "g1" } });
  assert.match(missing.replies[0].content, /No record with the username \*\*nobody\*\*/);
  assert.equal(missing.replies[0].flags, 64, "mistakes are private");

  const first = interactionFor({ options: { username: "ada.l", feedback: "One" } });
  await runRepCommand(first, { users, guild: { id: "g1" } });
  const again = interactionFor({ options: { username: "ada.l", feedback: "Two" } });
  await runRepCommand(again, { users, guild: { id: "g1" } });
  assert.match(again.replies[0].content, /already gave/);
  assert.equal(ada(users).reputation, 1, "the second note adds nothing");
});

test("giving reputation refreshes the record's forum post", async () => {
  const { users } = storeWithAda();
  const synced = [];
  const forum = {
    async sync(record) {
      synced.push(record.username);
      return "t1";
    },
  };

  const interaction = interactionFor({ options: { username: "ada.l", feedback: "Nice" } });
  await runRepCommand(interaction, { users, guild: { id: "g1" }, forum });

  assert.deepEqual(synced, ["ada.l"], "the forum post is edited after the points change");
  assert.equal(ada(users).forumThreadId, "t1", "the post id is remembered on the record");
  assert.match(interaction.replies[0].content, /forum post is up to date/);
});

test("reputation given is recorded for the daily summary", async () => {
  const { users } = storeWithAda();
  const changes = createDbChangeStore({ guildId: "g1" });

  await runRepCommand(
    interactionFor({ options: { username: "ada.l", feedback: "Great help", amount: 2 } }),
    { users, guild: { id: "g1" }, changes },
  );

  const entries = changes.since("g1");
  assert.equal(entries.length, 1);
  assert.equal(entries[0].action, "reputation");
  assert.equal(entries[0].by, "u2");
  assert.equal(entries[0].points, 2);
  assert.equal(entries[0].note, "Great help");
  assert.equal(entries[0].name, "Ada Lovelace");
});

test("commands that aren't reputation commands are left alone", async () => {
  const { users } = storeWithAda();
  const interaction = interactionFor({ commandName: "rank" });

  assert.equal(await runRepCommand(interaction, { users, guild: { id: "g1" } }), false);
  assert.equal(interaction.replies.length, 0);
});
