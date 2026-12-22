# LinkedIn Job Notifer

This is a standalone LinkedIn-to-Telegram alert bot.

## 1) Setup

```bash
npm install
```

Copy `.env.example` to `.env` and fill:

- `BOT_TOKEN` = Telegram bot token
- `CHANNEL_ID` = your Telegram **channel** id (starts with `-100`), or
  `CHANNEL_USERNAME` = your channel's `@username`
- `GROUP_ID` = your Telegram chat/group id (used if no channel is set)
- `TELEGRAM_FORMAT` = `channel` for a bold, button-style post (optional)
- `LINKEDIN_POLL_SECONDS` = check interval (default 60)
- `MAX_ALERTS_PER_CYCLE` = max sends per check (default 5)
- `MAX_POST_AGE_HOURS` = max age filter in hours (default 24)
- `REQUIRE_REMOTE` = `1` for remote-only filtering (default `1`)

## Posting to a Telegram channel

A channel needs two things:

1. **The bot must be an admin of the channel**, with the "Post Messages"
   permission. Channel settings → Administrators → Add the bot.
2. **The channel's address** — either `@username` or the numeric id
   (channels always start with `-100`).

Run the setup helper to check both and send a test message:

```bash
node setup-channel.js @yourchannel        # or the -100... id
```

It prints the channel id and tells you what to put in `.env`.

To find a private channel's id, forward any post from it to `@userinfobot` —
it replies with the id.

Both a channel and a group can be set at once; alerts go to every target
listed.

## 2) Edit keywords

Update `linkedin-keywords.json` with your target roles.

Role keywords must appear in the **job title**. Tool names
(`smartlead`, `apollo.io`, `instantly`, `clay.com`) are matched against the
full job text, since those live in the description.

## 3) Run

The bot runs under **pm2** (every 10 minutes):

```bash
npm start                 # run directly in foreground
npx pm2 restart linkedin-notifier    # restart the managed instance
npx pm2 logs linkedin-notifier       # view output
```

Test mode (no Telegram send):

```bash
npm test
```

## Notes

- First run only bootstraps old entries and sends nothing.
- From next cycle onward, only new matching posts are sent.
- Delete `seenLinkedin.json` if you want to reset memory.
- Only **remote** roles are alerted on. Onsite/hybrid jobs are rejected.
- See `NOTES.md` for the full filter and query breakdown.

## Windows startup

pm2 auto-starts on boot via `pm2-windows-startup` (registry `Run` key ->
`pm2 resurrect`). The process list lives in `~/.pm2/dump.pm2`.

If you add or rename a pm2 app, run `npx pm2 save` so it is restored on boot.

## Log rotation

`pm2-logrotate` is installed — logs rotate at 20MB, keeping 5 compressed files.

```bash
npx pm2 conf    # show current rotation settings
```

## GitHub Actions (primary 24/7 runner)

The **cloud runner is the primary** - it keeps working when the laptop is
closed, asleep or off. The schedule runs every 10 minutes.

The local pm2 instance is **stopped** while the cloud runner is active.
Running both at once causes duplicate scans and two processes racing on
`seenLinkedin.json`.

To use the local bot instead, pause the schedule in the Actions tab first,
then:

```bash
npx pm2 start linkedin-notifier
```

To go back to the cloud runner: `npx pm2 stop linkedin-notifier`.
