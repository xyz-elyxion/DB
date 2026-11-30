import test from "node:test";
import assert from "node:assert/strict";
import { takeBackPrivateReply } from "../src/lib/previewreply.js";

function interactionFor({ ephemeral = true, replied = true, deferred = false, fails = false } = {}) {
  const seen = { deleted: 0 };
  return {
    interaction: {
      ephemeral,
      replied,
      deferred,
      async deleteReply() {
        seen.deleted += 1;
        if (fails) throw new Error("Unknown Message");
      },
    },
    seen,
  };
}

test("a private reply in the preview is taken back", async () => {
  const { interaction, seen } = interactionFor();

  assert.equal(await takeBackPrivateReply(interaction), true);
  assert.equal(seen.deleted, 1);
});

test("a private reply that was deferred first is taken back too", async () => {
  const { interaction, seen } = interactionFor({ replied: false, deferred: true });

  assert.equal(await takeBackPrivateReply(interaction), true);
  assert.equal(seen.deleted, 1);
});

test("a public reply is left where it was asked for", async () => {
  const { interaction, seen } = interactionFor({ ephemeral: false });

  assert.equal(await takeBackPrivateReply(interaction), false);
  assert.equal(seen.deleted, 0);
});

test("an interaction that never replied has nothing to take back", async () => {
  const { interaction, seen } = interactionFor({ replied: false, deferred: false });

  assert.equal(await takeBackPrivateReply(interaction), false);
  assert.equal(seen.deleted, 0);
});

test("a failed delete is not an error the command has to handle", async () => {
  const { interaction, seen } = interactionFor({ fails: true });

  assert.equal(await takeBackPrivateReply(interaction), false);
  assert.equal(seen.deleted, 1);
});

test("a missing interaction is ignored", async () => {
  assert.equal(await takeBackPrivateReply(undefined), false);
});
