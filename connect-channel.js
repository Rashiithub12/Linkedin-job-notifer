/**
 * One-command channel setup.
 *
 * After you add the bot to your channel as an admin, run:
 *   node connect-channel.js
 *
 * It finds your channel automatically, writes CHANNEL_ID + TELEGRAM_FORMAT
 * into .env, sends a test message, and restarts the notifier.
 */
require("dotenv").config();
const fs = require("fs");
const path = require("path");
const https = require("https");
const { execSync } = require("child_process");

const ENV_PATH = path.join(__dirname, ".env");
const token = (process.env.BOT_TOKEN || "").trim();

function api(method, params) {
  return new Promise((resolve) => {
    const qs = new URLSearchParams(params).toString();
    https
      .get(`https://api.telegram.org/bot${token}/${method}?${qs}`, (res) => {
        let body = "";
        res.on("data", (d) => (body += d));
        res.on("end", () => {
          try {
            resolve(JSON.parse(body));
          } catch {
            resolve({ ok: false, description: "unparseable response" });
          }
        });
      })
      .on("error", (e) => resolve({ ok: false, description: e.message }));
  });
}

// --- Find channels the bot can already see ---
async function findChannels() {
  const found = new Map();

  // Channel posts the bot has received
  const upd = await api("getUpdates", {
    limit: "100",
    allowed_updates: JSON.stringify(["channel_post"]),
    offset: "-100"
  });
  if (upd.ok) {
    for (const u of upd.result) {
      const chat = u.channel_post && u.channel_post.chat;
      if (chat && chat.type === "channel") found.set(chat.id, chat);
    }
  }

  // Channels whose username we already know
  const known = [process.env.CHANNEL_USERNAME, process.env.CHANNEL_ID]
    .map((v) => (v || "").trim())
    .filter(Boolean);
  for (const target of known) {
    const c = await api("getChat", { chat_id: target });
    if (c.ok && c.result.type === "channel") found.set(c.result.id, c.result);
  }

  return [...found.values()];
}

// --- Write / update a key in .env without disturbing anything else ---
function setEnvValue(key, value) {
  let content = "";
  if (fs.existsSync(ENV_PATH)) content = fs.readFileSync(ENV_PATH, "utf8");

  const line = `${key}=${value}`;
  const re = new RegExp(`^${key}=.*$`, "m");

  if (re.test(content)) {
    content = content.replace(re, line);
  } else {
    if (content && !content.endsWith("\n")) content += "\n";
    content += line + "\n";
  }

  fs.writeFileSync(ENV_PATH, content, "utf8");
}

async function main() {
  if (!token) {
    console.log("No BOT_TOKEN found in .env");
    return;
  }

  const me = await api("getMe", {});
  if (!me.ok) {
    console.log("Bot token rejected:", me.description);
    return;
  }
  console.log(`Bot: @${me.result.username}\n`);

  console.log("Looking for channels the bot can reach...");
  const channels = await findChannels();

  if (channels.length === 0) {
    console.log("No channels found yet.\n");
    console.log("One more step — add the bot to your channel:");
    console.log("  1. Open your channel");
    console.log("  2. Channel settings (top right) -> Administrators");
    console.log("  3. Add the bot: @" + me.result.username);
    console.log("  4. Give it the 'Post Messages' permission");
    console.log("\nThen run this command again:");
    console.log("  node connect-channel.js");
    return;
  }

  console.log(`Found ${channels.length} channel(s):\n`);
  for (const c of channels) {
    console.log(`  - ${c.title}`);
    console.log(`    id: ${c.id}${c.username ? `  |  @${c.username}` : ""}`);

    const member = await api("getChatMember", { chat_id: c.id, user_id: me.result.id });
    const status = member.ok ? member.result.status : "unknown";
    console.log(`    bot status: ${status}`);
  }

  // Use the first channel found
  const channel = channels[0];

  const member = await api("getChatMember", {
    chat_id: channel.id,
    user_id: me.result.id
  });
  if (!member.ok || member.result.status !== "administrator") {
    console.log(`\nThe bot is not an admin of "${channel.title}".`);
    console.log("Channel settings -> Administrators -> Add the bot (Post Messages).");
    return;
  }

  // Save the config
  setEnvValue("CHANNEL_ID", channel.id);
  setEnvValue("TELEGRAM_FORMAT", "channel");
  console.log(`\nSaved to .env:\n  CHANNEL_ID=${channel.id}\n  TELEGRAM_FORMAT=channel`);

  // Test message
  const test = await api("sendMessage", {
    chat_id: channel.id,
    text:
      "✅ <b>LinkedIn notifier connected</b>\n\n" +
      "This channel now receives remote GTM, Outbound and Clay job alerts.\n" +
      "Only remote roles — no SDR, RevOps or onsite jobs."
  });
  console.log(test.ok ? "\nTest message sent to the channel." : "\nTest send failed: " + test.description);

  // Restart the notifier so it picks up the new config
  try {
    execSync("npx pm2 restart linkedin-notifier --update-env", { stdio: "inherit" });
    console.log("\nNotifier restarted with the new channel settings.");
  } catch (e) {
    console.log("\nRestart failed — restart manually: npx pm2 restart linkedin-notifier --update-env");
  }
}

main();
