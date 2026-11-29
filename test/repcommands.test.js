import test from "node:test";
import assert from "node:assert/strict";
import { REP_COMMANDS, runRepCommand } from "../src/lib/repcommands.js";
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
      getUser(name, required) {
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
  const record = users.create({ guildId: "g1", userId: "u1", ...FIELDS });
  return { users, record };
}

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
  assert.deepEqual(Object.keys(options).sort(), ["amount", "feedback", "member"]);
  assert.equal(options.member.required, true);
  assert.equal(options.feedback.required, true, "feedback is the point of the command");
  assert.equal(options.amount.min_value, 1);
  assert.equal(options.amount.max_value, 10);

  for (const option of json.options ?? []) {
    assert.ok(option.description.length <= 100);
  }
});

test("a member gives points with feedback and the praise is public", async () => {
  const { users } = storeWithAda();

  const interaction = interactionFor({
    options: {
      member: { id: "u1", bot: false },
      feedback: "Explained the homework really clearly",
      amount: 3,
    },
  });
  assert.equal(await runRepCommand(interaction, { users, guild: interaction.guild }), true);

  const record = users.get("g1", "u1");
  assert.equal(record.reputation, 3);
  assert.equal(record.feedback[0].fromId, "u2");
  assert.equal(record.feedback[0].text, "Explained the homework really clearly");

  const reply = interaction.replies[0];
  assert.equal(reply.flags, undefined, "public, so the member sees the praise");
  assert.match(reply.content, /<@u1>/);
  assert.match(reply.content, /\+3/);
  const embed = reply.embeds[0].toJSON();
  const fields = Object.fromEntries(embed.fields.map((field) => [field.name, field.value]));
  assert.equal(fields.Feedback, "Explained the homework really clearly");
  assert.equal(fields["Their reputation"], "3 ⭐");
});

test("the amount is optional and defaults to one point", async () => {
  const { users } = storeWithAda();

  await runRepCommand(
    interactionFor({ options: { member: { id: "u1" }, feedback: "Thank you" } }),
    { users, guild: { id: "g1" } },
  );

  assert.equal(users.get("g1", "u1").reputation, 1);
});

test("feedback needs a record, a real person and a fresh day", async () => {
  const { users } = storeWithAda();

  const missing = interactionFor({
    options: { member: { id: "u9" }, feedback: "Nice" },
  });
  await runRepCommand(missing, { users, guild: { id: "g1" } });
  assert.match(missing.replies[0].content, /doesn't have a record/);
  assert.equal(missing.replies[0].flags, 64, "mistakes are private");

  const self = interactionFor({
    userId: "u1",
    options: { member: { id: "u1" }, feedback: "Me" },
  });
  await runRepCommand(self, { users, guild: { id: "g1" } });
  assert.match(self.replies[0].content, /yourself/);

  const bot = interactionFor({
    options: { member: { id: "u1", bot: true }, feedback: "Beep" },
  });
  await runRepCommand(bot, { users, guild: { id: "g1" } });
  assert.match(bot.replies[0].content, /Bots don't collect reputation/);

  const first = interactionFor({ options: { member: { id: "u1" }, feedback: "One" } });
  await runRepCommand(first, { users, guild: { id: "g1" } });
  const again = interactionFor({ options: { member: { id: "u1" }, feedback: "Two" } });
  await runRepCommand(again, { users, guild: { id: "g1" } });
  assert.match(again.replies[0].content, /already gave/);
  assert.equal(users.get("g1", "u1").reputation, 1, "the second note adds nothing");
});

test("commands that aren't reputation commands are left alone", async () => {
  const { users } = storeWithAda();
  const interaction = interactionFor({ commandName: "rank" });

  assert.equal(await runRepCommand(interaction, { users, guild: { id: "g1" } }), false);
  assert.equal(interaction.replies.length, 0);
});
