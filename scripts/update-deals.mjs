import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { VintedClient } from "@googlarz/vinted-client";

const FLIGHT_CHUNK = /self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)/g;
const ITEMS_MARKER = '"items":{"items":[';
const definedStr = (v) => (typeof v === "string" && v !== "$undefined" && v !== "" ? v : undefined);

function matchingBracket(s, start) {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < s.length; i++) {
    const ch = s[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === "[" || ch === "{") depth++;
    else if (ch === "]" || ch === "}") {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function buildCatalogPath({ categoryId, priceMin, priceMax, sortBy = "relevance", page = 1 }) {
  const qs = new URLSearchParams();
  qs.set("page", String(page));
  qs.set("order", sortBy);
  if (priceMin !== undefined) qs.set("price_from", String(priceMin));
  if (priceMax !== undefined) qs.set("price_to", String(priceMax));
  if (categoryId) qs.append("catalog[]", String(categoryId));
  return `/catalog?${qs.toString()}`;
}

function parseCatalogHtml(html) {
  let flight = "";
  for (const m of html.matchAll(FLIGHT_CHUNK)) {
    try {
      flight += JSON.parse(m[1]);
    } catch {
      // skip malformed chunk
    }
  }
  const at = flight.indexOf(ITEMS_MARKER);
  if (at < 0) throw new Error("Catalog page has no embedded item list (layout changed or blocked).");
  const start = at + ITEMS_MARKER.length - 1;
  const end = matchingBracket(flight, start);
  if (end < 0) throw new Error("Catalog page item list is truncated.");
  return { items: JSON.parse(flight.slice(start, end + 1)) };
}

function mapCatalogItem(entry) {
  const p = entry.productItem ?? entry;
  const box = p.itemBox ?? {};
  const second = definedStr(box.secondLine);
  let size;
  let condition;
  if (second) {
    const parts = second.split(" · ");
    if (parts.length > 1) {
      size = parts[0];
      condition = parts.slice(1).join(" · ");
    } else {
      condition = parts[0];
    }
  }
  const rawUrl = String(p.url ?? `/items/${p.id ?? entry.id}`);
  return {
    id: Number(p.id ?? entry.id),
    title: String(p.title ?? ""),
    price: String(p.price?.amount ?? ""),
    currency: String(p.price?.currencyCode ?? "CZK"),
    brand: definedStr(box.firstLine),
    size,
    condition,
    url: /^https?:/.test(rawUrl) ? rawUrl : `https://www.vinted.cz${rawUrl.split("?")[0]}`,
    favouriteCount: typeof p.favouriteCount === "number" ? p.favouriteCount : 0,
    photoUrl: definedStr(p.photos?.[0]?.url) ?? definedStr(p.thumbnailUrl),
    seller: { id: Number(p.user?.id ?? 0) },
  };
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_PATH = path.resolve(__dirname, "../data/deals.json");

const COUNTRY = "cz";
const MENS_CLOTHING_ID = 2050;
const ROLLING_DAYS = 7;
const MIN_ITEMS_TO_OVERWRITE = 15;

// Gentle rate limit to avoid Vinted 429s on cloud/CI IPs
const client = new VintedClient({
  proxyUrl: process.env.VINTED_PROXY_URL || undefined,
  rateLimitPerSec: 1,
  rateLimitBurst: 2,
  timeoutMs: 25000,
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Price-tier + core subcategory scan across all men's sizes up to 3,500 CZK
const SLICES = [
  { label: "All Men's Clothing", categoryId: MENS_CLOTHING_ID, priceMax: 3500, pages: 4 },
  { label: "Budget (<=200 CZK)", categoryId: MENS_CLOTHING_ID, priceMin: 1, priceMax: 200, pages: 3 },
  { label: "Value (200-400 CZK)", categoryId: MENS_CLOTHING_ID, priceMin: 200, priceMax: 400, pages: 3 },
  { label: "Sweet Spot (400-750 CZK)", categoryId: MENS_CLOTHING_ID, priceMin: 400, priceMax: 750, pages: 3 },
  { label: "Mid-Range (750-1500 CZK)", categoryId: MENS_CLOTHING_ID, priceMin: 750, priceMax: 1500, pages: 2 },
  { label: "Premium (1500-3500 CZK)", categoryId: MENS_CLOTHING_ID, priceMin: 1500, priceMax: 3500, pages: 2 },
  { label: "Outerwear", categoryId: 1206, subcat: "Outerwear", priceMax: 3500, pages: 2 },
  { label: "Hoodies & Sweaters", categoryId: 79, subcat: "Hoodies & Sweaters", priceMax: 3500, pages: 2 },
  { label: "Tops & Shirts", categoryId: 76, subcat: "Tops & Shirts", priceMax: 3500, pages: 2 },
  { label: "Jeans", categoryId: 257, subcat: "Pants & Jeans", priceMax: 3500, pages: 2 },
  { label: "Trousers", categoryId: 34, subcat: "Pants & Jeans", priceMax: 3500, pages: 2 },
];

const EXCLUDE_RE =
  /\b(damsk[a-záčďéěíňóřšťúůýž]*|dámsk[a-záčďéěíňóřšťúůýž]*|női|women|womens|žensk[a-z]*|femei|dziewczęc|dívčí|sukně|sukienka|mănuși|mānuși|rukavice|rękawic|gloves|buty|boty|sneakers|tenisky|čepice|czapka|batoh|plecak|kabelka|torebka)\b/i;

function inferCategory(item) {
  if (item.subcat) return item.subcat;
  const t = `${item.title} ${item.brand || ""}`.toLowerCase();
  if (/(kurtka|jacket|bunda|geac[aă]|kabát|palton|puffer|windbreaker|wiatrówka|széldzseki|gore-tex|parka|coat|vesta|kamizelka|bomber|trench|blazer|sako)/.test(t)) {
    return "Outerwear";
  }
  if (/(bluza|mikina|hoodie|hoody|sweter|svetr|pulóver|jumper|sweater|fleece|polar|cardigan|kardigan|crewneck|zip)/.test(t)) {
    return "Hoodies & Sweaters";
  }
  if (/(jeans|džíny|spodnie|tepl[aá]ky|dresy|pants|jogger|melegítőnadrág|spodenki|denim|cargo|chino|kalhoty|shorts|kraťasy)/.test(t)) {
    return "Pants & Jeans";
  }
  if (/(koszulka|kuszulka|košile|koszula|shirt|t-shirt|t-sher|tee|polo|polówka|tričko|longsleeve|longslave|jersey|sleepwear|top)/.test(t)) {
    return "Tops & Shirts";
  }
  return "Other";
}

function normalizeSize(rawSize) {
  if (!rawSize) return "—";
  const s = String(rawSize).trim();
  if (/^(XXS|XS|S|M|L|XL|XXL|XXXL|2XL|3XL)$/i.test(s)) {
    const up = s.toUpperCase();
    if (up === "2XL") return "XXL";
    if (up === "3XL") return "XXXL";
    return up;
  }
  return s;
}

async function fetchPageWithRetry(pagePath, maxRetries = 2) {
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await client.pageGet(COUNTRY, pagePath, parseCatalogHtml, 0);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const isRateLimit = msg.includes("429") || msg.includes("rate limit");
      if (attempt < maxRetries) {
        const waitMs = isRateLimit ? 12000 * (attempt + 1) : 2500 * (attempt + 1);
        console.warn(`[RETRY ${attempt + 1}] ${pagePath} (${msg.slice(0, 80)}) -> waiting ${waitMs}ms`);
        await sleep(waitMs);
        continue;
      }
      throw err;
    }
  }
}

async function main() {
  const byId = new Map();
  let pagesFetched = 0;
  let pageErrors = 0;
  let consecutiveRateLimits = 0;

  for (const slice of SLICES) {
    if (consecutiveRateLimits >= 3) {
      console.warn("[STOP] Multiple consecutive 429 rate limits; moving to verification with collected items.");
      break;
    }
    for (let page = 1; page <= slice.pages; page++) {
      const pagePath = buildCatalogPath({
        country: COUNTRY,
        categoryId: slice.categoryId,
        priceMin: slice.priceMin,
        priceMax: slice.priceMax,
        sortBy: "relevance",
        page,
      });
      try {
        const res = await fetchPageWithRetry(pagePath, 1);
        pagesFetched++;
        consecutiveRateLimits = 0;
        for (const entry of res.items) {
          const mapped = mapCatalogItem(entry, COUNTRY);
          const p = entry.productItem ?? entry;
          const priceNum = Number(mapped.price);
          if (!Number.isFinite(priceNum) || priceNum <= 0 || priceNum > 3500) continue;
          if (EXCLUDE_RE.test(mapped.title)) continue;

          const totalPriceNum = Number(p.totalItemPrice?.amount ?? priceNum);
          const thumbUrl =
            typeof p.thumbnailUrl === "string" && p.thumbnailUrl.startsWith("http")
              ? p.thumbnailUrl
              : mapped.photoUrl;
          const existing = byId.get(mapped.id);
          if (!existing) {
            byId.set(mapped.id, {
              id: mapped.id,
              title: mapped.title.trim(),
              brand: mapped.brand || "Unbranded",
              size: normalizeSize(mapped.size),
              condition: mapped.condition || "—",
              price: Math.round(priceNum),
              totalPrice: Math.round(Number.isFinite(totalPriceNum) ? totalPriceNum : priceNum),
              currency: mapped.currency || "CZK",
              favourites: mapped.favouriteCount ?? 0,
              url: mapped.url,
              photoUrl: mapped.photoUrl || thumbUrl || "",
              thumbUrl: thumbUrl || mapped.photoUrl || "",
              dominantColor: typeof p.dominantColor === "string" ? p.dominantColor : "#e8e4dc",
              sellerId: mapped.seller?.id ?? 0,
              subcat: slice.subcat || null,
            });
          } else {
            if (slice.subcat && !existing.subcat) existing.subcat = slice.subcat;
            if ((mapped.favouriteCount ?? 0) > existing.favourites) {
              existing.favourites = mapped.favouriteCount ?? 0;
            }
          }
        }
        // Gentle extra pacing between catalog HTML hits
        await sleep(800);
      } catch (err) {
        pageErrors++;
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.includes("429")) consecutiveRateLimits++;
        console.warn(`[WARN] ${slice.label} p${page}: ${msg.slice(0, 120)}`);
      }
    }
  }

  const allItems = [...byId.values()];
  console.log(`Scanned ${pagesFetched} pages (${pageErrors} errors) -> ${allItems.length} unique listings.`);

  // Pick top 80 by favorites overall + top 40 affordable favorites (<= 550 CZK) for exact 7-day verification
  const byFavDesc = [...allItems].sort((a, b) => b.favourites - a.favourites || a.price - b.price);
  const budgetFavDesc = allItems
    .filter((x) => x.price <= 550 && x.favourites >= 20)
    .sort((a, b) => b.favourites - a.favourites || a.price - b.price);

  const candidateMap = new Map();
  for (const it of byFavDesc.slice(0, 80)) candidateMap.set(it.id, it);
  for (const it of budgetFavDesc.slice(0, 40)) candidateMap.set(it.id, it);
  const candidates = [...candidateMap.values()];

  console.log(`Verifying rolling ${ROLLING_DAYS}-day timestamps & availability for ${candidates.length} candidates...`);

  const nowSec = Math.floor(Date.now() / 1000);
  const weekAgoSec = nowSec - ROLLING_DAYS * 24 * 3600;
  const wardrobeCache = new Map();

  // Compute empirical median newest ID to detect old bumped/re-photographed listings
  const sortedIds = allItems.map((x) => x.id).sort((a, b) => b - a);
  const maxSeenId = sortedIds[0] || 0;

  const verified = [];
  let rejectedOld = 0;
  let rejectedSold = 0;
  let unverified = 0;

  for (const cand of candidates) {
    if (!cand.sellerId) {
      unverified++;
      continue;
    }
    let wItems = wardrobeCache.get(cand.sellerId);
    if (!wItems) {
      try {
        const w = await client.apiGet(COUNTRY, `/api/v2/wardrobe/${cand.sellerId}/items?per_page=100&page=1`);
        wItems = w.items ?? [];
        wardrobeCache.set(cand.sellerId, wItems);
      } catch (err) {
        unverified++;
        continue;
      }
    }
    const found = wItems.find((x) => Number(x.id) === cand.id);
    if (!found) {
      unverified++;
      continue;
    }
    if (found.is_closed || found.is_reserved || found.is_hidden) {
      rejectedSold++;
      continue;
    }
    const ts = found.photos?.[0]?.high_resolution?.timestamp;
    if (!ts || ts < weekAgoSec) {
      rejectedOld++;
      continue;
    }
    // Guard against much older bumped items whose photo was re-uploaded (>160M IDs behind latest)
    if (maxSeenId > 0 && maxSeenId - cand.id > 160_000_000) {
      rejectedOld++;
      continue;
    }

    const favs = Number(found.favourite_count ?? cand.favourites);
    const totalPrice = Math.round(Number(found.total_item_price?.amount ?? cand.totalPrice));
    const ageHours = Math.max(1, Math.round((nowSec - ts) / 3600));
    const wardrobeThumb =
      found.photos?.[0]?.thumbnails?.find((t) => t.type === "thumb310x430")?.url ||
      found.photos?.[0]?.url;

    verified.push({
      id: cand.id,
      title: cand.title,
      brand: cand.brand,
      size: cand.size,
      category: inferCategory(cand),
      condition: cand.condition,
      price: cand.price,
      totalPrice,
      currency: "CZK",
      favourites: favs,
      valueScore: Number(((favs / cand.price) * 100).toFixed(1)),
      ageHours,
      uploadedAt: new Date(ts * 1000).toISOString(),
      seller: String(found.user?.login ?? ""),
      url: cand.url,
      thumbUrl: cand.thumbUrl || wardrobeThumb || cand.photoUrl,
      photoUrl: cand.photoUrl || found.photos?.[0]?.url || cand.thumbUrl,
      dominantColor: cand.dominantColor,
    });
  }

  verified.sort((a, b) => b.favourites - a.favourites || a.price - b.price);

  console.log(
    `Verified <=${ROLLING_DAYS}d available: ${verified.length} | Older/bumped: ${rejectedOld} | Sold/reserved: ${rejectedSold} | Unverified: ${unverified}`
  );

  if (verified.length < MIN_ITEMS_TO_OVERWRITE) {
    if (fs.existsSync(OUT_PATH)) {
      console.warn(
        `Only ${verified.length} items verified (< ${MIN_ITEMS_TO_OVERWRITE}); keeping previous data/deals.json intact.`
      );
      process.exit(0);
    }
    throw new Error(`Too few items verified (${verified.length}) and no existing deals.json fallback.`);
  }

  const payload = {
    generatedAt: new Date(nowSec * 1000).toISOString(),
    rollingWindowStart: new Date(weekAgoSec * 1000).toISOString(),
    rollingDays: ROLLING_DAYS,
    country: COUNTRY,
    currency: "CZK",
    categoryId: MENS_CLOTHING_ID,
    stats: {
      pagesFetched,
      pageErrors,
      totalUniqueScanned: allItems.length,
      candidatesChecked: candidates.length,
      verifiedCount: verified.length,
      rejectedOld,
      rejectedSold,
    },
    items: verified,
  };

  fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
  fs.writeFileSync(OUT_PATH, JSON.stringify(payload, null, 2));
  console.log(`Wrote ${verified.length} verified deals to ${OUT_PATH}`);
}

main().catch((err) => {
  console.error("Update failed:", err);
  process.exit(1);
});
