# LinkedIn Job Notifer

This is a standalone LinkedIn-to-Telegram alert bot.

## 1) Setup

```bash
npm install
```

Copy `.env.example` to `.env` and fill:

- `BOT_TOKEN` = Telegram bot token
- `GROUP_ID` = your Telegram chat/group/channel id
- `LINKEDIN_POLL_SECONDS` = check interval (default 60)
- `MAX_ALERTS_PER_CYCLE` = max sends per check (default 5)
- `MAX_POST_AGE_HOURS` = max age filter in hours (default 24)
- `REQUIRE_REMOTE` = `1` for remote-only filtering (default `1`)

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

## GitHub Actions (disabled)

`.github/workflows/linkedin-notifier.yml` is kept for **manual runs only**.
The 10-minute schedule was turned off on Dec 22, 2026 because running both
GitHub Actions and the local pm2 instance caused duplicate scans and two
processes racing on `seenLinkedin.json`.

To run it manually: GitHub repo -> Actions -> "LinkedIn Notifier (Manual
Only)" -> Run workflow.
