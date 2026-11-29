import test from "node:test";
import assert from "node:assert/strict";
import { createDbChangeStore } from "../src/lib/dbchanges.js";
import { createDailyDigest } from "../src/lib/dbdigest.js";

const ADA = { id: "student-1", firstName: "Ada", lastName: "Lovelace", username: "ada.l" };

function fakeDiscord({ channel = true } = {}) {
  const sent = [];
  const channels = new Map();
  if (channel) {
    channels.set("db-updates", {
      id: "db-updates",
      async send(payload) {
        sent.push(payload);
      },
    });
  }

  const guild = {
    id: "g1",
    channels: { cache: channels, fetch: async (id) => channels.get(id) ?? null },
  };

  return {
    sent,
    client: {
      guilds: { cache: new Map([["g1", guild]]), fetch: async () => guild },
    },
  };
}

test("the summary waits for its hour, posts once, and lists the changes", async () => {
  const changes = createDbChangeStore({ guildId: "g1" });
  changes.configure({ guildId: "g1", channelId: "db-updates", hour: 18 });
  changes.log({ guildId: "g1", action: "create", record: ADA, by: "mod", now: new Date(2026, 10, 29, 9) });

  const { client, sent } = fakeDiscord();
  const digest = createDailyDigest({ changes, client });

  assert.equal(await digest.runOnce(new Date(2026, 10, 29, 17, 30)), 0);
  assert.equal(sent.length, 0, "nothing before the chosen hour");

  assert.equal(await digest.runOnce(new Date(2026, 10, 29, 18, 5)), 1);
  assert.equal(sent.length, 1);
  assert.match(sent[0].content, /Database changes — 29 November 2026/);
  assert.match(sent[0].content, /Ada Lovelace/);
  assert.deepEqual(sent[0].allowedMentions, { parse: [] }, "a daily list never pings anyone");

  assert.equal(await digest.runOnce(new Date(2026, 10, 29, 20, 0)), 0);
  assert.equal(sent.length, 1, "a restart on the same day doesn't post twice");
});

test("a day with no changes still posts a short summary", async () => {
  const changes = createDbChangeStore({ guildId: "g1" });
  changes.configure({ guildId: "g1", channelId: "db-updates", hour: 8 });

  const { client, sent } = fakeDiscord();
  const digest = createDailyDigest({ changes, client });

  assert.equal(await digest.runOnce(new Date(2026, 10, 30, 8, 0)), 1);
  assert.match(sent[0].content, /No changes were made to the database\./);
});

test("changes made while the bot was offline are all in the next summary", async () => {
  const changes = createDbChangeStore({ guildId: "g1" });
  changes.configure({ guildId: "g1", channelId: "db-updates", hour: 9 });
  changes.markAnnounced("g1", new Date(2026, 10, 25, 9, 0));
  changes.log({
    guildId: "g1",
    action: "create",
    record: ADA,
    by: "mod",
    now: new Date(2026, 10, 26, 11, 0),
  });

  const { client, sent } = fakeDiscord();
  const digest = createDailyDigest({ changes, client });

  assert.equal(await digest.runOnce(new Date(2026, 10, 29, 9, 1)), 1);
  assert.match(sent[0].content, /Ada Lovelace/, "the missed change is included");

  assert.equal(changes.settings("g1").lastAnnouncedDay, "2026-11-29");
  assert.equal(changes.settings("g1").lastAnnouncedAt, new Date(2026, 10, 29, 9, 1).toISOString());
});

test("a missing channel is reported once and retried later", async () => {
  const changes = createDbChangeStore({ guildId: "g1" });
  changes.configure({ guildId: "g1", channelId: "db-updates", hour: 8 });

  const warnings = [];
  const { client } = fakeDiscord({ channel: false });
  const digest = createDailyDigest({
    changes,
    client,
    log: { warn: (message) => warnings.push(message), error: () => {} },
  });

  assert.equal(await digest.runOnce(new Date(2026, 10, 30, 8, 0)), 0);
  assert.equal(await digest.runOnce(new Date(2026, 10, 30, 8, 1)), 0);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /database summary channel/);
  assert.equal(
    changes.settings("g1").lastAnnouncedDay,
    null,
    "nothing is marked as announced when it couldn't post",
  );
});
