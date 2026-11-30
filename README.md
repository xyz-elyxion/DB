# Server Mirror Bot

A Discord bot that keeps a **preview server** in step with a **main server**.
It copies everything that exists when it starts, then mirrors every change as it
happens — channels, roles, permissions, emojis, server settings and messages.

The same bot is also a moderation bot and a levelling bot for the main server:
`/ban`, `/kick`, `/timeout`, `/warn`, `/purge`, `/lock` and friends, plus XP,
`/rank`, `/leaderboard`, level-up messages and role rewards. Mirroring needs no
commands — the two servers come from `.env` — but the rest is done with slash
commands, which the bot registers in the main server when it starts.

## Setup

1. **Create the application** at <https://discord.com/developers/applications> →
   *New Application* → *Bot* → *Reset Token*.
2. **Invite the bot to both servers** (source and target) with *View Channels*,
   *Manage Channels*, *Manage Roles*, *Manage Expressions* (emojis),
   *Manage Webhooks* (messages) and *Manage Server* (settings) — or just give it
   *Administrator*.
3. **Configure it**:

   ```bash
   cp .env.example .env
   ```

   ```bash
   DISCORD_TOKEN=your-bot-token
   SOURCE_GUILD_ID=123456789012345678   # the "main" server
   TARGET_GUILD_ID=987654321098765432   # the preview server
   ENABLE_MESSAGE_CONTENT=true          # mirroring messages (on by default)
   CLIENT_SECRET=                       # optional: enables #join-server
   PUBLIC_URLS=https://45tapl8dqb.apps.bot-hosting.cloud,https://limey-discord.apps.bot-hosting.cloud
   MOD_LOG_CHANNEL_ID=                  # optional: where moderation cases are posted
   CASES_FILE=data/moderation.json      # optional: where warnings are stored
   XP_MIN_PER_MESSAGE=15                # optional: levelling rates
   XP_MAX_PER_MESSAGE=25
   XP_COOLDOWN_SECONDS=60
   COUNTING_FILE=data/counting.json     # optional: counting channel state
   ```

4. **Run it**:

   ```bash
   npm install
   npm start
   ```

On startup it reconciles the two servers (creating anything missing and
updating anything that differs), prints a summary, and then mirrors changes
live. Server IDs are right-click → *Copy Server ID* with Developer Mode on.

### Mirroring messages

Messages are mirrored by default. Message text is a privileged intent, so the
Portal side has to be on:

1. Developer Portal → your app → *Bot* → *Privileged Gateway Intents* → enable
   **Message Content**.
2. Restart. If you cannot enable that intent, set
   `ENABLE_MESSAGE_CONTENT=false` and the bot mirrors only the structure.

On startup the bot prints `Message mirroring: on/off (ENABLE_MESSAGE_CONTENT=…)`
with the raw value it actually read. If that says `off` while the Portal toggle is
on, the variable isn't reaching the process: set it in your host's environment
page as well as `.env` (the file is only read from the folder the bot starts in),
then restart. Quoted values like `ENABLE_MESSAGE_CONTENT="true"` are understood,
as are `on`, `yes`, `1` and `enabled`.

New messages are reposted in the matching target channel through a `Server
mirror` webhook, so they keep the author's name, avatar, attachments and embeds.
Messages from other bots and webhook posts are copied too (a bot's embed-only
post is forwarded as the embed); only Discord's own system notes are skipped.
Edits and deletions are replayed onto the mirrored copy. Mentions are sent inert (no
pings) and messages are split at Discord's 2000-character limit. Without the
intent, the bot mirrors the server structure only.

## The preview server

The target is renamed **`<source name> Preview`** on startup, and again whenever
the source server is renamed, so nobody mistakes it for the real one.

Every channel and category there is **read-only**. The bot adds an `@everyone`
overwrite that keeps *View Channel* (and message history) but denies sending
messages, creating threads, adding reactions, speaking and requesting to speak.
The main server's own permissions are kept — only talking is taken away.
Webhook posts still work, so mirrored messages keep flowing.

### `#join-server`

The bot creates a read-only `#join-server` channel with an embed and a **Join
<source name>** button. Clicking it opens Discord's OAuth2 screen; once the
person approves, the bot adds them to the main server, kicks them out of the
preview, and shows them a "you're in" page.

To enable it:

1. Developer Portal → your app → *OAuth2* → **Redirects** → add one entry per
   domain, each ending in `/join/callback`:

   ```
   https://45tapl8dqb.apps.bot-hosting.cloud/join/callback
   https://limey-discord.apps.bot-hosting.cloud/join/callback
   ```

2. List the same domains in `.env`:

   ```bash
   PUBLIC_URLS=https://45tapl8dqb.apps.bot-hosting.cloud,https://limey-discord.apps.bot-hosting.cloud
   ```

   Each domain gets its own button in `#join-server` and its own OAuth `state`,
   so either one works for anyone. Separate them with commas or spaces — up to
   five. A single domain can also be given as `PUBLIC_URL`.
3. Developer Portal → *OAuth2* → copy the **Client Secret** into `.env` as
   `CLIENT_SECRET`.
4. Give the bot **Kick Members** in the preview server and **Create Instant
   Invite** in the main server.
5. Restart. Without `CLIENT_SECRET` the channel is not created and the bot says
   why in the console.

Every domain has to reach the bot's `SERVER_PORT` (default `3000`; plain `PORT`
is used as a fallback): the redirect listener runs inside the same process and
answers all of them. Point both
DNS/proxy hostnames at it rather than running two bots.

## Moderation

The bot registers these in the **main** server on startup (no separate script),
and they only work there — the preview is read-only and staff actions belong on
the real server:

| Command | What it does | Needs |
| --- | --- | --- |
| `/ban member [reason] [delete_days]` | Bans, optionally wiping up to 7 days of their messages | Ban Members |
| `/unban user_id [reason]` | Lifts a ban by user ID | Ban Members |
| `/kick member [reason]` | Kicks | Kick Members |
| `/timeout member duration [reason]` | Times someone out (`10m`, `2h`, `1d`, max 28d) | Moderate Members |
| `/untimeout member [reason]` | Ends a timeout early | Moderate Members |
| `/warn member reason` | Adds a warning to their record | Moderate Members |
| `/warnings member` | Lists their warnings | Moderate Members |
| `/clearwarnings member` | Deletes their warnings | Moderate Members |
| `/case id` | Shows one case | Moderate Members |
| `/purge amount [member]` | Deletes up to 100 recent messages (not older than 14 days) | Manage Messages |
| `/slowmode seconds [channel]` | Sets slowmode, `0` turns it off | Manage Channels |
| `/lock [channel] [reason]` | Stops `@everyone` talking in a channel | Manage Channels |
| `/unlock [channel] [reason]` | Undoes a lock | Manage Channels |
| `/create-invite [user_id]` | Creates a single-use invite to the **preview** server, optionally for one person only | Create Invite |
| `/remove-invite code` | Deletes an invite to the **preview** server (code or full link) | Create Invite |
| `/block-join user_id reason` | Stops someone using the preview's join button, with a reason they're shown | Moderate Members |
| `/unblock-join user_id` | Lifts that block | Moderate Members |
| `/blocked-joins` | Lists who is blocked and why | Moderate Members |

Replies are private to the moderator. Ban, kick, timeout, warn and the rest are
stored as numbered cases in `CASES_FILE` (`data/moderation.json` by default), so
warnings and case numbers survive restarts. Each case is also posted as an embed
to `MOD_LOG_CHANNEL_ID`, or to a channel named `#mod-logs` if that exists — no
log channel is required.

### `/create-invite`

Creates an invite to the **preview** server (never the main one) that stops
working after the first join, expires after 7 days, and lands people in
`#join-server` (or `#rules`/`#welcome`/the first text channel).

With `user_id`, the invite is tied to that person: if they join, it works and is
spent. If anyone else joins with it, the bot kicks them and deletes the invite.
Discord doesn't say which invite a member used, so the bot compares invite use
counts before and after each join — which is why the preview's invites have to
be readable by the bot (*Manage Server* there). Pending personal invites are
kept in `INVITES_FILE` (`data/invites.json`), so they still work after a restart.

This needs the privileged **Server Members** intent, or the bot never hears
about joins:

1. Developer Portal → your app → *Bot* → *Privileged Gateway Intents* → enable
   **Server Members**.
2. Keep `ENABLE_MEMBER_INTENTS=true` (the default) and restart.

The bot also needs **Kick Members** in the preview for the wrong-person case.

Removing an invite by hand in Discord leaves the bot's record behind, which can
turn the next unrelated join into a false kick. Use `/remove-invite <code>`
instead: it deletes the invite in the preview *and* forgets the record, so a
pending personal invite is cleaned up without that risk.

### Blocking someone from joining

`/block-join` keeps a person in the preview but stops them moving to the real
server with the `#join-server` button. The block is checked **before** the bot
adds anyone to the main server, and the person sees the reason on the page after
they approve the Discord prompt:

> You're blocked from joining Main from the preview. Reason: raiding the preview

`/unblock-join` lets them in again, and `/blocked-joins` lists every block with
its reason. Blocks are stored in `JOIN_BLOCKS_FILE` (`data/join-blocks.json`), so
restarting the bot doesn't clear them, and each block is logged as a case like
any other moderation action.

The bot checks rank before acting: it won't let you moderate yourself, the server
owner, or someone whose top role is equal to or above yours, and it says so when
its own role is too low to act.

Two permissions in the Developer Portal matter here: the invite link needs the
`applications.commands` scope (the default bot invite includes it), and the bot
needs *Moderate Members* in addition to the mirroring permissions above.

## Levels

Members earn XP for chatting in the **main** server. Every message is worth
15–25 XP at most once every 60 seconds per member; both are configurable with
`XP_MIN_PER_MESSAGE`, `XP_MAX_PER_MESSAGE` and `XP_COOLDOWN_SECONDS`. Bots,
webhook posts and DMs never earn XP, and the preview server never does either.

Level `n` needs `5n² + 50n + 100` more XP than level `n − 1`, so level 1 is 155
XP, level 2 is 375 total, level 3 is 660 total, and so on. XP, message counts,
role rewards and channel settings are stored in `LEVELS_FILE`
(`data/levels.json`), so ranks and cooldowns survive restarts.

| Command | What it does | Needs |
| --- | --- | --- |
| `/rank [member] [public]` | Level, total XP, messages and server rank — private unless `public` is set | — |
| `/leaderboard [page]` | The top 10 members by XP, 10 per page | — |
| `/level-settings` | The rates, no-XP channels, announce channel and role rewards | Manage Server |
| `/level-toggle [enabled]` | Turns XP gain on or off; levels are kept | Manage Server |
| `/level-announce [channel]` | Where level-up messages go — leave the channel empty to turn them off | Manage Server |
| `/no-xp-channel channel` | Toggles a channel between giving and not giving XP | Manage Server |
| `/level-role level [role]` | Hands out a role at that level — leave the role empty to remove the reward | Manage Server |
| `/level-rewards` | Lists every role reward | Manage Server |
| `/level-xp member amount` | Adds XP, or takes it away with a negative amount | Manage Server |
| `/set-level member level` | Puts someone at an exact level | Manage Server |
| `/reset-xp member` | Wipes someone's XP and message count | Manage Server |

When someone levels up the bot posts `🎉 @member reached **level N**!` in the
channel they were talking in — or in the announce channel, if one is set — and
pings only that member. Role rewards are additive: reaching a level gives the
role, and lower-level rewards stay put. Staff XP changes apply role rewards
immediately and are logged as cases like any other staff action. The bot needs
*Send Messages* where it announces and *Manage Roles* (with its role above the
reward roles) to hand them out.

## Counting

`/counting-setup channel:#counting` turns one channel into a group counting
game. People take turns posting the next number: after **7** comes **8**, and
nobody may post twice in a row. Every correct number gets a ✅ reaction.

A wrong number — or the same person twice in a row — gets a ❌ and a short
notice saying what the next number was, then the chain starts again at **1**.
The best number ever reached is kept, so neither a reset nor a restart loses it.
Messages that aren't a plain number are left alone, and bots and webhooks never
count.

| Command | What it does | Needs |
| --- | --- | --- |
| `/counting-setup channel` | Picks the channel and starts at 1 (switching channels starts over) | Manage Server |
| `/counting-disable` | Stops the game and keeps the record | Manage Server |
| `/counting-reset` | Starts again at 1, keeping the record | Manage Server |
| `/counting-stats` | Current number, next number, best and the last counter | — |

State lives in `COUNTING_FILE` (`data/counting.json`), so the chain survives a
restart. The bot needs *Add Reactions* and *Send Messages* in that channel, and
counting reads message text, so it only works while message mirroring is on.

## User database

`/create-user` stores a student's first name, last name, username, date of birth,
class, gender and a list of roles. Records aren't linked to Discord members, so
a student can be in the database without an account. Each record belongs to one
server and is saved to `USERS_FILE` (`data/users.json`), so it survives restarts.

The email is never typed in: it is the username at the school's domain, so
username `mawa5` becomes `mawa5@schools.vic.edu.au`. Changing the username with
`/edit-user` moves the email with it.

Records are found by their database username: `/user-info username:` and
`/delete-user username:`, and for `/edit-user` it's `record-username:` (its own
`username` option sets the *new* username). Usernames are unique within a server
(compared without case), and because every email follows the username, so are
emails.

Dates of birth are optional, accepted as `YYYY-MM-DD` or `DD/MM/YYYY` and stored
as `YYYY-MM-DD`; impossible days and future dates are rejected, and a record with
no birthday shows *Not set*. Roles are
comma-separated (`Student, Prefect`) and appear as their own section on the
record. Records are private by default — `/user-info` only posts publicly when
`public` is set.

| Command | What it does | Needs |
| --- | --- | --- |
| `/create-user first-name last-name username date-of-birth class gender [roles]` | Adds a record; the email is `username@schools.vic.edu.au` | Manage Server |
| `/give-reputation username feedback [amount]` | Gives 1–10 reputation points and leaves the feedback on that record (once a day) | — |
| `/user-info username [public]` | Shows a record | — |
| `/edit-user record-username [first-name] [last-name] [username] [date-of-birth] [class] [gender] [roles] [clear-roles]` | Changes only the fields you give; the email follows a new username, `roles` replaces the list and `clear-roles` empties it | Manage Server |
| `/delete-user username` | Deletes the record | Manage Server |
| `/mass-add-users [records] [file]` | Adds up to 100 records at once from pasted lines or a `.txt`/`.csv` attachment | Manage Server |
| `/clean-user-forum [mode] [confirm]` | Lists, then deletes, forum posts that no record points at (`mode: all` for every post) | Manage Server |
| `/database-digest channel [hour]` | Posts a daily summary of what changed in the database | Manage Server |

### The user forum

Every record also gets its own post in one forum channel — by default
`1575034106188922963`, change it with `USERS_FORUM_CHANNEL_ID` (or set it to
`off` to keep records in the database only). The post's title is
`First Last (username)` and its starter message is the same card `/user-info`
shows.

- `/create-user` opens the post.
- `/edit-user` rewrites that same post — new title, new card — so it can always
  be changed afterwards.
- `/delete-user` turns the card into a *Record deleted* notice, locks the post
  and archives it; nothing is hard-deleted.
- Any record created before the forum was set up is posted on the next startup.

The bot needs *View Channel*, *Send Messages in Threads* and *Create Public
Threads* in the forum (plus *Manage Threads* to rename, lock and archive posts).

A forum post is a new channel, and Discord rate-limits channel creation to
roughly fifty in a burst — after that the API makes the bot wait minutes. New
posts are therefore spaced 2.5 seconds apart (`FORUM_POST_DELAY_MS`), so a large
import arrives steadily instead of stalling halfway; the reply counts up every
ten posts while it works.

The thread id is stored with the record, so the forum survives restarts. If the
forum channel can't be found the commands still work and say so in the console.

### Cleaning up the forum

If a run stopped before its records were saved, or the database file was reset,
the forum can keep posts that nothing points at. `/clean-user-forum` reads every
post, active and archived, and lists the ones with no record behind them; run it
again with `confirm: true` to delete them. `mode: all` targets every post in the
forum instead.

Only posts the bot created are touched, and deleting a post never deletes a
record — a record whose post is gone simply gets a fresh one next time it is
edited.

### Adding records in bulk

`/mass-add-users` takes one record per line, either pasted into `records` or in an
attached `.txt`/`.csv` file (both can be used together):

```
first name | last name | username | date of birth | class | gender | roles
Ada | Lovelace | ada.l | 1990-12-10 | 10A | Female | Student, Prefect
Grace | Hopper | grace.h | 1906-12-09 | 11B | Female
```

- The fields are the same ones `/create-user` takes, and `roles` stays one
  comma-separated field. `date of birth` can be left blank.
- There is no member or email column: each email is the line's username at
  `schools.vic.edu.au`. Old lines that still begin with a member (`<@id>`, a user
  ID or `-`) or carry an email before the username are read too, and those
  columns are ignored.
- Fields can be separated by `|`, a tab or `;` — handy when pasting from a sheet.
- Blank lines, `#` lines and `//` lines are ignored, so a header row can be kept
  commented out.
- Each line is checked on its own: good lines are added and posted in the forum,
  and bad ones are listed back with their line number and the reason (bad
  username, taken username, already has a record, and so on).
- Up to 100 records per run; run it again for the next batch. The reply is
  private, and long lists of skipped lines are shortened to fit Discord's limit.

### Reputation

Reputation is a field on the student record, like the class or the roles: a whole
number of points saved in `USERS_FILE` (`data/users.json`) next to the rest of
the record and shown on the record card as a *Reputation* field. New records
start at 0, and staff can correct a total with `/edit-user reputation: 12`
(`reputation: 0` clears it).

Members give each other reputation with feedback:

```
/give-reputation username:ada.l feedback:Helped me with the physics homework amount:2
```

- `amount` is 1–10 points and defaults to 1. The reply is public, so everyone
sees the praise.
- The note is kept on the recipient's record (the newest 20 pieces) and shown
under *Recent feedback* on their record card.
- One piece of feedback per member per day, so points can't be farmed; you can't
praise yourself or a bot, and the member needs a record first.
- The recipient's post in the user forum is updated straight away, so the card
there shows the new points and the feedback it just received.
- Dave reads reputation like any other field, so `Dave how much reputation does
  Ada have?` answers from the database.

There is no separate reputation store and no leaderboard — the points and the
feedback exist only on the record they belong to.

### Tickets

`/ticket-setup channel:#support staff-role:@Staff` (Manage Server) posts a panel
with an **Open a ticket** button and remembers the channel and role in
`TICKETS_FILE` (`data/tickets.json`), so open tickets survive a restart.

- A member presses **Open a ticket** and gets a private channel named
  `ticket-0001`, created under the panel's category. Only they, the staff role
  and the bot can see it, and the staff role is pinged.
- One open ticket per member: pressing the button again points them at the one
  they already have.
- The opener, or anyone with Manage Server, closes it with the **Close ticket**
  button or `/ticket-close`. Closing posts a notice, renames the channel to
  `closed-0001` and stops replies — the history is kept, nothing is deleted.
- The bot needs **Manage Channels** in the server, and the staff role needs to be
  able to see the panel's category when that category is private.

### Daily database changes

Every change to the student database is written to `DB_CHANGES_FILE`
(`data/db-changes.json`) as it happens: records added with `/create-user` or
`/mass-add-users`, fields changed with `/edit-user`, records removed with
`/delete-user`, and every piece of reputation given with `/give-reputation`.

A manager picks where the summary goes with `/database-digest channel:#db-updates
hour:18` (Manage Server). `hour` is 0–23 in the bot's own time zone and defaults
to 18 (6 pm). Once a day the bot posts everything since the previous summary:

```
🗂️ **Database changes — 29 November 2026**
**2** added · **1** edited · **1** deleted · **3** reputation

**Added**
• **Ada Lovelace** (`ada.l`) — by <@...>

**Edited**
• **Grace Hopper** (`grace.h`) — Class: 11B → 12A — by <@...>

**Deleted**
• **Old Record** (`old.record`) — by <@...>

**Reputation**
• **Ada Lovelace** (`ada.l`) **+2** reputation from <@...>: “Helped with the homework”
```

- Entries list each record by name and username, who made the change, and for
  edits the old → new value of every field that moved; reputation entries carry
  the points and the note.
- A day with no changes still gets a short *no changes* post, so a missing
  summary means the bot wasn't running rather than a quiet day.
- The window starts at the previous summary, so a restart — or a bot that was
  offline for a few days — posts what it missed, once, at the next hour. A
  restart on the same day never posts twice.
- Names in the summary never ping anyone. Changes are kept for 30 days and the
  summary doesn't change any records.

## Dave, the database assistant

Start a message with **Dave** and the bot answers from the student database —
who someone is, which class they are in, their email, their roles. Every word of
the answer is written by an AI model: the bot only sends it the records
that match the question, so Dave answers from the database instead of inventing
a student.

```
Dave what class is Jackson Zhu in?
```

- Dave needs a key for an OpenAI-compatible chat model. Hugging Face is the
  default (`HUGGINGFACE_API_KEY`, `HUGGINGFACE_MODEL`), but its Inference
  Providers are billed in pre-paid credits: an unfunded token answers HTTP 402
  "purchase pre-paid credits". Point him at a free provider instead with
  `DAVE_API_URL`, `DAVE_API_KEY` and `DAVE_MODEL`, which win over the Hugging
  Face ones. Groq's free plan needs no card:

  ```
  DAVE_API_URL=https://api.groq.com/openai/v1/chat/completions
  DAVE_API_KEY=gsk_...            # console.groq.com/keys
  DAVE_MODEL=openai/gpt-oss-20b
  ```

  OpenRouter (`https://openrouter.ai/api/v1`, model ids ending in `:free`) and
  Gemini (`https://generativelanguage.googleapis.com/v1beta/openai/`) work the
  same way. Without any key Dave says he isn't connected — he never falls back
  to a local guess.
- Anyone in the main server or the preview server can ask straight away.
- Everyone else — another server the bot is in, or a direct message — needs a
  **one-time key**. A manager in either of the two servers runs `/dave-key`,
  picks the person, and gets the key privately; it works only for them and is
  spent by its first answer:

```
Dave K7QM-3H2P who is in 10A?
```

- Keys are kept in `DAVE_KEYS_FILE` (`data/dave-keys.json`). A failed answer does
  not spend the key; only a delivered one does.

### Where the commands work

Every slash command is registered in the main server and in the preview server
and nowhere else: in any other server, or in a direct message, the bot replies
that its commands only work there. Records, XP and the counting chain belong to
the main server, so a command run from the preview changes the same database and
levels; moderation acts on the server it was run in.

The preview itself never keeps the bot's private replies. A command run there
does its work and answers privately as usual, and then that reply — the one
Discord tags *Only you can see this* — is removed, so the mirror stays free of
the bot's own notes. Replies everyone can see (`public: true`) are left alone.

## Embeds

Every embed the bot posts is drawn in one style: an accent colour per kind, a
leading emoji in the title, and `Mirror Bot v2` at the end of the footer. That tag
is how the bot tells a new embed from an old one.

Messages posted before this style existed keep their old look until you run
`/migrate-embeds` (Manage Server). It reads the bot's own messages in **both**
servers — text and announcement channels, plus active and archived forum posts —
and rewrites the old record cards, rank cards, leaderboards, level settings,
counting stats, moderation cases, deleted-record notices and the #join-server
card. Record cards posted before the *Recent feedback* field existed are rebuilt
with it (and keep their reputation total and any notes they showed). Other bots'
embeds and mirrored messages from people are left exactly as they are, and
running it again changes nothing, so it is safe to repeat.

- `dry-run: true` reports how many would change without editing anything.
- `limit` is how many recent messages per channel to read (default 100, up to
  500). Old messages further back need a second run with a bigger limit.
- The reply lists what was rewritten, by kind, and any messages that failed
  (usually a missing *Manage Messages* permission).

## What is mirrored

When it starts:

- Roles (name, colour, hoist, mentionable, permissions, order), categories,
  text/announcement/voice/stage/forum/media channels, permission overwrites,
  emojis, and server name, icon, AFK channel/timeout, system channel,
  verification level, content filter and default notifications.

While it runs:

| In the main server | In the preview server |
| --- | --- |
| Channel created, renamed, re-topic'd, re-ordered, moved between categories, permissions changed | Same channel created/updated in place |
| Channel deleted | The mirrored channel is deleted (categories take their children) |
| Role created, renamed, recoloured, permissions or position changed | Same role created/updated |
| Role deleted | The mirrored role is deleted |
| Emoji added, renamed, removed | Same emoji added/renamed/removed |
| Server name, icon, AFK/system channel, verification level, filter, notifications | Applied to the preview server |
| Message sent, edited, deleted (people, bots, webhooks) | Reposted with text, files and embeds, then edited and deleted through the webhook |

Matching is by name (and type for channels), so re-running and restarting are
safe: existing objects are updated rather than duplicated.

## What is not mirrored

Members and their roles, bans, invites, webhooks you created, bots and
integrations, threads and their history, stickers, soundboard sounds, boosts,
audit log, auto-moderation rules, onboarding and scheduled events. The
`#join-server` channel is the bot's own and is not copied from the source. Role and
channel IDs are never linked, so a rename in the main server is followed only
because the bot saw the event — renaming while the bot is offline leaves a
stale channel behind.

## Good to know

- The bot only ever changes the target server; it never deletes anything there
  that it did not create, except mirrored deletions (delete a channel in the
  main server and the mirrored one goes too).
- Channel and role matching is by name. If you have two channels with the same
  name in the same server, the one in the matching category is preferred.
- Deleting the `Server mirror` webhook is fine — the bot creates a new one.
- If the bot is in neither server (or the IDs are wrong) it says so on startup
  and exits.

## Development

```bash
npm test      # node:test suite for mirroring, moderation, invites, join flow and levelling
npm run dev   # restart on file changes
```

Layout:

```
src/index.js           startup reconcile + event wiring
src/config.js          .env parsing and validation
src/lib/snapshot.js    live guild -> plain snapshot
src/lib/planner.js     snapshot diff -> plan (pure)
src/lib/builder.js     plan -> Discord API calls (startup reconcile)
src/lib/live.js        change events -> target guild
src/lib/mirror.js      message mirroring through webhooks
src/lib/preview.js     preview name and read-only overwrites
src/lib/join.js        OAuth2 join flow, #join-server channel and embed
src/lib/moderation.js  moderation commands, rank checks and case logging
src/lib/levels.js      XP curve, per-member XP and level settings store
src/lib/levelcommands.js  /rank, /leaderboard and the level settings commands
src/lib/invites.js     single-use preview invites and the wrong-person kick
src/lib/joinblocks.js  people blocked from the preview -> main join flow
src/lib/cases.js       JSON-backed case/warning store
src/lib/duration.js    timeout duration parsing and formatting
src/lib/messages.js    message splitting and webhook helpers
src/lib/errors.js      user-facing errors and helpers
```

The bot needs Node.js 20.18 or newer.
