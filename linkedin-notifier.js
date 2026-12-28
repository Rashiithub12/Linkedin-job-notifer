require("dotenv").config();

const fs = require("fs");
const path = require("path");
const axios = require("axios");
const Parser = require("rss-parser");

const parser = new Parser();
const STATE_FILE = path.join(__dirname, "seenLinkedin.json");
const KEYWORDS_FILE = path.join(__dirname, "linkedin-keywords.json");

const DEFAULT_POLL_SECONDS = 600;
const MAX_SEEN = 2000;
const DEFAULT_MAX_ALERTS_PER_CYCLE = 5;
const DEFAULT_MAX_POST_AGE_HOURS = 48;

// Countries to exclude from job alerts
const EXCLUDED_COUNTRIES = ["bangladesh", "pakistan", "kenya"];

// Job title patterns to exclude (not related to your skills)
const EXCLUDED_TITLE_PATTERNS = [
  /sem\s*campaign/i,
  /seo\s*campaign/i,
  /search\s*engine\s*marketing/i,
  /search\s*engine\s*optimization/i,
  /ppc\s*manager/i,
  /paid\s*search/i,
  /google\s*ads/i,
  /facebook\s*ads/i,
  /paid\s*social/i,
  /social\s*media\s*manager/,
  /content\s*writer/,
  /copywriter/,
  /content\s*marketing/,
  // Exclude all Director-level titles
  /^\s*director\s+/i,
  /\s+director[\s,:-]+/i,
  // Exclude all Head-level titles
  /^\s*head\s+of\s+/i,
  /\s+head\s+of\s+/i,
  // Exclude VP, VP of, Vice President
  /^\s*vp\s+/i,
  /\s+vp\s+/i,
  /vice\s+president/i,
  // Exclude other senior titles
  /^\s*chief/i,
  /^\s*sVP\s+/i,
  /^\s*evp\s+/i,
  // Exclude social/charity outreach - not sales outreach
  /\bstreet\s+outreach\b/i,
  /\bcommunity\s+outreach\b/i,
  // Exclude RevOps / Sales Ops roles entirely
  /\brevops\b/i,
  /\brevenue\s+operations?\b/i,
  /\bsales\s+operations?\b/i,
  /\bsales\s+ops\b/i,
  // Exclude Founding GTM Engineer and GTM Director
  /founding\s+gtm\s*engineer/i,
  /gtm\s+director/i,
  // Exclude GTM Lead (but keep GTM Lead Generation roles)
  /\bgtm\s+lead\b(?!\s+generation)/i,
  // Exclude Growth Operations Manager (Growth Operations Engineer still passes)
  /\bgrowth\s+operations?\s+manager\b/i,
  // Exclude Product Manager roles
  /\bproduct\s+manager\b/i
];

// Google News RSS query groups for LinkedIn posts
const RSS_QUERY_GROUPS = [
  "(%22clay.com%22+OR+%22clay+gtm%22+OR+%22clay+automation%22+OR+%22clay+workflows%22+OR+%22clay+operator%22+OR+%22clay+specialist%22+OR+%22clay+consultant%22+OR+%22clay+expert%22+OR+%22clay+builder%22)",
  "(%22gtm+engineer%22+OR+%22go+to+market+engineer%22+OR+%22growth+operations+engineer%22)",
  "(%22campaign+executive%22+OR+%22campaign+manager%22+OR+%22marketing+operations%22)",
  "(%22cold+email%22+OR+%22outbound+sales%22+OR+%22sdr%22+OR+%22bdr%22+OR+%22sales+development%22+OR+%22lead+generation%22)",
  "(%22growth+outreach+specialist%22+OR+%22outreach+specialist%22)",
  "(%22account+executive%22+OR+%22sales+development+representative%22)"
];

// LinkedIn jobs API search queries
// Each query is a plain phrase sent to the LinkedIn guest jobs API.
// The API does not support OR/AND grouping, so grouped alert searches are
// expanded here into one query per phrase.
const JOB_SEARCH_QUERIES = [
  // --- Clay ---
  "clay operator",
  "clay specialist",
  "clay consultant",
  "clay expert",
  "clay builder",
  "clay.com",
  // --- GTM ---
  "gtm engineer",
  "go to market engineer",
  "go-to-market engineer",
  "gtm specialist",
  "gtm automation",
  "gtm operations",
  "growth operations engineer",
  "growth operations",
  "gtm",
  "campaign executive",
  "campaign manager",
  "marketing operations",
  // --- Outbound ---
  "cold email",
  "cold email specialist",
  "outbound sales",
  "outbound engineer",
  "outbound marketing",
  "outbound campaign manager",
  "lead generation",
  "growth outreach specialist",
  "outreach specialist",
  // --- Automation / tools ---
  "sales automation",
  "smartlead",
  "instantly",
  "apollo.io"
];

// Tool-based searches: the job must mention one of these tools AND one of
// these function terms (the AND group from the Alert 4 search).
// Standalone Clay roles ("Clay Specialist") still pass on their own via the
// plain "clay" keyword — this gate only applies to explicit tool mentions.
const TOOL_TERMS = ["smartlead", "instantly", "apollo.io", "clay.com"];
const TOOL_FUNCTION_TERMS = ["outbound", "gtm", "lead generation"];

// Search queries that return tool-named jobs — these need a description fetch.
const TOOL_QUERIES = ["smartlead", "instantly", "apollo.io", "clay.com"];

// Only fetch LinkedIn POSTS that contain explicit hiring phrases alongside the role keywords
const DEFAULT_RSS_FEEDS = RSS_QUERY_GROUPS.flatMap((q, idx) => {
  // Group 0 = clay terms, Group 1 = gtm engineer terms, Group 2 = marketing ops
  // Add extra broader hiring search for gtm/marketing groups to catch more posts
  if (idx === 0) {
    return [`https://news.google.com/rss/search?q=site:linkedin.com/posts+(%22we+are+hiring%22+OR+%22we%27re+hiring%22+OR+%22now+hiring%22+OR+%22job+opening%22+OR+%22open+role%22+OR+%22open+position%22+OR+%22apply+now%22+OR+%22join+our+team%22+OR+%22careers+page%22+OR+%22check+out+our+open+roles%22+OR+%22hiring+specialists%22+OR+%22hiring+experts%22)+${q}+when:2d&hl=en&gl=US&ceid=US:en`];
  }
  // For gtm engineer and marketing ops, add a broader "hiring" search too
  return [
    `https://news.google.com/rss/search?q=site:linkedin.com/posts+(%22we+are+hiring%22+OR+%22we%27re+hiring%22+OR+%22now+hiring%22+OR+%22job+opening%22+OR+%22open+role%22+OR+%22open+position%22+OR+%22apply+now%22+OR+%22join+our+team%22+OR+%22careers+page%22+OR+%22check+out+our+open+roles%22)+${q}+when:2d&hl=en&gl=US&ceid=US:en`,
    // Extra broad search: just "hiring" + keywords, longer timeframe
    `https://news.google.com/rss/search?q=site:linkedin.com/posts+(hiring)+${q}+when:3d&hl=en&gl=US&ceid=US:en`
  ];
});

// Hiring intent words — RSS items must contain at least one of these to be sent
const HIRING_INTENT = [
  "we are hiring", "we're hiring", "now hiring", "job opening", "open role",
  "open position", "apply now", "join our team", "looking to hire",
  "seeking a", "seeking an", "we need a", "we need an", "hiring a", "hiring an",
  "recruiting", "job opportunity", "career opportunity", "#hiring", "hiring ",
  "careers page", "check out our open roles", "hiring specialists", "hiring experts",
  "hiring GTM", "hiring marketing", "hiring for", "hiring GTM engineer",
  "hiring hubspot", "hiring revops", "full time", "full-time"
];

const LINKEDIN_JOB_SEARCH_BASE =
  "https://www.linkedin.com/jobs-guest/jobs/api/seeMoreJobPostings/search";

// --- Helpers ---

function cleanText(text) {
  return (text || "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function extractFirst(input, regex) {
  const m = input.match(regex);
  return m ? cleanText(m[1]) : "";
}

function normalize(text) {
  return (text || "").toLowerCase().replace(/\s+/g, " ").trim();
}

// Strip seniority/noise prefixes for title dedup
function stripNoise(title) {
  return normalize(title)
    .replace(/^(sr\.?|senior|lead|principal|staff|junior|jr\.?|associate|remote)\s+/g, "")
    .replace(/\s*[\-–|]\s*remote\s*$/g, "")
    .replace(/\s*\(remote\)\s*$/g, "")
    .trim();
}

// Normalise a LinkedIn URL to strip tracking params and country subdomains
function urlKey(link) {
  if (!link) return "";
  // Strip query string (refId, trackingId change each request)
  let url = link.split("?")[0];
  // Normalise country subdomains: pk.linkedin.com -> www.linkedin.com
  url = url.replace(/^https?:\/\/[a-z]{2}\.linkedin\.com/i, "https://www.linkedin.com");
  return url.toLowerCase();
}

// Title+company key for secondary dedup
function titleKey(item) {
  const t = stripNoise(item.title || "");
  const c = normalize((item.company || "").split(/\s*[\|·]\s*/)[0]);
  return `${t}|||${c}`;
}

// --- State ---

function readState() {
  try {
    if (!fs.existsSync(STATE_FILE)) {
      return { seen: {}, sentTitles: {}, stats: {} };
    }
    const raw = JSON.parse(fs.readFileSync(STATE_FILE, "utf8"));
    // Support legacy array format
    let seen = raw.seen;
    if (Array.isArray(seen)) {
      seen = {};
      for (const k of raw.seen) seen[k] = 1;
    }
    return {
      seen: (seen && typeof seen === "object") ? seen : {},
      sentTitles: (raw.sentTitles && typeof raw.sentTitles === "object" && !Array.isArray(raw.sentTitles)) ? raw.sentTitles : {},
      stats: (raw.stats && typeof raw.stats === "object") ? raw.stats : {}
    };
  } catch (err) {
    console.log("Failed to read state:", err.message);
    return { seen: {}, sentTitles: {}, stats: {} };
  }
}

function trimSeen(seen) {
  const keys = Object.keys(seen);
  if (keys.length <= MAX_SEEN) return seen;
  const trimmed = {};
  for (const k of keys.slice(-MAX_SEEN)) trimmed[k] = seen[k];
  return trimmed;
}

function writeState(state) {
  fs.writeFileSync(
    STATE_FILE,
    JSON.stringify(
      {
        seen: trimSeen(state.seen || {}),
        sentTitles: state.sentTitles || {},
        stats: state.stats || {}
      },
      null,
      2
    )
  );
}

// --- Stats ---

function getLocalDateKey() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

function rollStatsDate(stats) {
  const today = getLocalDateKey();
  if (stats.date !== today) {
    return { date: today, cyclesToday: 0, matchedToday: 0, sentToday: 0, lastSummaryDate: stats.lastSummaryDate || "" };
  }
  return stats;
}

// --- Keywords ---

function getKeywords() {
  try {
    const keywords = JSON.parse(fs.readFileSync(KEYWORDS_FILE, "utf8"));
    if (!Array.isArray(keywords) || keywords.length === 0) throw new Error("Empty keywords");
    return keywords.map(normalize).filter(Boolean);
  } catch (err) {
    throw new Error("linkedin-keywords.json is empty or invalid: " + err.message);
  }
}

// --- LinkedIn Jobs API ---

// LinkedIn's job card gives a DATE (e.g. "2026-12-22") plus a relative age
// ("15 hours ago"). Parsing the date as midnight made every job from the
// previous day look up to 48 hours old, so most of them were thrown away by
// the age filter. The relative text is far more accurate - use it.
function parseRelativeAgeHours(text) {
  if (!text) return null;
  const t = text.toLowerCase();
  let m;
  if ((m = t.match(/(\d+)\s*min/))) return parseInt(m[1]) / 60;
  if ((m = t.match(/(\d+)\s*h(our|rs|r)?\b/))) return parseInt(m[1]);
  if ((m = t.match(/(\d+)\s*day/))) return parseInt(m[1]) * 24;
  if ((m = t.match(/(\d+)\s*week/))) return parseInt(m[1]) * 168;
  if ((m = t.match(/(\d+)\s*month/))) return parseInt(m[1]) * 720;
  if (/just now|moments? ago|today/.test(t)) return 0;
  if (/yesterday/.test(t)) return 24;
  return null;
}

function parseLinkedinJobCards(html, query) {
  const cards = html.split(/<li(?=\s|>)/i).slice(1);
  const items = [];
  let ageParsed = 0;
  let ageFallbacks = 0;
  const ageSamples = [];

  for (const card of cards) {
    let href = extractFirst(card, /href="([^"]*\/jobs\/view\/[^"]+)"/i);
    if (!href) continue;
    if (href.startsWith("/")) href = `https://www.linkedin.com${href}`;

    const title = extractFirst(card, /class="base-search-card__title"[\s\S]*?>([\s\S]*?)<\/h3>/i);
    const company = extractFirst(card, /class="base-search-card__subtitle"[\s\S]*?>([\s\S]*?)<\/h4>/i);
    const location = extractFirst(card, /class="job-search-card__location"[\s\S]*?>([\s\S]*?)<\/span>/i);
    const datetime = extractFirst(card, /<time[^>]*datetime="([^"]+)"/i);
    const timeText = extractFirst(card, /<time[^>]*>([\s\S]*?)<\/time>/i);

    // Prefer the relative age ("15 hours ago") over the date-only value.
    const ageHours = parseRelativeAgeHours(timeText);
    if (ageHours === null) ageFallbacks++;
    else ageParsed++;
    if (ageSamples.length < 5 && timeText) ageSamples.push(timeText);
    const postedAt =
      ageHours !== null
        ? new Date(Date.now() - ageHours * 3600 * 1000).toISOString()
        : datetime || new Date().toISOString();

    items.push({
      title: title || "LinkedIn Job",
      company: company || "",
      link: href,
      contentSnippet: [company, location, timeText].filter(Boolean).join(" | "),
      pubDate: postedAt,
      isoDate: postedAt,
      timeText,
      postedAt,
      sourceFeed: `linkedin-jobs:${query}`,
      query
    });
  }

  if (ageFallbacks > 0) {
    console.log(`  [age] ${query}: ${ageParsed} relative, ${ageFallbacks} fallback | samples: ${JSON.stringify(ageSamples)}`);
  }
  return items;
}

const LINKEDIN_JOB_DETAIL_BASE =
  "https://www.linkedin.com/jobs-guest/jobs/api/jobPosting/";

const REQUEST_HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
  "Accept-Language": "en-US,en;q=0.9"
};

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Get with retry + exponential backoff. LinkedIn returns 429 when we hit it
// too hard, so back off and retry instead of dropping the query entirely.
async function getWithRetry(url, attempts = 3, baseDelayMs = 1500) {
  let lastErr = null;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const res = await axios.get(url, { timeout: 20000, headers: REQUEST_HEADERS });
      return res.data;
    } catch (err) {
      lastErr = err;
      const status = err.response?.status;
      if (status !== 429 && status !== 503) throw err;
      if (attempt === attempts) break;
      const delay = baseDelayMs * Math.pow(2, attempt - 1) + Math.floor(Math.random() * 500);
      console.log(`  429/503 on attempt ${attempt}, backing off ${delay}ms`);
      await sleep(delay);
    }
  }
  throw lastErr;
}

// Extract the numeric job id from a /jobs/view/ URL.
function extractJobId(link) {
  const m = (link || "").match(/\/jobs\/view\/[^?]*?-(\d{6,})/i);
  return m ? m[1] : null;
}

// Fetch a job's full description text. Needed for tool-based searches where
// the tool name ("Smartlead", "Apollo.io") appears in the body, not the title,
// and for confirming whether a role is actually remote — that signal lives in
// the body too ("Location: Remote US", "100% remote work environment").
async function fetchJobDescription(link) {
  const jobId = extractJobId(link);
  if (!jobId) return "";
  try {
    const html = await getWithRetry(`${LINKEDIN_JOB_DETAIL_BASE}${jobId}`, 2, 1200);
    const body = extractFirst(html || "", /class="show-more-less-html__markup"[\s\S]*?>([\s\S]*?)<\/div>/i);
    if (body && body.length > 40) return body;

    // The markup div nests other divs, so the first `</div>` can cut the body
    // short. Fall back to a generous slice of the whole document.
    const marker = html.indexOf("show-more-less-html__markup");
    const slice = marker >= 0 ? html.slice(marker, marker + 12000) : html;
    return cleanText(slice).slice(0, 6000);
  } catch (err) {
    console.log(`Job detail failed [${jobId}]: ${err.message}`);
    return "";
  }
}

async function fetchLinkedinJobs() {
  const allItems = [];

  // Location to search. "Worldwide" covers every country; set LINKEDIN_LOCATION
  // to a specific country/region (e.g. "India", "United Kingdom") to narrow it.
  const location = (process.env.LINKEDIN_LOCATION || "Worldwide").trim() || "Worldwide";
  // f_WT=2 = remote only. Set LINKEDIN_REMOTE_ONLY=0 to include onsite/hybrid.
  const remoteOnly = process.env.LINKEDIN_REMOTE_ONLY !== "0";
  // f_TPR = time posted. r86400 = last 24 hours.
  const timePosted = (process.env.LINKEDIN_TIME_POSTED || "r86400").trim() || "r86400";
  // Pause between requests to avoid tripping LinkedIn's rate limiter.
  const gapMs = Number(process.env.LINKEDIN_REQUEST_GAP_MS || 900) || 900;

  // Each query returns only ~10 results per page. Without paging we keep
  // re-reading the same top results and miss everything just below the fold.
  const pages = Math.max(1, Number(process.env.LINKEDIN_PAGES || 3) || 3);

  for (const query of JOB_SEARCH_QUERIES) {
    let found = 0;
    for (let page = 0; page < pages; page++) {
      try {
        const url =
          `${LINKEDIN_JOB_SEARCH_BASE}?keywords=${encodeURIComponent(query)}` +
          `&location=${encodeURIComponent(location)}` +
          `&${remoteOnly ? "f_WT=2" : ""}&f_TPR=${encodeURIComponent(timePosted)}` +
          `&sortBy=DD&start=${page * 10}`;

        const html = await getWithRetry(url);
        const items = parseLinkedinJobCards(html || "", query);
        allItems.push(...items);
        found += items.length;
      } catch (err) {
        console.log(`LinkedIn jobs failed [${query} page ${page}]: ${err.message}`);
        break;
      }
      await sleep(gapMs);
    }
    console.log(`LinkedIn jobs [${query}]: ${found} results over ${pages} page(s)`);
  }

  return allItems;
}

// --- RSS Feeds ---

// Extract the real LinkedIn URL from a Google News RSS item.
// Google News wraps the original URL in a redirect; the real URL is in the
// item content HTML as an <a href="..."> pointing to linkedin.com.
function extractLinkedinUrl(item) {
  // Try content / summary HTML first — Google News embeds the source href there
  const html = item.content || item.summary || item["content:encoded"] || "";
  const match = html.match(/href="(https?:\/\/(?:www\.)?linkedin\.com[^"]+)"/i);
  if (match) return match[1].split("?")[0];

  // Fallback: use the item link if it already points to linkedin.com
  const link = item.link || item.guid || "";
  if (/linkedin\.com/i.test(link)) return link.split("?")[0];

  // Nothing useful — return empty so we skip this item
  return "";
}

async function fetchRssFeeds() {
  const feedUrls = DEFAULT_RSS_FEEDS;
  const results = await Promise.allSettled(feedUrls.map((url) => parser.parseURL(url)));
  const items = [];

  for (let i = 0; i < results.length; i++) {
    const result = results[i];
    if (result.status === "fulfilled") {
      const feedItems = result.value.items || [];
      for (const item of feedItems) {
        const linkedinUrl = extractLinkedinUrl(item);
        // Debug: log ALL extracted URLs (not just successful ones)
        if (items.length < 10 && !linkedinUrl) {
          console.log(`RSS no URL: title="${(item.title || "").slice(0, 40)}" | link="${(item.link || "").slice(0, 50)}"`);
        }
        if (!linkedinUrl) continue; // skip if we can't get a real LinkedIn URL

        // Debug: log raw RSS items before filtering
        if (items.length < 5) {
          console.log(`RSS raw: ${linkedinUrl.slice(0, 50)} | ${(item.title || "").slice(0, 40)}`);
        }

        // Only keep posts that contain actual hiring intent
        const itemText = normalize(
          [item.title, item.contentSnippet, item.content, item.summary].filter(Boolean).join(" ")
        );
        const hasHiringIntent = HIRING_INTENT.some((phrase) => itemText.includes(phrase));
        if (!hasHiringIntent) {
          // console.log(`RSS skip (no hiring intent): ${(item.title || "").slice(0, 60)}`);
          continue;
        }

        // Debug: log first few RSS items after filtering
        if (items.length < 5) {
          console.log(`RSS item (passed): ${linkedinUrl.slice(0, 50)}`);
        }
        items.push({ ...item, link: linkedinUrl, sourceFeed: feedUrls[i] });
      }
      console.log(`RSS OK: ${feedItems.length} items`);
    } else {
      console.log(`RSS failed: ${result.reason?.message}`);
    }
  }

  return items;
}

// --- Matching ---

// Escape regex metacharacters so keywords like "apollo.io" match literally.
function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Word-boundary match. Prevents "clay" from matching "Clayton" and
// "gtm" from matching "gtmsomething".
function buildKeywordRegex(keyword) {
  return new RegExp(`\\b${escapeRegex(keyword)}\\b`, "i");
}

// Cache compiled regexes — keywords are re-used every cycle.
const KEYWORD_REGEX_CACHE = new Map();
function keywordRegex(keyword) {
  let re = KEYWORD_REGEX_CACHE.get(keyword);
  if (!re) {
    re = buildKeywordRegex(keyword);
    KEYWORD_REGEX_CACHE.set(keyword, re);
  }
  return re;
}

// Standalone Clay roles are valid on their own (Alert 3) — they are exempt
// from the tool AND gate.
const CLAY_ROLE_KEYWORDS = [
  "clay", "clay gtm", "clay automation", "clay workflows",
  "clay operator", "clay specialist", "clay consultant",
  "clay expert", "clay builder"
];

// "instantly" is a common English word — only count it as a tool when it
// appears in the job title. The others are specific enough to match anywhere.
const TOOL_TERMS_TITLE_ONLY = ["instantly"];

// Full searchable text of a job (title + company + location + body).
function jobText(item) {
  return normalize(
    [item.title, item.contentSnippet, item.content, item.description]
      .filter(Boolean)
      .join(" ")
  );
}

// Tool names live in the job body ("We use Smartlead / Apollo.io daily"),
// so they are matched against the full text.
const TOOL_KEYWORDS = ["smartlead", "instantly", "apollo.io", "clay.com"];

// Role keywords ("gtm engineer", "revops", "outbound specialist", …) must
// appear in the JOB TITLE. Matching them against the body is far too loose —
// every software-company description contains phrases like "go to market",
// which let unrelated engineering roles through.
// Text used for tool terms. Deliberately excludes company and location, so a
// job posted BY Apollo.io is not treated as a job ABOUT using Apollo.io.
function toolText(item) {
  return normalize(
    [item.title, item.description, item.content].filter(Boolean).join(" ")
  );
}

function matchesKeywords(item, keywords) {
  const title = normalize(item.title || "");
  const tools = toolText(item);
  return keywords.filter((k) => {
    const re = keywordRegex(k);
    if (TOOL_KEYWORDS.includes(k)) return re.test(tools);
    return re.test(title);
  });
}

// Tool-based searches need BOTH a tool term and a function term:
//   (Smartlead OR Clay.com OR Instantly OR Apollo.io) AND (Outbound OR GTM OR Lead Generation)
function matchesToolGroup(item, matchedKeywords) {
  // Standalone Clay roles are valid on their own (Alert 3).
  if (matchedKeywords.some((k) => CLAY_ROLE_KEYWORDS.includes(k))) return true;

  const tools = toolText(item);
  const title = normalize(item.title || "");

  const hasTool = TOOL_TERMS.some((term) => {
    if (TOOL_TERMS_TITLE_ONLY.includes(term)) {
      return keywordRegex(term).test(title);
    }
    return keywordRegex(term).test(tools);
  });
  if (!hasTool) return true;

  // Function term is matched against the job itself (title + body), not the
  // company name — "we run outbound sequences" is a hit even if the title
  // says something else entirely.
  return TOOL_FUNCTION_TERMS.some((fn) => keywordRegex(fn).test(tools));
}

function isWithinAge(item, maxAgeHours, source) {
  // RSS posts skip age check since Google News already filters by time in query
  const isRss = source && source.startsWith('http');
  if (isRss) return true;

  const raw = item.postedAt || item.isoDate || item.pubDate;
  if (!raw) return true; // allow if no date
  const d = new Date(raw);
  if (isNaN(d.getTime())) return true; // allow if unparseable
  const ageMs = Date.now() - d.getTime();
  return ageMs >= 0 && ageMs <= maxAgeHours * 3600 * 1000;
}

function isExcludedLocation(item) {
  const location = normalize(item.contentSnippet || "");
  return EXCLUDED_COUNTRIES.some((country) => location.includes(country));
}

function isExcludedTitle(item) {
  const title = item.title || "";
  return EXCLUDED_TITLE_PATTERNS.some((pattern) => pattern.test(title));
}

// Check if a LinkedIn Jobs API job is truly remote.
// LinkedIn's own f_WT=2 filter is authoritative for "remote postings", but
// the location string shows the employer's HQ city ("Chennai, Tamil Nadu,
// India" on a fully remote role), so location alone cannot confirm remote.
// These markers let us reject the ones that are explicitly NOT remote.
const ONSITE_PATTERNS = [
  /\bon[\s-]?site\b/i,
  /\bon[\s-]?the[\s-]?ground\b/i,
  /\bhybrid\b/i,
  /\bin[\s-]?office\b/i,
  /\bin[\s-]?person\b/i,
  /\bdesk[\s-]?based\b/i,
  /\bstore[\s-]?based\b/i,
  /\bin[\s-]?building\b/i,
  // Field/store/driver roles are never remote
  /\bfield[\s-]?(sales|service|marketing|work|based|technician)\b/i,
  /\bdriver\b/i,
  /\bdelivery\b/i,
  /\bwarehouse\b/i,
  /\btechnician\b/i
];

// Explicit remote markers in the title or location.
const REMOTE_PATTERNS = [
  /\bremote\b/i,
  /\bwork[\s-]?from[\s-]?home\b/i,
  /\bwfh\b/i,
  /\banywhere\b/i,
  /\bworldwide\b/i,
  /\bglobal\b/i,
  /\bdistributed\b/i,
  /\btelecommute\b/i,
  /\bvirtual[\s-]?role\b/i,
  /\bunlimited\b/i,
  /\busa[\s-]?wide\b/i,
  /\bunited states\b/i
];

// Strong, unambiguous remote statements. Checked against the job body.
const BODY_REMOTE_PATTERNS = [
  /\bremote[\s-]?first\b/i,
  /\b100%\s+remote\b/i,
  /\bfully\s+remote\b/i,
  /\bwork\s+from\s+home\b/i,
  /\bfully\s+remote\s+work\b/i,
  /\bremote\s+work\s+environment\b/i,
  /\blocation:\s*remote\b/i,
  /\bremote\s+employee\b/i,
  /\bwork\s+remotely\b/i,
  /\banywhere\s+in\s+(the\s+)?(us|usa|world|worldwide|countries)\b/i,
  /\bvirtual\s+first\b/i
];

// Strong, unambiguous onsite statements. Checked against the job body.
const BODY_ONSITE_PATTERNS = [
  /\bon[\s-]?site\b/i,
  /\bhybrid\b/i,
  /\bin[\s-]?office\b/i,
  /\bin[\s-]?person\b/i,
  /\brelocation\s+(required|offered|assistance)\b/i,
  /\bcommute\s+to\s+(our|the)\s+(office|hub|site)\b/i,
  /\bvisiting\s+(our|the)\s+office\b/i,
  /\b\d+\s+days?\s+(per\s+week\s+)?in\s+(the\s+)?office\b/i
];

// Verdict on whether a job is remote:
//   "remote"  — confirmed remote
//   "onsite"  — confirmed NOT remote
//   "unknown" — no signal yet; needs the job body to decide
function remoteVerdict(item) {
  const requireRemote = (process.env.REQUIRE_REMOTE || "1") !== "0";
  if (!requireRemote) return "remote";

  const title = normalize(item.title || "");
  const location = normalize(item.contentSnippet || "");
  const head = `${title} | ${location}`;

  // Explicitly onsite / hybrid / in-office → not remote.
  if (ONSITE_PATTERNS.some((p) => p.test(head))) return "onsite";
  // Explicitly remote → remote.
  if (REMOTE_PATTERNS.some((p) => p.test(head))) return "remote";

  const body = normalize(item.description || "");
  if (body) {
    if (BODY_ONSITE_PATTERNS.some((p) => p.test(body))) return "onsite";
    if (BODY_REMOTE_PATTERNS.some((p) => p.test(body))) return "remote";
  }

  // No signal — the job body has not been fetched yet, or says nothing.
  return "unknown";
}

// --- Telegram ---

// Tracks Telegram failures across a cycle. A send failure must be visible:
// the cloud runner would otherwise report "success" every time while
// delivering nothing, which is how a revoked bot token went unnoticed.
let telegramFailures = 0;

// Where to send. A channel is addressed by @username or by its numeric id
// (channels always start with -100). Groups and DMs use the plain chat id.
// Accepts several targets separated by commas — the message goes to all of them.
function telegramTargets() {
  const raw = [
    process.env.CHANNEL_ID,
    process.env.CHANNEL_USERNAME,
    process.env.GROUP_ID
  ]
    .map((v) => (v || "").trim())
    .filter(Boolean)
    .join(",");

  return raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

async function sendTelegram(message) {
  if (process.env.DRY_RUN === "1") {
    console.log("DRY_RUN:", message.slice(0, 100));
    return true;
  }

  const token = (process.env.BOT_TOKEN || "").trim();
  const targets = telegramTargets();

  if (!token || targets.length === 0) {
    throw new Error("BOT_TOKEN or CHANNEL_ID/GROUP_ID missing");
  }

  const url = `https://api.telegram.org/bot${token}/sendMessage`;
  let sentAny = false;

  for (const chatId of targets) {
    let ok = false;
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        const payload = {
          chat_id: chatId,
          text: message,
          // disable_web_page_preview is the legacy flag; link_preview_options
          // is the current one. Sending both covers old and new API versions.
          disable_web_page_preview: true,
          link_preview_options: { is_disabled: true }
        };
        // Only the channel format contains HTML markup.
        if (process.env.TELEGRAM_FORMAT === "channel" && /<[a-z]/i.test(message)) {
          payload.parse_mode = "HTML";
        }
        await axios.post(url, payload, { timeout: 15000 });
        ok = true;
        break;
      } catch (err) {
        const retryAfter = err.response?.data?.parameters?.retry_after;
        if (err.response?.status === 429 && retryAfter) {
          await new Promise((r) => setTimeout(r, (retryAfter + 1) * 1000));
        } else if (attempt === 3) {
          const detail = err.response?.data?.description || err.message;
          console.log(`Telegram failed [${chatId}]:`, detail);
          telegramFailures++;
          // "chat not found" almost always means the bot is not in the chat —
          // for a channel it must be added as an admin with post rights.
          if (/not found|chat not found/i.test(String(detail))) {
            console.log(
              `  -> Bot cannot post to ${chatId}. For a channel, add the bot as an admin with "Post Messages" permission.`
            );
          }
        } else {
          await new Promise((r) => setTimeout(r, 2000));
        }
      }
    }
    if (ok) sentAny = true;
  }

  return sentAny;
}

function formatMessage(item, matchedKeywords) {
  const title = item.title || "LinkedIn Opportunity";
  const company = item.company || "";
  const summary = (item.contentSnippet || "").replace(/\s+/g, " ").trim().slice(0, 200);
  const type = (item.link || "").includes("/jobs/") ? "Job" : "Post";
  // Always use clean URL (no tracking params, normalised to www.linkedin.com)
  const cleanLink = urlKey(item.link);

  // Channels are read by many people, so use a scannable format with the role
  // as the headline and the link as a button.
  if (telegramTargets().length > 0 && process.env.TELEGRAM_FORMAT === "channel") {
    const lines = [];
    lines.push(`<b>${escapeHtml(title)}</b>`);
    if (company) lines.push(`🏢 ${escapeHtml(company)}`);
    if (summary) lines.push(`📍 ${escapeHtml(summary)}`);
    lines.push("");
    lines.push(`🔎 ${matchedKeywords.map(escapeHtml).join(", ")}`);
    lines.push(`🔗 <a href="${escapeHtml(cleanLink)}">View on LinkedIn</a>`);
    return lines.join("\n");
  }

  return [
    "LinkedIn Hiring Alert",
    "",
    `Type: ${type}`,
    `Title: ${title}`,
    company ? `Company: ${company}` : null,
    summary ? `Details: ${summary}` : null,
    `Keywords: ${matchedKeywords.join(", ")}`,
    `Link: ${cleanLink}`
  ].filter(Boolean).join("\n");
}

// Escape HTML special chars for Telegram's HTML parse mode.
function escapeHtml(str) {
  return String(str || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

// --- Daily Summary ---

async function maybeSendDailySummary(state) {
  if (process.env.DAILY_SUMMARY !== "1") return;
  const hour = Number(process.env.SUMMARY_HOUR || 22);
  const now = new Date();
  const today = getLocalDateKey();
  if (state.stats.lastSummaryDate === today) return;
  if (now.getHours() < hour) return;

  const msg = [
    "LinkedIn Daily Summary",
    `Date: ${today}`,
    `Cycles: ${state.stats.cyclesToday || 0}`,
    `Matched: ${state.stats.matchedToday || 0}`,
    `Sent: ${state.stats.sentToday || 0}`
  ].join("\n");

  const ok = await sendTelegram(msg);
  if (ok) {
    state.stats.lastSummaryDate = today;
    writeState(state);
  }
}

// --- Main cycle ---

async function runCycle() {
  const keywords = getKeywords();
  const maxPostAgeHours = Number(process.env.MAX_POST_AGE_HOURS || DEFAULT_MAX_POST_AGE_HOURS) || DEFAULT_MAX_POST_AGE_HOURS;
  const maxAlertsPerCycle = Number(process.env.MAX_ALERTS_PER_CYCLE || DEFAULT_MAX_ALERTS_PER_CYCLE) || DEFAULT_MAX_ALERTS_PER_CYCLE;

  const state = readState();
  state.stats = rollStatsDate(state.stats);

  // The "seen" list permanently suppresses any job that was ever rejected by
  // a filter. When a filter was wrong (the date-based age check rejected
  // ~293 jobs per cycle that were actually hours old), those jobs could never
  // come back. Clearing the list lets the corrected filters re-evaluate
  // everything. Jobs already alerted on stay protected by sentTitles.
  if (process.env.RESET_SEEN === "1") {
    console.log(`Resetting seen list (${Object.keys(state.seen || {}).length} entries)`);
    state.seen = {};
  }

  console.log(`\n=== Cycle at ${new Date().toISOString()} ===`);

  // Fetch LinkedIn Jobs API only (RSS disabled for cleaner remote filtering)
  const [rssItems, jobItems] = await Promise.all([
    Promise.resolve([]), // disabled
    fetchLinkedinJobs()
  ]);

  const allItems = [...jobItems];
  console.log(`Total raw items: ${allItems.length}`);

  // Dedup by URL key into a Map (same job from multiple queries = 1 entry)
  const uniqueByUrl = new Map();
  for (const item of allItems) {
    const uk = urlKey(item.link);
    if (uk && !uniqueByUrl.has(uk)) {
      uniqueByUrl.set(uk, item);
    }
  }
  console.log(`Unique by URL: ${uniqueByUrl.size}`);

  // Debug: count RSS vs Jobs and show first few URLs
  let rssCount = 0;
  let jobCount = 0;
  let sampleRss = [];
  let sampleJobs = [];
  for (const [uk, item] of uniqueByUrl) {
    const isRss = item.sourceFeed && item.sourceFeed.startsWith('http');
    if (isRss) {
      rssCount++;
      if (sampleRss.length < 3) sampleRss.push({ url: uk.slice(0, 60), source: item.sourceFeed?.slice(0, 40) });
    } else {
      jobCount++;
      if (sampleJobs.length < 3) sampleJobs.push({ url: uk.slice(0, 60), source: item.sourceFeed });
    }
  }
  console.log(`RSS posts: ${rssCount}, Jobs: ${jobCount}`);
  console.log(`Sample RSS:`, JSON.stringify(sampleRss));
  console.log(`Sample Jobs:`, JSON.stringify(sampleJobs));

  let sent = 0;
  let skippedSeen = 0;
  let skippedKeyword = 0;
  let skippedAge = 0;
  let skippedCountry = 0;
  let skippedTitlePattern = 0;
  let skippedTitle = 0;
  let skippedRemote = 0;
  const ageRejectSamples = [];
  // Cap on job-detail fetches per cycle — each one is an extra HTTP request
  // against LinkedIn's rate limiter. Separate budgets so the tool-based
  // searches (which REQUIRE the body) are not starved by remote checks.
  let detailBudget = Number(process.env.LINKEDIN_DETAIL_BUDGET || 12) || 12;
  let toolBudget = Number(process.env.LINKEDIN_TOOL_DETAIL_BUDGET || 12) || 12;

  for (const [uk, item] of uniqueByUrl) {
    if (sent >= maxAlertsPerCycle) break;

    // Skip if URL already seen
    if (state.seen[uk]) {
      skippedSeen++;
      continue;
    }

    // Age check (pass source to give RSS more lenient window)
    const itemIsRss = item.sourceFeed && item.sourceFeed.startsWith('http');
    if (!isWithinAge(item, maxPostAgeHours, item.sourceFeed)) {
      // Debug: log RSS items that fail age check
      if (itemIsRss) {
        console.log(`RSS age skip: ${(item.title || "").slice(0, 50)} | date: ${item.isoDate || item.pubDate || 'none'}`);
      } else if (ageRejectSamples.length < 8) {
        ageRejectSamples.push(`"${item.timeText || 'no-time'}" -> ${item.postedAt || '?'} | ${(item.title || "").slice(0, 34)}`);
      }
      skippedAge++;
      state.seen[uk] = 1;
      continue;
    }

    // Use the itemIsRss computed earlier

    // Location exclusion check - skip for RSS posts since location info is unreliable
    if (!itemIsRss && isExcludedLocation(item)) {
      skippedCountry++;
      state.seen[uk] = 1;
      continue;
    }

    // Title exclusion check (SEM, SEO, etc.) - skip for RSS posts
    if (!itemIsRss && isExcludedTitle(item)) {
      skippedTitlePattern++;
      state.seen[uk] = 1;
      continue;
    }

    // Title+company dedup (catches Sr./Senior/Lead variants). Checked before
    // the remote check so jobs we already alerted on never consume a job-detail
    // fetch - that budget is small and should go to real candidates.
    const tk = titleKey(item);
    if (state.sentTitles[tk]) {
      if (itemIsRss) {
        console.log(`RSS title dup skip: "${item.title}"`);
      }
      skippedTitle++;
      state.seen[uk] = 1;
      continue;
    }

    // Keyword match - RSS items skip this since query already has keywords
    let matched = [];
    if (!itemIsRss) {
      // For tool-based searches the tool name usually lives in the job body,
      // not the title — pull the full description before matching.
      if (TOOL_QUERIES.includes(item.query) && !item.description) {
        if (toolBudget > 0) {
          toolBudget--;
          item.description = await fetchJobDescription(item.link);
          item.descriptionChecked = true;
        } else {
          // No budget left to verify the tool mention — skip rather than alert
          // on an unverified match.
          skippedKeyword++;
          state.seen[uk] = 1;
          continue;
        }
      }
      // Only filter Jobs by keywords, not RSS posts
      matched = matchesKeywords(item, keywords);
      if (matched.length === 0) {
        skippedKeyword++;
        state.seen[uk] = 1;
        continue;
      }
      // Tool searches (Smartlead / Instantly / Apollo.io) need a matching
      // function term too — tool mention alone is not enough.
      if (!matchesToolGroup(item, matched)) {
        skippedKeyword++;
        state.seen[uk] = 1;
        continue;
      }
    } else {
      // For RSS posts, use a default matched keyword since query already has keywords
      matched = ['RSS hiring post'];
    }

    // Remote check - the authoritative signal ("Location: Remote US",
    // "100% remote work environment") lives in the job body, so fetch it
    // only for jobs whose title/location gives no clear answer.
    if (!itemIsRss) {
      let verdict = remoteVerdict(item);
      if (verdict === "unknown" && !item.descriptionChecked) {
        if (detailBudget > 0) {
          detailBudget--;
          item.description = await fetchJobDescription(item.link);
        }
        item.descriptionChecked = true;
        verdict = remoteVerdict(item);
      }
      if (verdict === "onsite") {
        skippedRemote++;
        state.seen[uk] = 1;
        continue;
      }
    }


    // Send alert
    const message = formatMessage(item, matched);
    if (itemIsRss) {
      console.log(`RSS SENDING: "${item.title}" | company: "${item.company || 'none'}" | key: "${tk}"`);
    }
    const ok = await sendTelegram(message);

    if (ok) {
      state.seen[uk] = 1;
      state.sentTitles[tk] = new Date().toISOString();
      state.stats.sentToday = (state.stats.sentToday || 0) + 1;
      sent++;
      writeState(state); // write after every send (crash-safe)
      console.log(`SENT [${sent}]: ${item.title}`);
      await new Promise((r) => setTimeout(r, 1200));
    }
  }

  state.stats.cyclesToday = (state.stats.cyclesToday || 0) + 1;
  state.stats.matchedToday = (state.stats.matchedToday || 0) + sent;
  writeState(state);

  if (ageRejectSamples.length) {
    console.log(`[age-rejects] ${ageRejectSamples.join(" ;; ")}`);
  }
  console.log(`Done: sent=${sent}, skipped(seen=${skippedSeen}, keyword=${skippedKeyword}, age=${skippedAge}, country=${skippedCountry}, titlePattern=${skippedTitlePattern}, remote=${skippedRemote}, titleDup=${skippedTitle})`);

  await maybeSendDailySummary(state);

  // A failed Telegram send must fail the process, so the scheduled run shows
  // as broken instead of quietly reporting success while delivering nothing.
  if (telegramFailures > 0) {
    console.log(`ERROR: ${telegramFailures} Telegram send(s) failed`);
    process.exitCode = 1;
  }
}

// --- Entry point ---

async function start() {
  console.log("LinkedIn notifier starting...");

  if (process.env.RUN_ONCE === "1") {
    await runCycle();
    return;
  }

  const pollSeconds = Number(process.env.LINKEDIN_POLL_SECONDS || DEFAULT_POLL_SECONDS) || DEFAULT_POLL_SECONDS;

  if (process.env.STARTUP_PING === "1") {
    await sendTelegram("LinkedIn notifier is live. Monitoring for jobs matching your keywords.");
  }

  await runCycle();
  setInterval(() => runCycle().catch((e) => console.log("Cycle error:", e.message)), pollSeconds * 1000);
  console.log(`Polling every ${pollSeconds}s.`);
}

start().catch((err) => {
  console.error("Fatal:", err.message);
  process.exit(1);
});
