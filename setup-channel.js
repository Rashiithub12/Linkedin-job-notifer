/**
 * Channel setup helper.
 *
 * Verifies that the bot can post to a Telegram channel and sends a test
 * message. Channels need two things:
 *   1. The bot must be added to the channel as an ADMIN with "Post Messages".
 *   2. The channel must be addressed by @username or by its numeric id
 *      (channels always start with -100).
 *
 * Usage:
 *   node setup-channel.js @yourchannel          # check + test message
 *   node setup-channel.js -1001234567890        # same, by numeric id
 *
 * Set CHANNEL_ID in .env to make the notifier post there permanently.
 */
require("dotenv").config();
const https = require("https");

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

async function main() {
  const target = (process.argv[2] || "").trim();
  if (!token) {
    console.log("No BOT_TOKEN found in .env");
    return;
  }
  if (!target) {
    console.log("Usage: node setup-channel.js @channelusername | -1001234567890");
    console.log("\nTo find your channel id: open the channel in Telegram, or");
    console.log("forward a channel post to @userinfobot — it replies with the id.");
    return;
  }

  const me = await api("getMe", {});
  if (!me.ok) {
    console.log("Bot token rejected:", me.description);
    return;
  }
  console.log(`Bot: @${me.result.username}\n`);

  const chat = await api("getChat", { chat_id: target });
  if (!chat.ok) {
    console.log(`Cannot reach ${target}: ${chat.description}`);
    console.log("\nFixes:");
    console.log("  - Add the bot to the channel as an admin (Post Messages).");
    console.log("  - If it is a private channel, forward a post to @userinfobot");
    console.log("    to get its -100... id, then pass that id instead.");
    return;
  }

  const c = chat.result;
  console.log(`Channel found: ${c.title}`);
  if (c.username) console.log(`Username: @${c.username}`);
  console.log(`Id: ${c.id}`);
  console.log(`Type: ${c.type}`);

  if (c.type !== "channel") {
    console.log("\nNote: that is a group, not a channel. It still works — the");
    console.log("notifier can post to groups and channels the same way.");
  }

  const member = await api("getChatMember", {
    chat_id: target,
    user_id: me.result.id
  });
  const status = member.ok ? member.result.status : "unknown";
  console.log(`Bot status: ${status}`);
  if (status !== "administrator" && c.type === "channel") {
    console.log("\nThe bot must be an ADMIN of the channel to post.");
    console.log("Channel settings -> Administrators -> Add the bot, with Post Messages.");
    return;
  }

  const test = await api("sendMessage", {
    chat_id: target,
    text:
      "✅ LinkedIn notifier is connected.\n\n" +
      "This is a test message. Job alerts will arrive here automatically."
  });

  if (test.ok) {
    console.log("\nTest message sent successfully.");
    console.log(`\nAdd to .env:\nCHANNEL_ID=${c.id}`);
    if (c.username) console.log(`CHANNEL_USERNAME=@${c.username}`);
  } else {
    console.log("\nTest send failed:", test.description);
  }
}

main();
