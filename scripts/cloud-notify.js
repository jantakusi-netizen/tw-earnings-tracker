const fs = require("fs");
const path = require("path");

const ROOT_DIR = path.join(__dirname, "..");
const DATA_DIR = path.join(ROOT_DIR, "data");
const PUBLIC_DIR = path.join(ROOT_DIR, "public");
const NOTIFIED_FILE = path.join(DATA_DIR, "notified.json");
const HISTORY_FILE = path.join(DATA_DIR, "history.json");
const REV_HIGHS_FILE = path.join(DATA_DIR, "revenue-highs.json");
const PROFILES_FILE = path.join(DATA_DIR, "profiles.json");
const PUBLIC_DATA_FILE = path.join(PUBLIC_DIR, "data.json");

if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
if (!fs.existsSync(PUBLIC_DIR)) fs.mkdirSync(PUBLIC_DIR, { recursive: true });

const INCOME_ENDPOINTS = [
  { market: "上市", url: "https://openapi.twse.com.tw/v1/opendata/t187ap06_L_ci" },
  { market: "上市", url: "https://openapi.twse.com.tw/v1/opendata/t187ap06_L_fh" },
  { market: "上市", url: "https://openapi.twse.com.tw/v1/opendata/t187ap06_L_bd" },
  { market: "上市", url: "https://openapi.twse.com.tw/v1/opendata/t187ap06_L_ins" },
  { market: "上市", url: "https://openapi.twse.com.tw/v1/opendata/t187ap06_L_mim" },
  { market: "上櫃", url: "https://www.tpex.org.tw/openapi/v1/mopsfin_t187ap06_O_ci" },
];

const NEWS_ENDPOINTS = [
  { market: "上市", url: "https://openapi.twse.com.tw/v1/opendata/t187ap04_L" },
  { market: "上櫃", url: "https://www.tpex.org.tw/openapi/v1/mopsfin_t187ap04_O" },
];

const REVENUE_URL = "https://openapi.twse.com.tw/v1/opendata/t187ap05_L";
const TPEX_REVENUE_URL = "https://www.tpex.org.tw/openapi/v1/mopsfin_t187ap05_O";
const MARGIN_URL = "https://openapi.twse.com.tw/v1/opendata/t187ap17_L";
const BASIC_TWSE_URL = "https://openapi.twse.com.tw/v1/opendata/t187ap03_L";
const BASIC_TPEX_URL = "https://www.tpex.org.tw/openapi/v1/mopsfin_t187ap03_O";
const MI_INDEX_URL = "https://openapi.twse.com.tw/v1/exchangeReport/MI_INDEX";
const STOCK_DAY_ALL_URL = "https://openapi.twse.com.tw/v1/exchangeReport/STOCK_DAY_ALL";
const TPEX_QUOTES_URL = "https://www.tpex.org.tw/openapi/v1/tpex_mainboard_quotes";

function pick(row, keys, fallback = "") {
  for (const k of keys) {
    if (row && row[k] !== undefined && row[k] !== null && String(row[k]).trim() !== "") {
      return String(row[k]).trim();
    }
  }
  return fallback;
}

async function fetchJson(url, retries = 2) {
  let lastErr;
  for (let i = 0; i <= retries; i++) {
    try {
      const res = await fetch(url, {
        headers: { "User-Agent": "Mozilla/5.0", Accept: "application/json" },
        signal: AbortSignal.timeout(25000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
      const text = await res.text();
      return text ? JSON.parse(text) : [];
    } catch (err) {
      lastErr = err;
      if (i < retries) await new Promise((r) => setTimeout(r, 1200));
    }
  }
  throw lastErr;
}

function readJsonSafe(file, fallback) {
  try {
    if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, "utf-8"));
  } catch {}
  return fallback;
}

function rocDateToIso(rocStr) {
  const parts = String(rocStr || "").trim().split("/");
  if (parts.length !== 3) return null;
  const y = Number(parts[0]) + 1911;
  return `${y}-${parts[1].padStart(2, "0")}-${parts[2].padStart(2, "0")}`;
}

function toNum(v) {
  const n = Number(String(v || "").replace(/,/g, ""));
  return Number.isNaN(n) ? null : n;
}

function getRecentMonthDates(count = 4) {
  const dates = [];
  const now = new Date();
  for (let i = count - 1; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    dates.push(`${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}01`);
  }
  return dates;
}

const Y2000_TS = 946684800; // 2000-01-01 UTC

async function fetchTaiexKline() {
  try {
    const y = await fetchYahooChart("^TWII", "2000");
    if (y && y.kline && y.kline.length) return y.kline;
  } catch {}
  const map = new Map();
  for (const d of getRecentMonthDates(4)) {
    try {
      const json = await fetchJson(`https://www.twse.com.tw/indicesReport/MI_5MINS_HIST?response=json&date=${d}`);
      if (json && Array.isArray(json.data)) {
        for (const row of json.data) {
          const time = rocDateToIso(row[0]);
          const open = toNum(row[1]), high = toNum(row[2]), low = toNum(row[3]), close = toNum(row[4]);
          if (time && open && high && low && close) map.set(time, { time, open, high, low, close, volume: 0 });
        }
      }
    } catch {}
  }
  return Array.from(map.values()).sort((a, b) => a.time.localeCompare(b.time));
}

async function fetchStockKline(code) {
  const map = new Map();
  for (const d of getRecentMonthDates(3)) {
    try {
      const json = await fetchJson(`https://www.twse.com.tw/exchangeReport/STOCK_DAY?response=json&date=${d}&stockNo=${encodeURIComponent(code)}`);
      if (json && Array.isArray(json.data)) {
        for (const row of json.data) {
          const time = rocDateToIso(row[0]);
          const shares = toNum(row[1]);
          const open = toNum(row[3]);
          const high = toNum(row[4]);
          const low = toNum(row[5]);
          const close = toNum(row[6]);
          if (time && open && high && low && close) {
            map.set(time, { time, open, high, low, close, volume: shares ? Math.round(shares / 1000) : 0 });
          }
        }
      }
    } catch {}
  }
  return Array.from(map.values()).sort((a, b) => a.time.localeCompare(b.time));
}

async function fetchYahooChart(symbol, range = "4mo") {
  const p2 = Math.floor(Date.now() / 1000);
  const query = range === "2000" ? `period1=${Y2000_TS}&period2=${p2}&interval=1d` : `range=${range}&interval=1d`;
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?${query}`;
  const json = await fetchJson(url);
  const res = json?.chart?.result?.[0];
  if (!res) return null;
  const meta = res.meta || {};
  const ts = res.timestamp || [];
  const q = res.indicators?.quote?.[0] || {};
  const klineMap = new Map();
  for (let i = 0; i < ts.length; i++) {
    const o = q.open?.[i], h = q.high?.[i], l = q.low?.[i], c = q.close?.[i], v = q.volume?.[i];
    if (o != null && h != null && l != null && c != null && o > 0 && h > 0 && l > 0 && c > 0) {
      const time = new Date(ts[i] * 1000).toISOString().slice(0, 10);
      klineMap.set(time, {
        time,
        open: Number(o.toFixed(2)),
        high: Number(h.toFixed(2)),
        low: Number(l.toFixed(2)),
        close: Number(c.toFixed(2)),
        volume: v ? Math.round(v) : 0,
      });
    }
  }
  const kline = Array.from(klineMap.values()).sort((a, b) => a.time.localeCompare(b.time));
  const last = kline[kline.length - 1] || {};
  const prevClose = meta.chartPreviousClose || (kline.length > 1 ? kline[kline.length - 2].close : last.close) || 0;
  const price = meta.regularMarketPrice || last.close || 0;
  const change = prevClose ? Number((price - prevClose).toFixed(2)) : 0;
  const pct = prevClose ? Number(((change / prevClose) * 100).toFixed(2)) : 0;
  return { price: Number(price.toFixed(2)), change, pct, kline, last };
}

async function fetchIntraday(symbol, interval = "5m") {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=1d&interval=${interval}`;
  const json = await fetchJson(url);
  const res = json?.chart?.result?.[0];
  if (!res) return null;
  const meta = res.meta || {};
  const ts = res.timestamp || [];
  const q = res.indicators?.quote?.[0] || {};
  const points = [];
  for (let i = 0; i < ts.length; i++) {
    const c = q.close?.[i], v = q.volume?.[i];
    if (c != null) {
      points.push({
        time: ts[i] + 8 * 3600, // UTC+8 display in LightweightCharts
        value: Number(c.toFixed(2)),
        volume: v ? Math.round(v) : 0,
      });
    }
  }
  const prevClose = meta.chartPreviousClose || meta.previousClose || (points[0]?.value || 0);
  const price = meta.regularMarketPrice || (points[points.length - 1]?.value || 0);
  const change = prevClose ? Number((price - prevClose).toFixed(2)) : 0;
  const pct = prevClose ? Number(((change / prevClose) * 100).toFixed(2)) : 0;
  return { price: Number(price.toFixed(2)), prevClose: Number(prevClose.toFixed(2)), change, pct, points };
}

async function fetchSecFilings() {
  const url = "https://www.sec.gov/cgi-bin/browse-edgar?action=getcurrent&type=10-Q&company=&dateb=&owner=include&start=0&count=25&output=atom";
  const res = await fetch(url, {
    headers: { "User-Agent": "TwEarningsTracker/1.0 (github-pages-demo)" },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) return [];
  const xml = await res.text();
  const entries = [];
  const matches = xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g);
  for (const m of matches) {
    const block = m[1];
    const title = (block.match(/<title[^>]*>([\s\S]*?)<\/title>/)?.[1] || "").replace(/&amp;/g, "&").trim();
    const link = block.match(/<link[^>]*href="([^"]+)"/)?.[1] || "";
    const updated = (block.match(/<updated>([\s\S]*?)<\/updated>/)?.[1] || "").slice(0, 10);
    if (title) entries.push({ title, link, date: updated });
  }
  return entries;
}

async function fetchUsMarketData() {
  const indexDefs = [
    { symbol: "^GSPC", name: "S&P 500 標普500" },
    { symbol: "^IXIC", name: "NASDAQ 那斯達克" },
    { symbol: "^DJI", name: "Dow Jones 道瓊工業" },
    { symbol: "^SOX", name: "費城半導體 SOX" },
    { symbol: "^VIX", name: "VIX 恐慌指數" },
  ];
  const stockDefs = [
    { symbol: "NVDA", name: "NVIDIA 輝達", category: "美股" },
    { symbol: "AAPL", name: "Apple 蘋果", category: "美股" },
    { symbol: "MSFT", name: "Microsoft 微軟", category: "美股" },
    { symbol: "GOOGL", name: "Alphabet (Google)", category: "美股" },
    { symbol: "AMZN", name: "Amazon 亞馬遜", category: "美股" },
    { symbol: "META", name: "Meta Platforms", category: "美股" },
    { symbol: "TSLA", name: "Tesla 特斯拉", category: "美股" },
    { symbol: "TSM", name: "TSMC ADR 台積電", category: "美股" },
    { symbol: "AMD", name: "AMD 超微", category: "美股" },
    { symbol: "AVGO", name: "Broadcom 博通", category: "美股" },
    { symbol: "MU", name: "Micron 美光", category: "美股" },
    { symbol: "PLTR", name: "Palantir", category: "美股" },
    { symbol: "INTC", name: "Intel 英特爾", category: "美股" },
    { symbol: "NFLX", name: "Netflix 網飛", category: "美股" },
    { symbol: "SPY", name: "SPDR S&P 500 ETF", category: "美股ETF" },
    { symbol: "QQQ", name: "Invesco QQQ (那指100)", category: "美股ETF" },
    { symbol: "SOXX", name: "iShares 費半 ETF", category: "美股ETF" },
    { symbol: "SMH", name: "VanEck 半導體 ETF", category: "美股ETF" },
  ];

  const indices = [];
  const klines = {};
  const stocks = [];

  const idxRes = await Promise.allSettled(
    indexDefs.map(async (d) => ({ d, data: await fetchYahooChart(d.symbol, ["^GSPC", "^IXIC", "^SOX"].includes(d.symbol) ? "2000" : "1mo") }))
  );
  for (const r of idxRes) {
    if (r.status === "fulfilled" && r.value.data) {
      const { d, data } = r.value;
      indices.push({
        symbol: d.symbol,
        name: d.name,
        close: data.price,
        dir: data.change >= 0 ? "+" : "-",
        points: `${data.change >= 0 ? "+" : ""}${data.change}`,
        pct: data.pct,
      });
      if (d.symbol === "^GSPC") klines["^GSPC"] = data.kline;
      if (d.symbol === "^IXIC") klines["^IXIC"] = data.kline;
      if (d.symbol === "^SOX") klines["^SOX"] = data.kline;
    }
  }

  const stkRes = await Promise.allSettled(stockDefs.map(async (d) => ({ d, data: await fetchYahooChart(d.symbol, "5y") })));
  for (const r of stkRes) {
    if (r.status === "fulfilled" && r.value.data) {
      const { d, data } = r.value;
      klines[d.symbol] = data.kline;
      stocks.push({
        code: d.symbol,
        name: d.name,
        market: "美股",
        category: d.category,
        price: {
          date: data.last?.time || "",
          open: data.last?.open || "-",
          high: data.last?.high || "-",
          low: data.last?.low || "-",
          close: data.price,
          change: data.change,
          pct: data.pct,
          volume: data.last?.volume || 0,
        },
      });
    }
  }

  let secFilings = [];
  try {
    secFilings = await fetchSecFilings();
  } catch {}

  return { indices, klines, stocks, secFilings };
}

function isEarningsAnnouncement(title) {
  return /財務報告|財報|自結|損益|盈餘|營收|法說會|法人說明會|業績發表會/.test(title);
}

function makeMopsStrPdfUrl(fileName) {
  if (!fileName) return "";
  return `https://mopsov.twse.com.tw/server-java/FileDownLoad?step=9&filePath=/home/html/nas/STR/&fileName=${encodeURIComponent(fileName)}&functionName=t100sb02_1`;
}

async function fetchProductMix(code) {
  try {
    const res = await fetch(`https://djinfo.cathaysec.com.tw/Z/ZC/ZCA/ZCA_${encodeURIComponent(code)}.djhtm`, {
      headers: { "User-Agent": "Mozilla/5.0" },
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) return null;
    const html = new TextDecoder("big5").decode(await res.arrayBuffer());
    const m = html.match(/營收比重[\s\S]*?<td[^>]*>([\s\S]*?)<\/td>/i);
    if (!m) return null;
    const raw = m[1].replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
    const yearMatch = raw.match(/\((\d{4}年?)\)/);
    const year = yearMatch ? yearMatch[1] : "";
    const cleaned = raw.replace(/\(\d{4}年?\)/, "").trim();
    const items = [];
    for (const part of cleaned.split(/[、,，]/)) {
      const pm = part.trim().match(/^(.+?)\s*([\d.]+)%$/);
      if (pm) {
        const pct = Number(pm[2]);
        if (!Number.isNaN(pct) && pct > 0) items.push({ name: pm[1].trim(), pct });
      }
    }
    if (!items.length) return null;
    items.sort((a, b) => b.pct - a.pct);
    return { year, items };
  } catch {}
  return null;
}

async function fetchMainBusiness(code) {
  try {
    const res = await fetch("https://mopsov.twse.com.tw/mops/web/ajax_t05st03", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": "Mozilla/5.0" },
      body: `encodeURIComponent=1&step=1&firstin=1&off=1&TYPEK=all&co_id=${encodeURIComponent(code)}`,
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) return "";
    const html = await res.text();
    const m = html.match(/主要經營業務<\/th>\s*<td[^>]*>([\s\S]*?)<\/td>/i);
    if (m) return m[1].replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
  } catch {}
  return "";
}

async function fetchAllConferences() {
  const now = new Date();
  const tasks = [];
  for (let i = 0; i < 6; i++) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const rocY = d.getFullYear() - 1911;
    const mo = String(d.getMonth() + 1).padStart(2, "0");
    for (const tk of [
      { market: "上市", typek: "sii" },
      { market: "上櫃", typek: "otc" },
    ]) {
      tasks.push({ rocY, mo, ...tk });
    }
  }

  const strip = (s) => String(s || "").replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
  const byStock = {};
  const allList = [];
  const seenKey = new Set();

  const results = await Promise.allSettled(
    tasks.map(async (t) => {
      const res = await fetch("https://mopsov.twse.com.tw/mops/web/ajax_t100sb02_1", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": "Mozilla/5.0" },
        body: `encodeURIComponent=1&step=1&firstin=1&off=1&TYPEK=${t.typek}&year=${t.rocY}&month=${t.mo}&co_id=`,
        signal: AbortSignal.timeout(20000),
      });
      if (!res.ok) return [];
      const html = await res.text();
      const rows = [...html.matchAll(/<tr[^>]*data-type='body'[^>]*>([\s\S]*?)<\/tr>/gi)];
      const parsed = [];
      for (const m of rows) {
        const tds = [...m[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((x) => x[1]);
        if (tds.length < 8) continue;
        const code = strip(tds[0]);
        const name = strip(tds[1]);
        const date = strip(tds[2]);
        const time = strip(tds[3]);
        const location = strip(tds[4]);
        const summary = strip(tds[5]);
        const pdfCh = tds[6].match(/([0-9A-Za-z_]+\.pdf)/i)?.[1] || "";
        const pdfEn = tds[7].match(/([0-9A-Za-z_]+\.pdf)/i)?.[1] || "";
        if (!code) continue;
        parsed.push({
          code,
          name,
          market: t.market,
          date,
          time,
          location,
          summary,
          pdfCh,
          pdfEn,
          pdfChUrl: makeMopsStrPdfUrl(pdfCh),
          pdfEnUrl: makeMopsStrPdfUrl(pdfEn),
        });
      }
      return parsed;
    })
  );

  for (const r of results) {
    if (r.status !== "fulfilled") continue;
    for (const item of r.value) {
      const key = `${item.code}_${item.date}_${item.pdfCh}`;
      if (seenKey.has(key)) continue;
      seenKey.add(key);
      allList.push(item);
      if (item.pdfChUrl) {
        if (!byStock[item.code] || item.date.localeCompare(byStock[item.code].date) > 0) {
          byStock[item.code] = item;
        }
      }
    }
  }

  allList.sort((a, b) => b.date.localeCompare(a.date));
  return { byStock, list: allList.slice(0, 350) };
}

async function fetchCompanyPdfInfo(code, confByStock = {}) {
  const rocYear = new Date().getFullYear() - 1911;
  const out = { directConfPdf: confByStock[code]?.pdfChUrl || "", reportFilename: "" };
  if (!out.directConfPdf) {
    try {
      const r1 = await fetch("https://mopsov.twse.com.tw/mops/web/ajax_t100sb07_1", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": "Mozilla/5.0" },
        body: `encodeURIComponent=1&step=1&firstin=1&off=1&TYPEK=all&co_id=${encodeURIComponent(code)}&year=${rocYear}`,
        signal: AbortSignal.timeout(12000),
      });
      if (r1.ok) {
        const html = await r1.text();
        const fn = html.match(/([0-9A-Za-z_]+\.pdf)/i)?.[1];
        if (fn) out.directConfPdf = makeMopsStrPdfUrl(fn);
      }
    } catch {}
  }
  try {
    const r2 = await fetch("https://doc.twse.com.tw/server-java/t57sb01", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": "Mozilla/5.0" },
      body: `id=&key=&step=1&co_id=${encodeURIComponent(code)}&year=${rocYear}&seamon=&mtype=A&dtype=`,
      signal: AbortSignal.timeout(12000),
    });
    if (r2.ok) {
      const buf = await r2.arrayBuffer();
      const html = new TextDecoder("big5").decode(buf);
      const allFiles = [...html.matchAll(/readfile2\("A","[^"]+","([^"]+_AI1\.pdf)"\)/gi)].map((x) => x[1]);
      if (allFiles.length) out.reportFilename = allFiles[allFiles.length - 1];
    }
  } catch {}
  return out;
}

function analyzeAnnouncement(m, pdfInfo = {}) {
  const text = String(m.summary || "").replace(/\r\n/g, "\n");
  const title = String(m.title || "");
  const isConf = /法說會|法人說明會|業績發表會/.test(title);

  // Extract URLs inside announcement
  const urls = [...new Set((text.match(/https?:\/\/[^\s)）>」]+/g) || []))];

  // Extract key metrics / dates
  const metrics = [];
  const epsM = text.match(/(?:基本每股盈餘|每股盈餘|EPS)[^0-9\-]*([\-]?\d+(?:\.\d+)?)\s*元?/i);
  if (epsM) metrics.push(`EPS ${epsM[1]} 元`);
  const revM = text.match(/(?:營業收入|合併營收|營收)[^0-9\-]*([\d,]+(?:\.\d+)?)\s*(?:仟元|千元|萬元|億元)?/);
  if (revM) metrics.push(`營收 ${revM[1]}`);
  const yoyM = text.match(/(?:年增|較去年同期|YoY)[^0-9\-+]*([+\-]?\d+(?:\.\d+)?%)/i);
  if (yoyM) metrics.push(`YoY ${yoyM[1]}`);
  const dateM = text.match(/(?:召開法人說明會之日期|法說會日期|開會日期)[：:\s]*([^\n;；]+)/);
  if (dateM) metrics.push(`日期: ${dateM[1].trim()}`);

  // Clean and extract top meaningful bullet sentences
  const rawLines = text
    .split(/[\n]+/)
    .map((s) => s.replace(/^\d+[\.、．]\s*/, "").trim())
    .filter((s) => s.length > 6 && !/^(事實發生日|發生緣由|因應措施|其他應敘明事項)\s*[:：]?\s*(無|不適用|NA)\.?$/i.test(s))
    .filter((s) => !/[:：]\s*(無|不適用)\.?$/.test(s));

  const bullets = rawLines.slice(0, 4).map((s) => (s.length > 110 ? s.slice(0, 110) + "..." : s));
  const tag = isConf ? "🎤 法說會" : (/創新高|成長|增加/.test(title + text) ? "📈 業績成長" : /虧損|衰退|更正/.test(title + text) ? "⚠️ 重點關注" : "📄 財報公告");

  return {
    tag,
    isConf,
    metrics,
    bullets,
    urls,
    directConfPdf: pdfInfo.directConfPdf || "",
    reportFilename: pdfInfo.reportFilename || "",
  };
}

async function computeRevenueHighs(revRows) {
  const saved = readJsonSafe(REV_HIGHS_FILE, {});
  const validRows = revRows.filter((r) => Number(r.month) >= 11511);
  if (!validRows.length) return saved;

  const targetMonth = validRows[0].month;
  // Filter strong double-growth candidates (MoM > 0, YoY > 0, CumYoY > 0, current > YTD avg)
  const candidates = validRows
    .filter((r) => r.mom > 0 && r.yoy > 0 && r.rev > 0)
    .sort((a, b) => b.yoy - a.yoy);

  // If this month already has verified highs, merge/update without hammering FinMind
  const existingMonth = saved[targetMonth] || [];
  const verifiedSet = new Set(existingMonth.filter((x) => x.verifiedHistory).map((x) => x.code));
  const resultsMap = new Map(existingMonth.map((x) => [x.code, x]));

  const toVerify = candidates.filter((c) => !verifiedSet.has(c.code)).slice(0, 35);
  for (const c of toVerify) {
    let isAllTimeHigh = false;
    let peakYears = 0;
    try {
      const url = `https://api.finmindtrade.com/api/v4/data?dataset=TaiwanStockMonthRevenue&data_id=${encodeURIComponent(c.code)}&start_date=2015-01-01`;
      const json = await fetchJson(url, 1);
      if (json.status === 200 && Array.isArray(json.data) && json.data.length > 1) {
        const targetYear = Math.floor(Number(c.month) / 100) + 1911;
        const targetMo = Number(c.month) % 100;
        const prevRevs = json.data
          .filter((d) => !(d.revenue_year === targetYear && d.revenue_month === targetMo))
          .map((d) => Number(d.revenue) / 1000); // convert to 仟元
        if (prevRevs.length > 0) {
          const maxPrev = Math.max(...prevRevs);
          if (c.rev >= maxPrev * 0.999) {
            isAllTimeHigh = true;
            peakYears = Math.max(1, new Date().getFullYear() - json.data[0].revenue_year);
          }
        }
      }
    } catch {}
    resultsMap.set(c.code, {
      ...c,
      verifiedHistory: true,
      isAllTimeHigh,
      peakYears,
    });
  }

  // Also keep top 60 double-growth stocks for that month
  for (const c of candidates.slice(0, 60)) {
    if (!resultsMap.has(c.code)) {
      resultsMap.set(c.code, { ...c, verifiedHistory: false, isAllTimeHigh: false, peakYears: 0 });
    }
  }

  saved[targetMonth] = Array.from(resultsMap.values()).sort((a, b) => {
    if (a.isAllTimeHigh !== b.isAllTimeHigh) return a.isAllTimeHigh ? -1 : 1;
    return b.yoy - a.yoy;
  });
  fs.writeFileSync(REV_HIGHS_FILE, JSON.stringify(saved, null, 2), "utf-8");
  return saved;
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

const DASHBOARD_URL = "https://jantakusi-netizen.github.io/tw-earnings-tracker/";

function formatMessage(items, header) {
  const lines = items.slice(0, 8).map((m) => {
    const a = m.analysis || analyzeAnnouncement(m);
    const hl = a.metrics.length ? `\n  📌 劃重點: ${a.metrics.join(" | ")}` : (a.bullets[0] ? `\n  📌 劃重點: ${a.bullets[0]}` : "");
    const pdfLine = a.directConfPdf
      ? `\n  🎤 法說簡報PDF直連: ${a.directConfPdf}`
      : "";
    return `• [${m.market}] ${m.code} ${m.name} (${a.tag}) | EPS: ${m.eps} | 營收: ${m.revenue}\n  ${m.title}${hl}${pdfLine}\n  📑 看財報PDF與K線: ${DASHBOARD_URL}?stock=${encodeURIComponent(m.code)}`;
  });
  if (items.length > 8) {
    lines.push(`\n...本次還有 ${items.length - 8} 筆公告。`);
  }
  lines.push(`\n🌐 完整大盤與財報看板：\n${DASHBOARD_URL}`);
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
  const prevPublic = readJsonSafe(PUBLIC_DATA_FILE, {});
  const errors = [];

  // 1. Fetch latest financials (seed with previous data so transient 525/timeout doesn't wipe OTC/listed data)
  const financials = {};
  for (const prev of prevPublic.financialsList || []) {
    if (prev && prev.code) financials[prev.code] = prev;
  }
  const incomeResults = await Promise.allSettled(
    INCOME_ENDPOINTS.map(async (ep) => ({ ep, rows: await fetchJson(ep.url) }))
  );
  for (const r of incomeResults) {
    if (r.status !== "fulfilled") {
      errors.push(r.reason?.message || "Income fetch failed");
      continue;
    }
    const { ep, rows } = r.value;
    if (!Array.isArray(rows)) continue;
    for (const row of rows) {
      const code = pick(row, ["公司代號", "SecuritiesCompanyCode"]);
      if (!code) continue;
      financials[code] = {
        ...financials[code],
        code,
        name: pick(row, ["公司名稱", "CompanyName"], financials[code]?.name || ""),
        market: ep.market,
        year: pick(row, ["年度", "Year"]),
        season: pick(row, ["季別", "Season"]),
        revenue: pick(row, ["營業收入", "營業收入合計", "淨收益", "利息淨收益"], "N/A"),
        grossProfit: pick(row, ["營業毛利（毛損）淨額", "營業毛利（毛損）", "營業毛利(毛損)"], ""),
        opIncome: pick(row, ["營業利益（損失）", "營業利益(損失)", "營業利益"], ""),
        nonOpIncome: pick(row, ["營業外收入及支出", "營業外損益"], ""),
        preTaxIncome: pick(row, ["稅前淨利（淨損）", "稅前淨利(淨損)", "繼續營業單位稅前淨利（淨損）"], ""),
        netIncome: pick(row, ["稅後淨利", "本期淨利（淨損）", "本期淨利(淨損)", "本期稅後淨利（淨損）"], "N/A"),
        eps: pick(row, ["基本每股盈餘（元）", "基本每股盈餘(元)"], "N/A"),
      };
    }
  }

  const allRevRows = [];
  for (const revEndpoint of [
    { market: "上市", url: REVENUE_URL },
    { market: "上櫃", url: TPEX_REVENUE_URL },
  ]) {
    try {
      const revRows = await fetchJson(revEndpoint.url);
      if (Array.isArray(revRows)) {
        for (const r of revRows) {
          const code = pick(r, ["公司代號"]);
          if (!code) continue;
          const name = pick(r, ["公司名稱"]);
          const month = pick(r, ["資料年月"]);
          const rev = toNum(pick(r, ["營業收入-當月營收"])) || 0;
          const mom = toNum(pick(r, ["營業收入-上月比較增減(%)"])) || 0;
          const yoy = toNum(pick(r, ["營業收入-去年同月增減(%)"])) || 0;
          const cumYoy = toNum(pick(r, ["累計營業收入-前期比較增減(%)"])) || 0;
          const note = pick(r, ["備註"], "");
          if (!financials[code]) {
            financials[code] = { code, name, market: revEndpoint.market, revenue: "N/A", netIncome: "N/A", eps: "N/A" };
          }
          financials[code].monthlyRevenue = pick(r, ["營業收入-當月營收"], "");
          financials[code].monthlyMoM = pick(r, ["營業收入-上月比較增減(%)"], "");
          financials[code].monthlyYoY = pick(r, ["營業收入-去年同月增減(%)"], "");
          financials[code].cumYoY = pick(r, ["累計營業收入-前期比較增減(%)"], "");
          financials[code].industry = pick(r, ["產業別"], financials[code].industry || "");
          financials[code].revNote = note !== "-" ? note : "";
          financials[code].revenueMonth = month;
          if (month && rev > 0) {
            allRevRows.push({ code, name, market: revEndpoint.market, industry: pick(r, ["產業別"], ""), month, rev, mom, yoy, cumYoy, note });
          }
        }
      }
    } catch (e) {
      errors.push(e.message);
    }
  }
  const revenueHighs = await computeRevenueHighs(allRevRows);

  // 1.3 Fetch profit margins (毛利率 / 營益率 / 稅後純益率) & basic company info (董事長 / 資本額 / 官網)
  try {
    const mRows = await fetchJson(MARGIN_URL);
    if (Array.isArray(mRows)) {
      for (const r of mRows) {
        const code = pick(r, ["公司代號"]);
        if (!code || !financials[code]) continue;
        financials[code].grossMargin = pick(r, ["毛利率(%)(營業毛利)/(營業收入)"], "");
        financials[code].opMargin = pick(r, ["營業利益率(%)(營業利益)/(營業收入)"], "");
        financials[code].netMargin = pick(r, ["稅後純益率(%)(稅後純益)/(營業收入)"], "");
      }
    }
  } catch (e) {
    errors.push(e.message);
  }

  for (const [url, keys] of [
    [BASIC_TWSE_URL, { code: "公司代號", chair: "董事長", cap: "實收資本額", web: "網址" }],
    [BASIC_TPEX_URL, { code: "SecuritiesCompanyCode", chair: "Chairman", cap: "Paidin.Capital.NTDollars", web: "WebAddress" }],
  ]) {
    try {
      const bRows = await fetchJson(url);
      if (Array.isArray(bRows)) {
        for (const r of bRows) {
          const code = pick(r, [keys.code]);
          if (!code || !financials[code]) continue;
          financials[code].chairman = pick(r, [keys.chair], "");
          const capNum = toNum(pick(r, [keys.cap]));
          if (capNum) financials[code].capitalBillion = (capNum / 1e8).toFixed(1);
          const web = pick(r, [keys.web], "");
          if (web && web !== "無") financials[code].website = /^https?:\/\//i.test(web) ? web : `https://${web}`;
        }
      }
    } catch (e) {
      errors.push(e.message);
    }
  }

  // Progressively cache official 主要經營業務 + 產品營收比重 in parallel batches (up to 250 stocks per run)
  const profilesCache = readJsonSafe(PROFILES_FILE, {});
  const priorityCodes = [
    "2330", "2317", "2454", "2308", "2881", "2882", "2303", "2603", "2382", "3231",
    "2357", "2379", "3008", "3034", "3711", "2412", "2891", "2886", "1301", "1303",
    "2002", "2609", "2615", "3293", "6488", "8069", "5274", "6669", "2345", "3017",
    ...Object.keys(financials),
  ];
  const missingCodes = [...new Set(priorityCodes)]
    .filter((c) => financials[c] && !/^00\d+/.test(c))
    .filter((code) => {
      const existing = profilesCache[code];
      const hasBiz = typeof existing === "string" ? !!existing : !!existing?.mainBusiness;
      const hasMix = typeof existing === "object" && existing !== null && existing.productMix !== undefined;
      return !(hasBiz && hasMix);
    })
    .slice(0, 250);

  let fetchedBiz = 0;
  for (let i = 0; i < missingCodes.length; i += 15) {
    const batch = missingCodes.slice(i, i + 15);
    await Promise.allSettled(
      batch.map(async (code) => {
        const existing = profilesCache[code];
        const hasBiz = typeof existing === "string" ? !!existing : !!existing?.mainBusiness;
        const hasMix = typeof existing === "object" && existing !== null && existing.productMix !== undefined;
        const [biz, mix] = await Promise.all([
          hasBiz ? Promise.resolve(typeof existing === "string" ? existing : existing.mainBusiness) : fetchMainBusiness(code),
          hasMix ? Promise.resolve(existing.productMix) : fetchProductMix(code),
        ]);
        profilesCache[code] = { mainBusiness: biz || "", productMix: mix };
        fetchedBiz++;
      })
    );
  }
  if (fetchedBiz > 0) {
    fs.writeFileSync(PROFILES_FILE, JSON.stringify(profilesCache, null, 2), "utf-8");
  }
  for (const [code, item] of Object.entries(financials)) {
    const prof = profilesCache[code];
    if (typeof prof === "string") {
      item.mainBusiness = prof;
    } else if (prof && typeof prof === "object") {
      if (prof.mainBusiness) item.mainBusiness = prof.mainBusiness;
      if (prof.productMix) item.productMix = prof.productMix;
    }
    if (!item.netMargin && item.revenue !== "N/A" && item.netIncome !== "N/A") {
      const rv = toNum(item.revenue), ni = toNum(item.netIncome);
      if (rv && rv > 0 && ni !== null) item.netMargin = ((ni / rv) * 100).toFixed(2);
    }
  }

  // 1.5 Fetch market indices & daily stock prices
  let marketIndices = [];
  try {
    const idxRows = await fetchJson(MI_INDEX_URL);
    if (Array.isArray(idxRows)) {
      const wanted = ["發行量加權股價指數", "臺灣50指數", "電子工業類指數", "金融保險類指數", "未含金融電子股指數"];
      marketIndices = idxRows
        .filter((r) => wanted.includes(r["指數"]))
        .map((r) => ({
          name: r["指數"],
          close: r["收盤指數"],
          dir: r["漲跌"],
          points: r["漲跌點數"],
          pct: r["漲跌百分比"],
        }));
    }
  } catch (e) {
    errors.push(e.message);
  }

  try {
    const priceRows = await fetchJson(STOCK_DAY_ALL_URL);
    if (Array.isArray(priceRows)) {
      for (const p of priceRows) {
        const code = pick(p, ["Code"], "");
        if (!code) continue;
        if (!financials[code]) {
          financials[code] = { code, name: pick(p, ["Name"], ""), market: "上市", revenue: "N/A", netIncome: "N/A", eps: "N/A" };
        }
        financials[code].price = {
          date: pick(p, ["Date"], ""),
          open: pick(p, ["OpeningPrice"], ""),
          high: pick(p, ["HighestPrice"], ""),
          low: pick(p, ["LowestPrice"], ""),
          close: pick(p, ["ClosingPrice"], ""),
          change: pick(p, ["Change"], ""),
          volume: pick(p, ["TradeVolume"], ""),
        };
      }
    }
  } catch (e) {
    errors.push(e.message);
  }

  try {
    const tpexRows = await fetchJson(TPEX_QUOTES_URL);
    if (Array.isArray(tpexRows)) {
      for (const p of tpexRows) {
        const code = pick(p, ["SecuritiesCompanyCode"], "");
        if (!code) continue;
        if (!financials[code]) {
          financials[code] = { code, name: pick(p, ["CompanyName"], ""), market: "上櫃", revenue: "N/A", netIncome: "N/A", eps: "N/A" };
        }
        financials[code].price = {
          date: pick(p, ["Date"], ""),
          open: pick(p, ["Open"], ""),
          high: pick(p, ["High"], ""),
          low: pick(p, ["Low"], ""),
          close: pick(p, ["Close"], ""),
          change: pick(p, ["Change"], ""),
          volume: pick(p, ["TradingShares"], ""),
        };
      }
    }
  } catch (e) {
    errors.push(e.message);
  }

  for (const item of Object.values(financials)) {
    item.category = /^00\d+/.test(item.code) ? "ETF" : (item.market || "上市");
  }

  const taiexKline = await fetchTaiexKline();
  const stockKlines = {};

  let twIntraday = null;
  try {
    twIntraday = await fetchIntraday("^TWII", "5m");
    if (twIntraday && twIntraday.price) {
      const idx = marketIndices.find((x) => x.name === "發行量加權股價指數");
      const liveObj = {
        name: "發行量加權股價指數 (盤中即時)",
        close: twIntraday.price,
        dir: twIntraday.change >= 0 ? "+" : "-",
        points: `${twIntraday.change >= 0 ? "+" : ""}${twIntraday.change}`,
        pct: twIntraday.pct,
      };
      if (idx) Object.assign(idx, liveObj);
      else marketIndices.unshift(liveObj);
    }
  } catch {}

  const usData = await fetchUsMarketData();
  try {
    usData.intraday = await fetchIntraday("^GSPC", "5m");
  } catch {}

  // 2. Fetch latest announcements
  const announcements = [];
  const newsResults = await Promise.allSettled(
    NEWS_ENDPOINTS.map(async (ep) => ({ ep, rows: await fetchJson(ep.url) }))
  );
  for (const r of newsResults) {
    if (r.status !== "fulfilled") {
      errors.push(r.reason?.message || "News fetch failed");
      continue;
    }
    const { ep, rows } = r.value;
    if (!Array.isArray(rows)) continue;
    for (const m of rows) {
      const code = pick(m, ["公司代號", "SecuritiesCompanyCode"]);
      const name = pick(m, ["公司名稱", "CompanyName"]) || financials[code]?.name || "";
      const date = pick(m, ["發言日期", "Date"]);
      const time = pick(m, ["發言時間", "Time"]);
      const title = pick(m, ["主旨", "Subject"]);
      const summary = pick(m, ["說明", "Description"]);
      if (!code || !title) continue;
      const fin = financials[code] || {};
      const itemObj = {
        id: `${date}_${time}_${code}`,
        market: ep.market,
        date,
        time,
        code,
        name,
        title,
        summary,
        isEarnings: isEarningsAnnouncement(title),
        revenue: fin.revenue || "N/A",
        netIncome: fin.netIncome || "N/A",
        eps: fin.eps || "N/A",
        monthlyRevenue: fin.monthlyRevenue || "",
        monthlyYoY: fin.monthlyYoY || "",
        mopsUrl: `https://mops.twse.com.tw/mops/web/t05st01?co_id=${encodeURIComponent(code)}`,
      };
      if (itemObj.isEarnings) itemObj.analysis = analyzeAnnouncement(itemObj);
      announcements.push(itemObj);
    }
  }

  // Fetch market-wide investor conferences & direct PDF links
  const confData = await fetchAllConferences();
  for (const [code, conf] of Object.entries(confData.byStock)) {
    if (financials[code]) {
      financials[code].confPdfUrl = conf.pdfChUrl;
      financials[code].confPdfEnUrl = conf.pdfEnUrl;
      financials[code].confDate = conf.date;
      financials[code].confSummary = conf.summary;
    }
  }

  // Enrich earnings/conference announcements with direct PDF info (cap at 15 unique codes per run)
  const pdfCache = new Map();
  const earnCodes = [...new Set(announcements.filter((a) => a.isEarnings).map((a) => a.code))].slice(0, 15);
  for (const code of earnCodes) {
    pdfCache.set(code, await fetchCompanyPdfInfo(code, confData.byStock));
  }
  for (const a of announcements) {
    if (a.isEarnings) {
      a.analysis = analyzeAnnouncement(a, pdfCache.get(a.code) || {});
    }
  }

  announcements.sort((a, b) => `${b.date}${b.time}`.localeCompare(`${a.date}${a.time}`));

  // 3. Update persistent history.json for webpage
  const historyMap = new Map();
  for (const h of readJsonSafe(HISTORY_FILE, [])) historyMap.set(h.id, h);
  for (const a of announcements) {
    if (a.isEarnings) historyMap.set(a.id, a);
  }
  const history = Array.from(historyMap.values())
    .sort((a, b) => `${b.date}${b.time}`.localeCompare(`${a.date}${a.time}`))
    .slice(0, 1000);
  fs.writeFileSync(HISTORY_FILE, JSON.stringify(history, null, 2), "utf-8");

  // 4. Write public/data.json for GitHub Pages
  if (errors.length) console.warn("Transient fetch warnings (fallback active):", errors);
  const publicPayload = {
    updatedAt: new Date().toISOString(),
    errors: [],
    marketIndices: marketIndices.length ? marketIndices : (prevPublic.marketIndices || []),
    taiexKline: taiexKline.length ? taiexKline : (prevPublic.taiexKline || []),
    twIntraday: twIntraday || prevPublic.twIntraday || null,
    stockKlines: Object.keys(stockKlines).length ? stockKlines : (prevPublic.stockKlines || {}),
    usData,
    revenueHighs,
    conferences: confData.list.length ? confData.list : (prevPublic.conferences || []),
    announcements: announcements.length ? announcements : (prevPublic.announcements || []),
    history,
    financialsList: Object.values(financials),
  };
  fs.writeFileSync(PUBLIC_DATA_FILE, JSON.stringify(publicPayload), "utf-8");
  console.log(`Saved public/data.json (${announcements.length} announcements, ${history.length} earnings history).`);

  // 5. Check new earnings/conference announcements AND newly filed monthly revenues for LINE / Discord
  const twNow = new Date(Date.now() + 8 * 3600 * 1000);
  const twY = twNow.getUTCFullYear();
  const twM = String(twNow.getUTCMonth() + 1).padStart(2, "0");
  const twD = String(twNow.getUTCDate()).padStart(2, "0");
  const todayAd = `${twY}${twM}${twD}`;
  const todayRoc = `${twY - 1911}${twM}${twD}`;

  const allEarnings = announcements.filter((a) => a.isEarnings);
  const notifiedList = readJsonSafe(NOTIFIED_FILE, []);
  const notifiedSet = new Set(Array.isArray(notifiedList) ? notifiedList : []);
  const newItems = allEarnings.filter((x) => !notifiedSet.has(x.id));
  const yest = new Date(Date.now() + 8 * 3600 * 1000 - 24 * 3600 * 1000);
  const yY = yest.getUTCFullYear();
  const yM = String(yest.getUTCMonth() + 1).padStart(2, "0");
  const yD = String(yest.getUTCDate()).padStart(2, "0");
  const yRoc = `${yY - 1911}${yM}${yD}`;
  const yAd = `${yY}${yM}${yD}`;
  const todayRocSlash = `${twY - 1911}/${twM}/${twD}`;
  const yRocSlash = `${yY - 1911}/${yM}/${yD}`;

  // 櫃買 OpenAPI 常延遲一天更新，所以涵蓋「今天＋昨天」的新公告（已通知過的不會重複）
  const todayNewItems = newItems.filter((x) => [todayRoc, todayAd, yRoc, yAd].includes(x.date));

  // Detect today/yesterday investor conferences with newly uploaded presentation PDFs
  const recentConfWithPdf = (confData.list || []).filter(
    (c) => c.pdfChUrl && [todayRocSlash, yRocSlash].includes(c.date) && !notifiedSet.has(`conf_${c.code}_${c.date}_${c.pdfCh}`)
  );
  const filteredNewConf = watchSet.size > 0 ? recentConfWithPdf.filter((c) => watchSet.has(c.code)) : recentConfWithPdf;

  // Detect newly filed monthly revenue (only alert after initial baseline is seeded, to avoid spamming existing 11511 rows)
  const hasRevBaseline = notifiedSet.has("__REV_BASELINE_SEEDED__");
  const revKeysNow = allRevRows.map((r) => `rev_${r.month}_${r.code}`);
  const newRevRows = hasRevBaseline
    ? allRevRows.filter((r) => !notifiedSet.has(`rev_${r.month}_${r.code}`))
    : [];
  const filteredNewRev = watchSet.size > 0 ? newRevRows.filter((r) => watchSet.has(r.code)) : newRevRows;

  console.log(`Earnings: ${allEarnings.length}, TodayNew: ${todayNewItems.length}, NewConfPDF: ${recentConfWithPdf.length}, NewMonthlyRev: ${newRevRows.length}`);

  const messagesToSend = [];
  const filtered = watchSet.size > 0 ? todayNewItems.filter((x) => watchSet.has(x.code)) : todayNewItems;
  if (filtered.length > 0) {
    messagesToSend.push(formatMessage(filtered, `📊 【台股即時財報／法說通知】新公布 ${filtered.length} 筆`));
  }
  if (filteredNewConf.length > 0) {
    const confLines = filteredNewConf.slice(0, 10).map((c) => {
      const fin = financials[c.code] || {};
      const stats = [
        fin.eps && fin.eps !== "N/A" ? `EPS ${fin.eps}元` : "",
        fin.grossMargin ? `毛利率 ${fin.grossMargin}%` : "",
        fin.monthlyYoY ? `月營收YoY ${Number(fin.monthlyYoY) > 0 ? "+" : ""}${Number(fin.monthlyYoY).toFixed(1)}%` : "",
      ].filter(Boolean).join(" | ");
      return `• [${c.market}] ${c.code} ${c.name} (${c.date})${stats ? `\n  📌 ${stats}` : ""}\n  🎤 簡報PDF: ${c.pdfChUrl}\n  📊 個股看板: ${DASHBOARD_URL}?stock=${encodeURIComponent(c.code)}`;
    });
    if (filteredNewConf.length > 10) confLines.push(`\n...另有 ${filteredNewConf.length - 10} 場法說會簡報已上傳，請至看板「法說會簡報 PDF」查看。`);
    confLines.push(`\n🌐 完整大盤與法說看板：\n${DASHBOARD_URL}`);
    messagesToSend.push(`🎤 【法說會簡報新上傳通知】共 ${filteredNewConf.length} 家\n\n${confLines.join("\n")}`);
  }
  if (filteredNewRev.length > 0) {
    const sortedRev = [...filteredNewRev].sort((a, b) => b.yoy - a.yoy);
    const revLines = sortedRev.slice(0, 12).map(
      (r) => `• [${r.market}] ${r.code} ${r.name} (${r.month.slice(0,3)}/${r.month.slice(3)}月營收)\n  營收: ${Number(r.rev).toLocaleString("zh-TW")} 仟元 | 月增 ${r.mom > 0 ? "+" : ""}${r.mom.toFixed(1)}% | 年增 ${r.yoy > 0 ? "+" : ""}${r.yoy.toFixed(1)}%\n  📊 個股看板: ${DASHBOARD_URL}?stock=${encodeURIComponent(r.code)}`
    );
    if (sortedRev.length > 12) revLines.push(`\n...本小時共有 ${sortedRev.length} 家公司新公布月營收，請至看板查看完整清單。`);
    revLines.push(`\n🌐 完整大盤與營收看板：\n${DASHBOARD_URL}`);
    messagesToSend.push(`📈 【台股月營收新公布通知】本小時新增 ${sortedRev.length} 家\n\n${revLines.join("\n")}`);
  }

  if (messagesToSend.length > 0) {
    const combined = messagesToSend.join("\n\n──────────\n\n");
    if (discordUrl) {
      await sendDiscord(discordUrl, combined);
      console.log("Discord sent.");
    }
    if (lineToken) {
      await sendLine(lineToken, lineToId, combined);
      console.log("LINE sent.");
    }
  } else if (isManual) {
    const testMsg = `📊 【雲端排程測試通知】GitHub Actions 每小時掃描正常運作中！目前尚無未通知的新財報或月營收。\n\n🌐 即時看板：\n${DASHBOARD_URL}`;
    if (discordUrl) await sendDiscord(discordUrl, testMsg);
    if (lineToken) await sendLine(lineToken, lineToId, testMsg);
    console.log("Sent manual test message.");
  }

  // Persist seen IDs (keep latest 5000 keys so both announcements and monthly revenue keys fit cleanly)
  const nextSet = new Set(notifiedSet);
  nextSet.add("__REV_BASELINE_SEEDED__");
  for (const x of newItems) nextSet.add(x.id);
  for (const c of recentConfWithPdf) nextSet.add(`conf_${c.code}_${c.date}_${c.pdfCh}`);
  for (const k of revKeysNow) nextSet.add(k);
  const updatedNotified = Array.from(nextSet).slice(-5000);
  fs.writeFileSync(NOTIFIED_FILE, JSON.stringify(updatedNotified, null, 2), "utf-8");
  console.log("Updated data/notified.json.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
