# LinkedIn Job Notifier — Notes

## What It Does
Monitors LinkedIn for job postings and hiring posts matching your keywords, then sends Telegram notifications.

## Search Queries (linkedin-notifier.js → JOB_SEARCH_QUERIES)
31 queries, grouped:
- **Clay**: clay operator, clay specialist, clay consultant, clay expert, clay builder, clay.com
- **GTM**: gtm engineer, go to market engineer, go-to-market engineer, gtm specialist, gmt automation, gtm operations, growth operations engineer, growth operations, gtm, campaign executive, campaign manager, marketing operations
- **Outbound**: cold email, cold email specialist, outbound sales, outbound engineer, outbound marketing, outbound campaign manager, lead generation, growth outreach specialist, outreach specialist
- **Automation/tools**: sales automation, smartlead, instantly, apollo.io

Removed Dec 22, 2026: `bdr`, `sales development representative`, `account executive`, `revenue operations`, `revops`, `sales operations` (SDR + AE + RevOps noise was ~63% of alerts).

## Excluded Titles (EXCLUDED_TITLE_PATTERNS)
- SEM / SEO / PPC / paid social / content marketing / social media manager
- Director, Head of, VP, Chief, EVP, SVP levels
- Founding GTM Engineer, GTM Director
- **RevOps / Sales Ops** — `revops`, `revenue operations`, `sales operations`, `sales ops`
  - Note: `marketing operations` / `growth operations` are NOT blocked — those are marketing-ops roles, not RevOps.
- Added Dec 28, 2026: `GTM Lead`, `Growth Operations Manager`, `Product Manager`
  - `GTM Lead Generation` roles are kept; `Product Marketing Manager` is kept.

## Keyword Filter (linkedin-keywords.json)
53 keywords. Two different scopes:
- **Role keywords** (gtm, outbound specialist, clay expert…) must appear in the **job TITLE**. Matching them against the body is far too loose — every software-company description contains "go to market", which let unrelated engineering roles through.
- **Tool keywords** (smartlead, instantly, apollo.io, clay.com) are matched against the **full job text** — tool names live in the description, not the title.
- Matching is word-boundary based, so "clay" no longer matches "Clayton".
- No RevOps/Sales Ops keywords — those roles are blocked by title pattern instead.

## Alert Groups → how each maps
- Alert 1 GTM → queries `gtm engineer`, `go to market engineer`, `gtm specialist`, `gtm automation`, `gtm operations`
- Alert 2 Outbound → `outbound engineer`, `cold email specialist`, `outbound marketing`, `outbound campaign manager`
- Alert 3 Clay/automation → `clay specialist`, `clay expert`, `sales automation`, `growth operations`
- Alert 4 Tools AND function → queries `smartlead`, `instantly`, `apollo.io`, `clay.com` + `matchesToolGroup()` gate
  - Tool mention alone is not enough — needs outbound / gtm / lead generation as well.
  - `instantly` only counts as a tool when in the title (common English word).
  - Standalone Clay roles (clay specialist, clay expert…) are exempt from this gate.

## Remote Only
`REQUIRE_REMOTE=1` (default) — the notifier only alerts on remote roles.
- LinkedIn's `f_WT=2` filter is applied at query level.
- `remoteVerdict()` returns "remote" / "onsite" / "unknown":
  - Title+location checked first — "hybrid", "on-site", "in-office", "field sales" → onsite, rejected.
  - "remote", "anywhere", "worldwide", "United States" → remote, accepted.
  - Otherwise the **job body** is the authoritative signal: "Location: Remote US", "100% remote work environment", "remote-first team" → remote; "hybrid", "2 days per week in the office", "relocation required" → onsite.
- Job detail fetches are capped per cycle (`LINKEDIN_DETAIL_BUDGET`, default 12) — each one is an extra request against LinkedIn's rate limiter. Tool queries have their own budget (`LINKEDIN_TOOL_DETAIL_BUDGET`, default 12) since they *require* the body.

## Location
- `LINKEDIN_LOCATION` env var, default `Worldwide`
- `LINKEDIN_REMOTE_ONLY=0` disables the remote-only filter (default on, `f_WT=2`)
- `LINKEDIN_TIME_POSTED` default `r86400` (last 24h)
- `EXCLUDED_COUNTRIES` in the script excludes bangladesh, pakistan, kenya

## Rate Limiting
LinkedIn returns HTTP 429 on ~half the queries. The script now:
- retries with exponential backoff (`getWithRetry`)
- pauses between requests (`LINKEDIN_REQUEST_GAP_MS`, default 900ms)

## How It Works
1. Fetches LinkedIn Jobs via API (keywords filter)
2. Deduplicates by URL and title
3. Sends Telegram alert (max 5 per cycle, every 10 minutes)

RSS feeds are disabled (LinkedIn Jobs API only) — `RSS posts: 0, Jobs: N` in the log.

## Log Files
- notifier.log — main output log
- seenLinkedin.json — tracks already-seen jobs (prevents duplicates)
- Lock file: notifier.lock

## Location
C:/Users/lenovo/Desktop/Claude work/linkedin job notifer/

## To Restart
`npx pm2 restart linkedin-notifier` (currently runs under pm2, id 0)

## Common Issues
- Log files showed old dates but notifier was still running (output went to pm2 logs, not notifier.log)
- `~/.pm2/logs/linkedin-notifier-out.log` is the live output — **pm2-logrotate** is installed (max_size 20M, max_files 5, compressed)
- seenLinkedin.json is the real indicator of activity (updated on each cycle)

## Scheduling
- Primary: external timer at cron-job.org (free) POSTs `repository_dispatch` every 5 min.
- Backup: GitHub's own cron, hourly (`17 * * * *`) - its scheduler drifts 3-10h on free runners.
- Local pm2 instance is STOPPED while the cloud runs, to avoid duplicate scans.
- Timer job id: 9139851. Auth = fine-grained PAT scoped to this repo only, Contents: read+write, no expiry.
- If the timer breaks, the hourly GitHub cron still catches jobs (up to ~1h late, within the 24h window).
