const fs = require("fs");
const path = require("path");

const DATA_DIR = path.join(__dirname, "..", "data");
const NOTIFIED_FILE = path.join(DATA_DIR, "notified.json");

if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

const INCOME_ENDPOINTS = [
  "https://openapi.twse.com.tw/v1/opendata/t187ap06_L_ci",
  "https://openapi.twse.com.tw/v1/opendata/t187ap06_L_fh",
  "https://openapi.twse.com.tw/v1/opendata/t187ap06_L_bd",
  "https://openapi.twse.com.tw/v1/opendata/t187ap06_L_ins",
  "https://openapi.twse.com.tw/v1/opendata/t187ap06_L_mim",
  "https://www.tpex.org.tw/openapi/v1/mopsfin_t187ap06_O_ci",
];

const NEWS_ENDPOINTS = [
  { market: "上市", url: "https://openapi.twse.com.tw/v1/opendata/t187ap04_L" },
  { market: "上櫃", url: "https://www.tpex.org.tw/openapi/v1/mopsfin_t187ap04_O" },
];

function pick(row, keys, fallback = "N/A") {
  for (const k of keys) {
    if (row && row[k] !== undefined && row[k] !== null && String(row[k]).trim() !== "") {
      return String(row[k]).trim();
    }
  }
  return fallback;
}

async function fetchJson(url) {
  const res = await fetch(url, {
    headers: { "User-Agent": "Mozilla/5.0", Accept: "application/json" },
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  const text = await res.text();
  return text ? JSON.parse(text) : [];
}

function readNotified() {
  try {
    if (fs.existsSync(NOTIFIED_FILE)) {
      const arr = JSON.parse(fs.readFileSync(NOTIFIED_FILE, "utf-8"));
      if (Array.isArray(arr)) return arr;
    }
  } catch {}
  return [];
}

function isEarningsAnnouncement(title) {
  return /財務報告|財報|自結|損益|盈餘|營收/.test(title);
}

async function sendDiscord(webhookUrl, content) {
  const res = await fetch(webhookUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ content: content.slice(0, 1950) }),
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`Discord HTTP ${res.status}: ${await res.text()}`);
}

async function sendLine(token, toId, text) {
  const endpoint = toId
    ? "https://api.line.me/v2/bot/message/push"
    : "https://api.line.me/v2/bot/message/broadcast";
  const body = toId
    ? { to: toId, messages: [{ type: "text", text: text.slice(0, 4900) }] }
    : { messages: [{ type: "text", text: text.slice(0, 4900) }] };

  const res = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`LINE HTTP ${res.status}: ${await res.text()}`);
}

function formatMessage(items, header) {
  const lines = items.slice(0, 12).map(
    (m) => `• [${m.market}] ${m.code} ${m.name} | EPS: ${m.eps} | 營收: ${m.revenue}\n  ${m.title}\n  https://mops.twse.com.tw/mops/web/t05st01?co_id=${m.code}`
  );
  if (items.length > 12) {
    lines.push(`\n...本次還有 ${items.length - 12} 筆公告。`);
  }
  return `${header}\n\n${lines.join("\n")}`;
}

async function main() {
  const discordUrl = (process.env.DISCORD_WEBHOOK_URL || "").trim();
  const lineToken = (process.env.LINE_CHANNEL_ACCESS_TOKEN || "").trim();
  const lineToId = (process.env.LINE_TO_ID || "").trim();
  const watchSet = new Set(
    (process.env.WATCHLIST || "")
      .split(/[,，\s]+/)
      .map((s) => s.trim())
      .filter(Boolean)
  );
  const isManual = process.env.GITHUB_EVENT_NAME === "workflow_dispatch";

  // 1. Fetch latest financials for EPS & revenue lookup
  const finMap = {};
  const incomeResults = await Promise.allSettled(INCOME_ENDPOINTS.map(fetchJson));
  for (const r of incomeResults) {
    if (r.status !== "fulfilled" || !Array.isArray(r.value)) continue;
    for (const row of r.value) {
      const code = pick(row, ["公司代號", "SecuritiesCompanyCode"], "");
      if (!code) continue;
      finMap[code] = {
        revenue: pick(row, ["營業收入", "營業收入合計", "淨收益", "利息淨收益"]),
        eps: pick(row, ["基本每股盈餘（元）", "基本每股盈餘(元)"]),
      };
    }
  }

  // 2. Fetch latest announcements
  const allEarnings = [];
  const newsResults = await Promise.allSettled(
    NEWS_ENDPOINTS.map(async (ep) => ({ market: ep.market, rows: await fetchJson(ep.url) }))
  );
  for (const r of newsResults) {
    if (r.status !== "fulfilled" || !Array.isArray(r.value.rows)) continue;
    const { market, rows } = r.value;
    for (const m of rows) {
      const code = pick(m, ["公司代號", "SecuritiesCompanyCode"], "");
      const name = pick(m, ["公司名稱", "CompanyName"], "");
      const date = pick(m, ["發言日期", "Date"], "");
      const time = pick(m, ["發言時間", "Time"], "");
      const title = pick(m, ["主旨", "Subject"], "");
      if (!code || !title || !isEarningsAnnouncement(title)) continue;
      const fin = finMap[code] || {};
      allEarnings.push({
        id: `${date}_${time}_${code}`,
        market,
        date,
        time,
        code,
        name,
        title,
        revenue: fin.revenue || "尚未入表",
        eps: fin.eps || "尚未入表",
      });
    }
  }

  const notifiedList = readNotified();
  const notifiedSet = new Set(notifiedList);
  const newItems = allEarnings.filter((x) => !notifiedSet.has(x.id));

  console.log(`Found ${allEarnings.length} earnings announcements, ${newItems.length} new.`);

  if (newItems.length === 0) {
    if (isManual) {
      const testMsg = "📊 【雲端排程測試通知】GitHub Actions 連線正常！目前沒有未通知的新財報公告。";
      if (discordUrl) await sendDiscord(discordUrl, testMsg);
      if (lineToken) await sendLine(lineToken, lineToId, testMsg);
      console.log("Sent manual test message.");
    }
    return;
  }

  // Filter by watchlist if configured
  const filtered = watchSet.size > 0 ? newItems.filter((x) => watchSet.has(x.code)) : newItems;

  if (filtered.length > 0) {
    const msg = formatMessage(filtered, `📊 【台股即時財報通知】新公布 ${filtered.length} 筆`);
    if (discordUrl) {
      await sendDiscord(discordUrl, msg);
      console.log("Discord sent.");
    }
    if (lineToken) {
      await sendLine(lineToken, lineToId, msg);
      console.log("LINE sent.");
    }
  }

  // Record all seen IDs (keep latest 1000)
  const updated = [...notifiedList, ...newItems.map((x) => x.id)].slice(-1000);
  fs.writeFileSync(NOTIFIED_FILE, JSON.stringify(updated, null, 2), "utf-8");
  console.log("Updated data/notified.json.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
