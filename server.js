const http = require("http");
const fs = require("fs");
const path = require("path");
const os = require("os");
const { execFile } = require("child_process");
const QRCode = require("qrcode");

const DEFAULT_FLAGS = {
  roundVoting: true,
  pushVoting: true,
  volunteers: true,
  trapWords: true,
  quotes: true,
  gala: true,
  lockDuringProjection: true
};

function createDefaultState() {
  return {
    pin: "3535",
    selectedIp: "",
    phase: "foyer", // foyer | projection | voting | antrakt | gala
    viewMode: "standalone", // standalone | full
    activePair: "",
    activeCast: [], // [{ name, role }]
    scenePreview: null, // { clipId, number, title, category, cast, castCount, roles, duration }
    currentRoundId: null,
    rounds: [],
    galaVotes: {},
    galaRevealed: false,
    trapWords: [],
    quotes: [],
    autoApproveQuotes: false,
    volunteers: [],
    guests: {},
    pushVotes: {},
    shieldedGuests: [],
    featureFlags: { ...DEFAULT_FLAGS },
    wifi: { ssid: "", password: "", security: "WPA", hidden: false },
    tvCmdSeq: 0,
    lastTvCmd: null,
    tvCmdQueue: [],
    updatedAt: Date.now()
  };
}

function detectAllIps() {
  const ifaces = os.networkInterfaces();
  const ips = [];
  for (const name of Object.keys(ifaces)) {
    for (const info of ifaces[name] || []) {
      const fam = typeof info.family === "string" ? info.family : String(info.family);
      if ((fam === "IPv4" || fam === "4") && !info.internal) {
        const ip = info.address;
        if (ip && !ip.startsWith("127.") && !ip.startsWith("169.254.") && !ips.includes(ip)) {
          ips.push(ip);
        }
      }
    }
  }
  const priority = (ip) => {
    if (ip.startsWith("192.168.")) return 0;
    if (ip.startsWith("10.")) return 1;
    if (ip.startsWith("172.")) return 2;
    return 3;
  };
  ips.sort((a, b) => priority(a) - priority(b) || a.localeCompare(b));
  return ips.length ? ips : ["127.0.0.1"];
}

const WIFI_SECURITY = ["WPA", "WEP", "nopass"];

function normalizeWifi(w) {
  const src = w && typeof w === "object" ? w : {};
  const security = WIFI_SECURITY.includes(src.security) ? src.security : "WPA";
  return {
    ssid: String(src.ssid || "").slice(0, 64),
    password: security === "nopass" ? "" : String(src.password || "").slice(0, 128),
    security,
    hidden: Boolean(src.hidden)
  };
}

// Format rozumiany przez aparaty iPhone'a i Androida: zeskanuj -> "Połącz z siecią".
function escapeWifiField(v) {
  return String(v).replace(/([\\;,:"])/g, "\\$1");
}

function buildWifiQrText(wifi) {
  const w = normalizeWifi(wifi);
  if (!w.ssid) return "";
  let txt = `WIFI:T:${w.security};S:${escapeWifiField(w.ssid)};`;
  if (w.security !== "nopass") txt += `P:${escapeWifiField(w.password)};`;
  if (w.hidden) txt += "H:true;";
  return txt + ";";
}

// Najlepsza próba odczytania nazwy aktualnej sieci Wi-Fi (tylko jako podpowiedź).
function detectCurrentSsid() {
  return new Promise((resolve) => {
    const done = (re) => (err, stdout) => {
      if (err || !stdout) return resolve("");
      const m = String(stdout).match(re);
      resolve(m ? m[1].trim() : "");
    };
    const opts = { timeout: 3000, windowsHide: true };
    if (process.platform === "win32") {
      execFile("netsh", ["wlan", "show", "interfaces"], opts, done(/^\s*SSID\s*:\s*(.+)$/m));
    } else if (process.platform === "darwin") {
      execFile("networksetup", ["-getairportnetwork", "en0"], opts, done(/Network:\s*(.+)$/m));
    } else {
      execFile("iwgetid", ["-r"], opts, done(/^(.+)$/m));
    }
  });
}

function startServer(options = {}) {
  const publicDir = options.publicDir || path.join(__dirname, "public");
  const dataDir = options.dataDir || __dirname;
  const dataFile = path.join(dataDir, "dane_wieczoru.json");
  let boundPort = options.port || 8080;

  try {
    fs.mkdirSync(dataDir, { recursive: true });
  } catch (_) {}

  let ALL_IPS = detectAllIps();
  const RATE_LIMITS = new Map();

  function loadState() {
    if (fs.existsSync(dataFile)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(dataFile, "utf-8"));
        return { ...createDefaultState(), ...parsed };
      } catch (_) {}
    }
    return createDefaultState();
  }

  let STATE = loadState();
  if (!Array.isArray(STATE.tvCmdQueue)) STATE.tvCmdQueue = [];
  if (!Array.isArray(STATE.activeCast)) STATE.activeCast = [];
  if (!["standalone", "full"].includes(STATE.viewMode)) STATE.viewMode = "standalone";
  // Stan ekranu TV oraz katalog klipów raportowane przez TV; tylko w pamięci, nie na dysku.
  let TV_STATUS = null;
  let TV_STATUS_AT = 0;
  let CLIPS_CATALOG = [];
  STATE.wifi = normalizeWifi(STATE.wifi);
  let detectedSsid = "";
  detectCurrentSsid().then((ssid) => {
    detectedSsid = ssid;
    if (ssid) scheduleBroadcast();
  });
  if (!ALL_IPS.includes(STATE.selectedIp)) {
    STATE.selectedIp = ALL_IPS[0];
  }

  function parseCastCount(castStr, fallback = 2) {
    const m = String(castStr || "").match(/\d+/);
    const n = m ? parseInt(m[0], 10) : fallback;
    return Math.max(1, Math.min(8, Number.isFinite(n) ? n : fallback));
  }

  function normalizeCast(castInput, pairFallback = "") {
    let cast = [];
    if (Array.isArray(castInput) && castInput.length) {
      cast = castInput
        .map((item) => {
          if (typeof item === "string") {
            return { name: item.trim().slice(0, 36), role: "" };
          }
          if (item && typeof item === "object") {
            return {
              name: String(item.name || "").trim().slice(0, 36),
              role: String(item.role || "").trim().slice(0, 48)
            };
          }
          return null;
        })
        .filter((x) => x && x.name)
        .slice(0, 8);
    }
    const cleanPair = String(pairFallback || "").trim().slice(0, 120);
    if (!cast.length && cleanPair) {
      const parts = cleanPair.split(/\s*(?:&|\+|,)\s*/).map((s) => s.trim()).filter(Boolean);
      cast = parts.slice(0, 8).map((name) => ({ name: name.slice(0, 36), role: "" }));
    }
    const pair = cast.length ? cast.map((c) => c.name).join(" & ").slice(0, 120) : cleanPair;
    return { cast, pair };
  }

  function normalizeScenePreview(src) {
    if (!src || typeof src !== "object" || src.clear) return null;
    const title = String(src.title || "").trim().slice(0, 80);
    const category = String(src.category || "").trim().slice(0, 40);
    const castLabel = String(src.cast || "2 os.").trim().slice(0, 20) || "2 os.";
    const castCount = Math.max(1, Math.min(8, Number(src.castCount) || parseCastCount(castLabel, 2)));
    const roles = Array.isArray(src.roles)
      ? src.roles.map((r) => String(r || "").trim().slice(0, 48)).filter(Boolean).slice(0, 8)
      : String(src.roles || "")
          .split(",")
          .map((r) => r.trim().slice(0, 48))
          .filter(Boolean)
          .slice(0, 8);
    if (!title && !category) return null;
    return {
      clipId: src.clipId ? String(src.clipId).slice(0, 64) : null,
      number: src.number ? Number(src.number) : null,
      title,
      category,
      cast: castLabel,
      castCount,
      roles,
      duration: src.duration ? Number(src.duration) : null
    };
  }

  function extractPushVote(raw) {
    if (!raw) return { target: "", ts: 0 };
    if (typeof raw === "string") return { target: raw.trim(), ts: 0 };
    if (typeof raw === "object") {
      return {
        target: String(raw.target || "").trim(),
        ts: Number(raw.ts) || 0
      };
    }
    return { target: "", ts: 0 };
  }

  function getActiveIp() {
    ALL_IPS = detectAllIps();
    if (!ALL_IPS.includes(STATE.selectedIp)) {
      STATE.selectedIp = ALL_IPS[0];
    }
    return STATE.selectedIp || ALL_IPS[0] || "127.0.0.1";
  }

  function saveState() {
    STATE.updatedAt = Date.now();
    try {
      fs.writeFileSync(dataFile, JSON.stringify(STATE, null, 2), "utf-8");
    } catch (_) {}
    scheduleBroadcast();
  }

  // --- SSE: natychmiastowe powiadomienia telefonów i TV o każdej zmianie ---
  const SSE_CLIENTS = new Set();
  let broadcastTimer = null;

  function sseWrite(client, event, payload) {
    try {
      client.res.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`);
    } catch (_) {
      SSE_CLIENTS.delete(client);
    }
  }

  let broadcastHostOnly = true;
  function scheduleBroadcast(hostOnly = false) {
    if (!hostOnly) broadcastHostOnly = false;
    if (broadcastTimer || !SSE_CLIENTS.size) return;
    // Krótkie okno zbiera kilka zmian naraz (np. preset przełączników) w jedną wiadomość.
    broadcastTimer = setTimeout(() => {
      broadcastTimer = null;
      const hostOnly = broadcastHostOnly;
      broadcastHostOnly = true;
      const cache = {};
      for (const client of SSE_CLIENTS) {
        if (hostOnly && !client.includeHost) continue;
        const key = String(client.includeHost);
        if (!cache[key]) cache[key] = computeSummary(client.includeHost);
        sseWrite(client, "state", personalizeState(cache[key], client));
      }
    }, 25);
  }

  const heartbeat = setInterval(() => {
    for (const client of SSE_CLIENTS) sseWrite(client, "ping", Date.now());
  }, 15000);
  if (heartbeat.unref) heartbeat.unref();

  function checkRateLimit(guestId, action, cooldownMs = 5000) {
    const now = Date.now();
    const key = `${guestId}::${action}`;
    const last = RATE_LIMITS.get(key) || 0;
    if (now - last < cooldownMs) {
      return { ok: false, wait: ((cooldownMs - (now - last)) / 1000).toFixed(1) };
    }
    RATE_LIMITS.set(key, now);
    return { ok: true, wait: "0" };
  }

  function computePushData() {
    const shielded = new Set(STATE.shieldedGuests || []);
    const shieldedNames = new Set();
    const canonicalNames = new Map();
    for (const [gid, g] of Object.entries(STATE.guests || {})) {
      const n = String((g && g.name) || "").trim().replace(/\s+/g, " ");
      if (!n) continue;
      const low = n.toLowerCase();
      if (!canonicalNames.has(low)) canonicalNames.set(low, n);
      if (shielded.has(gid)) shieldedNames.add(low);
    }

    const pushMap = new Map(); // lower -> { name, votes, lastTs }
    let validVoteCount = 0;
    for (const raw of Object.values(STATE.pushVotes || {})) {
      const { target, ts } = extractPushVote(raw);
      const clean = target.replace(/\s+/g, " ").trim();
      if (!clean) continue;
      const low = clean.toLowerCase();
      if (shieldedNames.has(low)) continue;
      validVoteCount++;
      const displayName = canonicalNames.get(low) || clean;
      const prev = pushMap.get(low);
      if (prev) {
        prev.votes += 1;
        prev.lastTs = Math.max(prev.lastTs, ts);
      } else {
        pushMap.set(low, { name: displayName, votes: 1, lastTs: ts });
      }
    }

    const pushRanking = Array.from(pushMap.values())
      .sort((a, b) => b.votes - a.votes || a.lastTs - b.lastTs || a.name.localeCompare(b.name, "pl"))
      .map(({ name, votes }) => ({ name, votes }));

    const pushSlots = STATE.scenePreview && STATE.scenePreview.castCount
      ? Math.max(1, Math.min(8, Number(STATE.scenePreview.castCount)))
      : 2;
    const pushWinners = pushRanking.slice(0, pushSlots);

    return {
      shielded,
      shieldedNames,
      canonicalNames,
      pushVoteCount: validVoteCount,
      pushRanking,
      pushSlots,
      pushWinners
    };
  }

  function computeSummary(includeHostExtras = false) {
    const activeIp = getActiveIp();
    const roundsOut = (STATE.rounds || []).map((r) => {
      const votes = r.votes || {};
      const vals = Object.values(votes);
      const starsList = vals.map((v) => v.stars).filter((x) => typeof x === "number");
      const avg = starsList.length
        ? Math.round((starsList.reduce((a, b) => a + b, 0) / starsList.length) * 100) / 100
        : 0;
      const stamps = {};
      for (const v of vals) {
        if (v.stamp) stamps[v.stamp] = (stamps[v.stamp] || 0) + 1;
      }
      return {
        id: r.id,
        num: r.num,
        pair: r.pair,
        cast: Array.isArray(r.cast) ? r.cast : [],
        title: r.title,
        roles: r.roles || "2 os.",
        voteCount: starsList.length,
        avgStars: avg,
        stamps
      };
    });

    const galaTally = { bestPair: {}, absurd: {}, punchline: {} };
    for (const gv of Object.values(STATE.galaVotes || {})) {
      for (const cat of ["bestPair", "absurd", "punchline"]) {
        const rid = gv && gv[cat];
        if (rid) galaTally[cat][rid] = (galaTally[cat][rid] || 0) + 1;
      }
    }

    const approvedQuotes = (STATE.quotes || []).filter((q) => q.approved);
    const curRound = roundsOut.find((r) => r.id === STATE.currentRoundId) || null;
    const flags = { ...DEFAULT_FLAGS, ...(STATE.featureFlags || {}) };

    const { shielded, shieldedNames, pushVoteCount, pushRanking, pushSlots, pushWinners } = computePushData();
    const pushByLower = new Map(pushRanking.map((x) => [x.name.toLowerCase(), x.votes]));
    const volunteerIds = new Set((STATE.volunteers || []).map((v) => v.guestId));

    const guestNamesSet = new Set();
    const allGuestsByLow = new Map();
    for (const [gid, g] of Object.entries(STATE.guests || {})) {
      const n = String((g && g.name) || "").trim().replace(/\s+/g, " ");
      if (!n) continue;
      const low = n.toLowerCase();
      const isShielded = shielded.has(gid);
      if (!isShielded) guestNamesSet.add(n);
      const prev = allGuestsByLow.get(low);
      const lastSeen = Number(g && g.lastSeen) || 0;
      if (!prev) {
        allGuestsByLow.set(low, {
          guestId: gid,
          name: n,
          shielded: isShielded,
          isVolunteer: volunteerIds.has(gid),
          pushVotes: pushByLower.get(low) || 0,
          _lastSeen: lastSeen
        });
      } else {
        if (lastSeen >= prev._lastSeen) {
          prev.guestId = gid;
          prev.name = n;
          prev._lastSeen = lastSeen;
        }
        prev.shielded = prev.shielded || isShielded;
        prev.isVolunteer = prev.isVolunteer || volunteerIds.has(gid);
      }
    }
    const allGuests = Array.from(allGuestsByLow.values())
      .map(({ _lastSeen, ...rest }) => rest)
      .sort((a, b) => a.name.localeCompare(b.name, "pl"));
    const guestNames = Array.from(guestNamesSet).sort((a, b) => a.localeCompare(b, "pl"));

    return {
      activeIp,
      allIps: ALL_IPS,
      serverUrl: `http://${activeIp}:${boundPort}`,
      tvUrl: `http://${activeIp}:${boundPort}/tv`,
      hostUrl: `http://${activeIp}:${boundPort}/host`,
      guestUrl: `http://${activeIp}:${boundPort}/g`,
      phase: STATE.phase,
      viewMode: STATE.viewMode || "standalone",
      activePair: STATE.activePair || "",
      activeCast: Array.isArray(STATE.activeCast) ? STATE.activeCast : [],
      scenePreview: STATE.scenePreview || null,
      currentRoundId: STATE.currentRoundId,
      currentRoundVoteCount: curRound ? curRound.voteCount : 0,
      rounds: roundsOut,
      galaVoteCount: Object.keys(STATE.galaVotes || {}).length,
      galaRevealed: Boolean(STATE.galaRevealed),
      galaTally,
      trapWords: STATE.trapWords || [],
      quotes: includeHostExtras ? (STATE.quotes || []) : approvedQuotes,
      approvedQuotes,
      autoApproveQuotes: Boolean(STATE.autoApproveQuotes),
      volunteers: STATE.volunteers || [],
      guestCount: Object.keys(STATE.guests || {}).length,
      guestNames,
      shieldedNames: Array.from(shieldedNames),
      featureFlags: flags,
      wifi: {
        ssid: STATE.wifi.ssid,
        security: STATE.wifi.security,
        hidden: STATE.wifi.hidden,
        configured: Boolean(STATE.wifi.ssid),
        detectedSsid,
        ...(includeHostExtras ? { password: STATE.wifi.password } : {})
      },
      pushVoteCount,
      pushRanking,
      pushSlots,
      pushWinners,
      tvCmdSeq: STATE.tvCmdSeq || 0,
      lastTvCmd: STATE.lastTvCmd || null,
      ...(includeHostExtras
        ? {
            allGuests,
            clipsCatalog: CLIPS_CATALOG,
            tvCmds: STATE.tvCmdQueue || [],
            tvStatus: TV_STATUS,
            tvOnline: Boolean(TV_STATUS) && Date.now() - TV_STATUS_AT < 8000
          }
        : {}),
      updatedAt: STATE.updatedAt
    };
  }

  function isLocalClient(req) {
    const addr = (req.socket && req.socket.remoteAddress) || "";
    return addr === "127.0.0.1" || addr === "::1" || addr === "::ffff:127.0.0.1";
  }

  function isHostAuthorized(req, urlObj) {
    if (isLocalClient(req)) return true;
    // EventSource i <img> nie wysyłają nagłówków, więc PIN może też przyjść w ?pin=
    const pin = String(req.headers["x-host-pin"] || (urlObj && urlObj.searchParams.get("pin")) || "").trim();
    return pin === String(STATE.pin || "3535");
  }

  function clientInfo(req, urlObj) {
    const local = isLocalClient(req);
    const wantHost = urlObj.searchParams.get("role") === "host";
    return {
      local,
      includeHost: (wantHost && isHostAuthorized(req, urlObj)) || local,
      guestId: (urlObj.searchParams.get("guestId") || "").trim()
    };
  }

  function personalizeState(base, client) {
    const data = { ...base, isLocal: client.local };
    if (client.local) data.hostPin = String(STATE.pin || "3535");
    const guestId = client.guestId;
    if (guestId) {
      const myVotes = {};
      for (const r of STATE.rounds || []) {
        if (r.votes && r.votes[guestId]) myVotes[r.id] = r.votes[guestId];
      }
      data.myVotes = myVotes;
      data.myGala = (STATE.galaVotes || {})[guestId] || {};
      data.isVolunteer = (STATE.volunteers || []).some((v) => v.guestId === guestId);
      data.myPushVote = extractPushVote((STATE.pushVotes || {})[guestId]).target;
      data.myShielded = (STATE.shieldedGuests || []).includes(guestId);
    }
    return data;
  }

  function sendJson(res, obj, code = 200) {
    const raw = Buffer.from(JSON.stringify(obj), "utf-8");
    res.writeHead(code, {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "Content-Length": raw.length
    });
    res.end(raw);
  }

  function sendFile(res, filename, contentType = "text/html; charset=utf-8") {
    const full = path.join(publicDir, filename);
    if (!fs.existsSync(full)) {
      res.writeHead(404);
      res.end("Not found");
      return;
    }
    const raw = fs.readFileSync(full);
    res.writeHead(200, {
      "Content-Type": contentType,
      "Cache-Control": "no-store",
      "Content-Length": raw.length
    });
    res.end(raw);
  }

  // Pliki pomocnicze (fonty, CSS Tailwinda) — wszystko lokalnie, bez internetu.
  const STATIC_TYPES = {
    ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".woff2": "font/woff2",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".ico": "image/x-icon",
    ".mp3": "audio/mpeg",
    ".txt": "text/plain; charset=utf-8"
  };

  function serveStatic(res, urlPath) {
    let rel;
    try {
      rel = decodeURIComponent(urlPath);
    } catch (_) {
      return false;
    }
    const type = STATIC_TYPES[path.extname(rel).toLowerCase()];
    if (!type) return false;
    const root = path.resolve(publicDir);
    const full = path.resolve(root, "." + rel);
    if (!full.startsWith(root + path.sep)) return false;
    let raw;
    try {
      raw = fs.readFileSync(full);
    } catch (_) {
      return false;
    }
    res.writeHead(200, {
      "Content-Type": type,
      // CSS/JS zmieniają się z wersją aplikacji, fonty i obrazki nie.
      "Cache-Control": /\.(css|js)$/.test(full) ? "no-cache" : "public, max-age=604800",
      "Content-Length": raw.length
    });
    res.end(raw);
    return true;
  }

  function readJson(req) {
    return new Promise((resolve, reject) => {
      const chunks = [];
      let total = 0;
      req.on("data", (c) => {
        total += c.length;
        if (total > 1024 * 1024) {
          reject(new Error("Payload too large"));
          req.destroy();
          return;
        }
        chunks.push(c);
      });
      req.on("end", () => {
        if (!chunks.length) return resolve({});
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString("utf-8")));
        } catch (err) {
          reject(err);
        }
      });
      req.on("error", reject);
    });
  }

  const server = http.createServer(async (req, res) => {
    const urlObj = new URL(req.url, `http://localhost:${boundPort}`);
    const p = urlObj.pathname;

    if (req.method === "GET") {
      if (p === "/" || p === "/tv" || p === "/tv.html") return sendFile(res, "tv.html");
      if (p === "/host" || p === "/host.html") return sendFile(res, "host.html");
      if (p === "/g" || p === "/g/" || p === "/guest" || p === "/guest.html") return sendFile(res, "guest.html");

      if (p === "/qr.svg") {
        const activeIp = getActiveIp();
        const target = urlObj.searchParams.get("target") || "guest";
        const custom = urlObj.searchParams.get("text") || "";
        let txt;
        if (target === "wifi") {
          // Kod zawiera hasło do Wi-Fi: tylko dla ekranu TV (ten komputer) lub z PIN-em.
          if (!isHostAuthorized(req, urlObj)) {
            res.writeHead(403);
            res.end("Forbidden");
            return;
          }
          txt = buildWifiQrText(STATE.wifi);
          if (!txt) {
            res.writeHead(404);
            res.end("Wi-Fi not configured");
            return;
          }
        } else {
          txt = custom
            ? custom
            : target === "host"
              ? `http://${activeIp}:${boundPort}/host`
              : `http://${activeIp}:${boundPort}/g`;
        }
        try {
          const svg = await QRCode.toString(txt, {
            type: "svg",
            margin: 2,
            color: { dark: "#110e12", light: "#f4efe4" }
          });
          const buf = Buffer.from(svg, "utf-8");
          res.writeHead(200, {
            "Content-Type": "image/svg+xml; charset=utf-8",
            "Cache-Control": "no-store",
            "Content-Length": buf.length
          });
          res.end(buf);
        } catch (_) {
          res.writeHead(500);
          res.end("QR Error");
        }
        return;
      }

      if (p === "/api/state") {
        const client = clientInfo(req, urlObj);
        return sendJson(res, personalizeState(computeSummary(client.includeHost), client));
      }

      if (p === "/api/events") {
        const client = { ...clientInfo(req, urlObj), res };
        req.socket.setTimeout(0);
        req.socket.setNoDelay(true);
        req.socket.setKeepAlive(true, 10000);
        res.writeHead(200, {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-store",
          Connection: "keep-alive",
          "X-Accel-Buffering": "no"
        });
        res.write("retry: 1500\n\n");
        SSE_CLIENTS.add(client);
        sseWrite(client, "state", personalizeState(computeSummary(client.includeHost), client));
        const drop = () => SSE_CLIENTS.delete(client);
        req.on("close", drop);
        res.on("error", drop);
        return;
      }

      if (serveStatic(res, p)) return;

      res.writeHead(404);
      res.end("Not found");
      return;
    }

    if (req.method === "POST") {
      let body = {};
      try {
        body = await readJson(req);
      } catch (_) {
        return sendJson(res, { ok: false, error: "Błędny format danych" }, 400);
      }

      if (p === "/api/host/verify_pin") {
        const pin = String(body.pin || "").trim();
        const ok = isLocalClient(req) || pin === String(STATE.pin || "3535");
        return sendJson(res, { ok }, ok ? 200 : 403);
      }

      if (p.startsWith("/api/host/")) {
        if (!isHostAuthorized(req)) {
          return sendJson(res, { ok: false, error: "Wymagany PIN reżysera" }, 403);
        }

        if (p === "/api/host/set_wifi") {
          STATE.wifi = normalizeWifi({
            ssid: String(body.ssid || "").trim(),
            password: body.password,
            security: body.security,
            hidden: body.hidden
          });
          saveState();
          return sendJson(res, { ok: true, state: computeSummary(true) });
        }

        if (p === "/api/host/set_ip") {
          const ip = String(body.ip || "").trim();
          ALL_IPS = detectAllIps();
          if (ALL_IPS.includes(ip)) {
            STATE.selectedIp = ip;
            saveState();
          }
          return sendJson(res, { ok: true, state: computeSummary(true) });
        }

        if (p === "/api/host/phase") {
          const ph = body.phase;
          if (["foyer", "projection", "voting", "antrakt", "gala"].includes(ph)) {
            STATE.phase = ph;
            if (ph === "gala" && body.revealed !== undefined) {
              STATE.galaRevealed = Boolean(body.revealed);
            }
            saveState();
          }
          return sendJson(res, { ok: true, state: computeSummary(true) });
        }

        if (p === "/api/host/gala_reveal") {
          STATE.galaRevealed = body.revealed !== undefined ? Boolean(body.revealed) : true;
          STATE.phase = "gala";
          saveState();
          return sendJson(res, { ok: true, state: computeSummary(true) });
        }

        if (p === "/api/host/view_mode") {
          const mode = body.mode;
          if (mode === "full" || mode === "standalone") {
            STATE.viewMode = mode;
            saveState();
          }
          return sendJson(res, { ok: true, state: computeSummary(true) });
        }

        if (p === "/api/host/scene_preview") {
          STATE.scenePreview = normalizeScenePreview(body);
          saveState();
          return sendJson(res, { ok: true, state: computeSummary(true) });
        }

        if (p === "/api/host/clips_catalog") {
          const list = Array.isArray(body.clips) ? body.clips : [];
          CLIPS_CATALOG = list.slice(0, 200).map((c, idx) => ({
            id: String((c && c.id) || `clip_${idx + 1}`).slice(0, 64),
            number: Number(c && c.number) || idx + 1,
            title: String((c && c.title) || `Rolka #${idx + 1}`).trim().slice(0, 80),
            cast: String((c && c.cast) || "2 os.").trim().slice(0, 20),
            category: String((c && c.category) || "").trim().slice(0, 40),
            roles: Array.isArray(c && c.roles)
              ? c.roles.map((r) => String(r || "").trim().slice(0, 48)).filter(Boolean).slice(0, 8)
              : String((c && c.roles) || "")
                  .split(",")
                  .map((r) => r.trim().slice(0, 48))
                  .filter(Boolean)
                  .slice(0, 8),
            startSec: Math.max(0, Number(c && c.startSec) || 0),
            durationSec: Math.max(0, Number(c && c.durationSec) || 0),
            played: Boolean(c && c.played)
          }));
          scheduleBroadcast(true);
          return sendJson(res, { ok: true });
        }

        if (p === "/api/host/stage_pair") {
          const { cast, pair } = normalizeCast(body.cast, body.pair);
          STATE.activeCast = cast;
          STATE.activePair = pair;
          const clearIds = Array.isArray(body.clearVolunteerIds) ? body.clearVolunteerIds : [];
          if (clearIds.length) {
            STATE.volunteers = (STATE.volunteers || []).filter((v) => !clearIds.includes(v.guestId));
          }
          if (body.clearPushVotes) {
            STATE.pushVotes = {};
          }
          // Ujednolicenie oceniania: zmiana składu w trakcie projekcji lub głosowania
          // od razu aktualizuje bieżącą rundę na telefonach gości.
          const shouldSyncRound = Boolean(body.syncCurrentRound) || STATE.phase === "projection" || STATE.phase === "voting";
          if (shouldSyncRound && STATE.currentRoundId && pair) {
            const cur = (STATE.rounds || []).find((r) => r.id === STATE.currentRoundId);
            if (cur) {
              cur.pair = pair;
              cur.cast = cast;
            }
          }
          saveState();
          return sendJson(res, { ok: true, state: computeSummary(true) });
        }

        if (p === "/api/host/push_apply") {
          const { pushRanking, pushSlots } = computePushData();
          const slots = Math.max(1, Math.min(8, Number(body.slots) || pushSlots || 2));
          const winners = pushRanking.slice(0, slots);
          if (!winners.length) {
            return sendJson(res, { ok: false, error: "Brak głosów na wypchnięcie" }, 400);
          }
          const sceneRoles = (STATE.scenePreview && Array.isArray(STATE.scenePreview.roles)) ? STATE.scenePreview.roles : [];
          const cast = winners.map((w, i) => ({
            name: w.name,
            role: sceneRoles[i] || `Postać ${i + 1}`
          }));
          STATE.activeCast = cast;
          STATE.activePair = cast.map((c) => c.name).join(" & ").slice(0, 120);
          if (body.clearVotes !== false) {
            STATE.pushVotes = {};
          }
          if ((STATE.phase === "projection" || STATE.phase === "voting") && STATE.currentRoundId) {
            const cur = (STATE.rounds || []).find((r) => r.id === STATE.currentRoundId);
            if (cur) {
              cur.pair = STATE.activePair;
              cur.cast = cast;
            }
          }
          saveState();
          return sendJson(res, { ok: true, state: computeSummary(true) });
        }

        if (p === "/api/host/add_round") {
          const num = (STATE.rounds || []).length + 1;
          const incoming = normalizeCast(
            Array.isArray(body.cast) && body.cast.length ? body.cast : STATE.activeCast,
            String(body.pair || "").trim() || STATE.activePair || `Para #${num}`
          );
          const pair = incoming.pair || `Para #${num}`;
          const cast = incoming.cast;
          const title = String(body.title || "").trim() || "Scena niespodzianka";
          const roles = String(body.roles || "2 os.").trim() || "2 os.";
          const rid = `r${num}_${Date.now()}`;
          STATE.rounds.push({
            id: rid,
            num,
            pair: pair.slice(0, 120),
            cast,
            title: title.slice(0, 80),
            roles: roles.slice(0, 20),
            votes: {}
          });
          STATE.currentRoundId = rid;
          STATE.activePair = pair.slice(0, 120);
          STATE.activeCast = cast;
          if (["foyer", "projection", "voting", "antrakt", "gala"].includes(body.phase)) {
            STATE.phase = body.phase;
          }
          saveState();
          return sendJson(res, { ok: true, roundId: rid, state: computeSummary(true) });
        }

        if (p === "/api/host/select_round") {
          const rid = body.roundId;
          const target = (STATE.rounds || []).find((r) => r.id === rid);
          if (target) {
            STATE.currentRoundId = rid;
            STATE.activePair = target.pair;
            STATE.activeCast = Array.isArray(target.cast) && target.cast.length
              ? target.cast
              : normalizeCast([], target.pair).cast;
            saveState();
          }
          return sendJson(res, { ok: true, state: computeSummary(true) });
        }

        if (p === "/api/host/delete_round") {
          const rid = body.roundId;
          STATE.rounds = (STATE.rounds || []).filter((r) => r.id !== rid);
          STATE.rounds.forEach((r, idx) => { r.num = idx + 1; });
          if (STATE.currentRoundId === rid) {
            STATE.currentRoundId = STATE.rounds.length ? STATE.rounds[STATE.rounds.length - 1].id : null;
          }
          saveState();
          return sendJson(res, { ok: true, state: computeSummary(true) });
        }

        if (p === "/api/host/trap_used") {
          const ids = Array.isArray(body.ids) ? body.ids : (body.id ? [body.id] : []);
          for (const tw of STATE.trapWords || []) {
            if (ids.includes(tw.id)) {
              tw.used = body.used !== undefined ? Boolean(body.used) : !tw.used;
            }
          }
          saveState();
          return sendJson(res, { ok: true, state: computeSummary(true) });
        }

        if (p === "/api/host/trap_delete") {
          STATE.trapWords = (STATE.trapWords || []).filter((t) => t.id !== body.id);
          saveState();
          return sendJson(res, { ok: true, state: computeSummary(true) });
        }

        if (p === "/api/host/quote_approve") {
          for (const q of STATE.quotes || []) {
            if (q.id === body.id) q.approved = !q.approved;
          }
          saveState();
          return sendJson(res, { ok: true, state: computeSummary(true) });
        }

        if (p === "/api/host/quote_delete") {
          STATE.quotes = (STATE.quotes || []).filter((q) => q.id !== body.id);
          saveState();
          return sendJson(res, { ok: true, state: computeSummary(true) });
        }

        if (p === "/api/host/toggle_auto_approve") {
          STATE.autoApproveQuotes = !STATE.autoApproveQuotes;
          saveState();
          return sendJson(res, { ok: true, state: computeSummary(true) });
        }

        if (p === "/api/host/clear_volunteer") {
          STATE.volunteers = (STATE.volunteers || []).filter((v) => v.guestId !== body.guestId);
          saveState();
          return sendJson(res, { ok: true, state: computeSummary(true) });
        }

        if (p === "/api/host/tv_status") {
          const raw = JSON.stringify(body || {});
          if (raw.length < 40000) {
            TV_STATUS = body;
            TV_STATUS_AT = Date.now();
            scheduleBroadcast(true);
          }
          return sendJson(res, { ok: true });
        }

        if (p === "/api/host/tv_cmd") {
          const cmd = String(body.cmd || "").trim().slice(0, 40);
          const payload = body.payload && typeof body.payload === "object" ? body.payload : {};
          STATE.tvCmdSeq = (STATE.tvCmdSeq || 0) + 1;
          STATE.lastTvCmd = { seq: STATE.tvCmdSeq, cmd, payload, ts: Date.now() };
          // Kolejka: kilka szybkich kliknięć pod rząd nie gubi komend.
          STATE.tvCmdQueue = (STATE.tvCmdQueue || []).concat([STATE.lastTvCmd]).slice(-30);
          if (cmd === "antrakt") STATE.phase = (STATE.phase === "antrakt") ? "foyer" : "antrakt";
          else if (cmd === "gala") STATE.phase = (STATE.phase === "gala") ? "foyer" : "gala";
          else if (cmd === "clear_overlays" && payload && payload.all && (STATE.phase === "antrakt" || STATE.phase === "gala")) STATE.phase = "foyer";
          else if (cmd === "foyer") STATE.phase = "foyer";
          saveState();
          return sendJson(res, { ok: true, state: computeSummary(true) });
        }

        if (p === "/api/host/toggle_flag") {
          const key = String(body.key || "").trim();
          if (Object.prototype.hasOwnProperty.call(DEFAULT_FLAGS, key)) {
            const ff = { ...DEFAULT_FLAGS, ...(STATE.featureFlags || {}) };
            ff[key] = body.value !== undefined ? Boolean(body.value) : !ff[key];
            STATE.featureFlags = ff;
            saveState();
          }
          return sendJson(res, { ok: true, state: computeSummary(true) });
        }

        if (p === "/api/host/push_clear") {
          STATE.pushVotes = {};
          saveState();
          return sendJson(res, { ok: true, state: computeSummary(true) });
        }

        if (p === "/api/host/reset_all") {
          const keepPin = STATE.pin || "3535";
          const keepIp = STATE.selectedIp || ALL_IPS[0];
          const keepWifi = STATE.wifi;
          const keepSeq = STATE.tvCmdSeq || 0;
          const keepViewMode = STATE.viewMode || "standalone";
          STATE = createDefaultState();
          STATE.pin = keepPin;
          STATE.selectedIp = keepIp;
          STATE.wifi = normalizeWifi(keepWifi);
          STATE.viewMode = keepViewMode;
          // Numeracja komend TV musi rosnąć dalej, inaczej TV ignorowałby nowe komendy.
          STATE.tvCmdSeq = keepSeq;
          saveState();
          return sendJson(res, { ok: true, state: computeSummary(true) });
        }

        return sendJson(res, { ok: false, error: "Unknown host route" }, 404);
      }

      // --- GUEST ENDPOINTS ---
      const gid = String(body.guestId || "").trim();
      const gname = String(body.guestName || "Gość").trim().slice(0, 36) || "Gość";

      if (p === "/api/guest/join") {
        if (gid) {
          STATE.guests[gid] = { name: gname, lastSeen: Math.floor(Date.now() / 1000) };
          saveState();
        }
        return sendJson(res, { ok: true });
      }

      if (p === "/api/guest/vote") {
        const rid = body.roundId;
        const stars = body.stars;
        const stamp = String(body.stamp || "").trim().slice(0, 40);
        if (!gid || !rid || typeof stars !== "number" || stars < 1 || stars > 5) {
          return sendJson(res, { ok: false, error: "Błędne dane głosu" }, 400);
        }
        STATE.guests[gid] = { name: gname, lastSeen: Math.floor(Date.now() / 1000) };
        const target = (STATE.rounds || []).find((r) => r.id === rid);
        if (!target) return sendJson(res, { ok: false, error: "Nie znaleziono aktywnej rundy" }, 404);
        target.votes = target.votes || {};
        target.votes[gid] = { stars: Math.round(stars), stamp, name: gname };
        saveState();
        return sendJson(res, { ok: true });
      }

      if (p === "/api/guest/gala") {
        if (!gid) return sendJson(res, { ok: false, error: "Brak ID gościa" }, 400);
        STATE.guests[gid] = { name: gname, lastSeen: Math.floor(Date.now() / 1000) };
        STATE.galaVotes[gid] = {
          bestPair: String(body.bestPair || ""),
          absurd: String(body.absurd || ""),
          punchline: String(body.punchline || "")
        };
        saveState();
        return sendJson(res, { ok: true });
      }

      if (p === "/api/guest/trap") {
        const text = String(body.text || "").trim().slice(0, 50);
        if (!text) return sendJson(res, { ok: false, error: "Wpisz słowo" }, 400);
        const rl = checkRateLimit(gid || gname, "trap", 5000);
        if (!rl.ok) return sendJson(res, { ok: false, error: `Odczekaj ${rl.wait} s przed kolejnym słowem.` }, 429);
        STATE.guests[gid] = { name: gname, lastSeen: Math.floor(Date.now() / 1000) };
        STATE.trapWords.unshift({ id: `tw_${Date.now()}`, text, author: gname, used: false });
        saveState();
        return sendJson(res, { ok: true });
      }

      if (p === "/api/guest/quote") {
        const text = String(body.text || "").trim().slice(0, 160);
        const roundLabel = String(body.roundLabel || "").trim().slice(0, 60);
        if (!text) return sendJson(res, { ok: false, error: "Wpisz cytat" }, 400);
        const rl = checkRateLimit(gid || gname, "quote", 5000);
        if (!rl.ok) return sendJson(res, { ok: false, error: `Odczekaj ${rl.wait} s przed kolejnym cytatem.` }, 429);
        STATE.guests[gid] = { name: gname, lastSeen: Math.floor(Date.now() / 1000) };
        const approved = Boolean(STATE.autoApproveQuotes);
        STATE.quotes.unshift({ id: `q_${Date.now()}`, text, roundLabel, author: gname, approved });
        saveState();
        return sendJson(res, { ok: true, approved });
      }

      if (p === "/api/guest/push") {
        if (!gid) return sendJson(res, { ok: false, error: "Brak ID gościa" }, 400);
        STATE.guests[gid] = { name: gname, lastSeen: Math.floor(Date.now() / 1000) };
        if (body.clear) {
          delete STATE.pushVotes[gid];
          saveState();
          const pd = computePushData();
          return sendJson(res, { ok: true, myPushVote: "", pushRanking: pd.pushRanking, pushVoteCount: pd.pushVoteCount, pushSlots: pd.pushSlots, pushWinners: pd.pushWinners });
        }
        const rawTarget = String(body.target || "").replace(/\s+/g, " ").trim().slice(0, 40);
        if (!rawTarget) return sendJson(res, { ok: false, error: "Wybierz lub wpisz imię" }, 400);
        const { shieldedNames, canonicalNames } = computePushData();
        const low = rawTarget.toLowerCase();
        if (shieldedNames.has(low)) {
          return sendJson(res, { ok: false, error: `${canonicalNames.get(low) || rawTarget} ma Tarczę i odpoczywa w tej rundzie.` }, 400);
        }
        const canonical = canonicalNames.get(low) || rawTarget;
        STATE.pushVotes[gid] = { target: canonical, ts: Date.now() };
        saveState();
        const pd = computePushData();
        return sendJson(res, {
          ok: true,
          myPushVote: canonical,
          pushRanking: pd.pushRanking,
          pushVoteCount: pd.pushVoteCount,
          pushSlots: pd.pushSlots,
          pushWinners: pd.pushWinners
        });
      }

      if (p === "/api/guest/shield") {
        if (!gid) return sendJson(res, { ok: false }, 400);
        STATE.guests[gid] = { name: gname, lastSeen: Math.floor(Date.now() / 1000) };
        STATE.shieldedGuests = STATE.shieldedGuests || [];
        let isShielded = false;
        const idx = STATE.shieldedGuests.indexOf(gid);
        if (idx >= 0) {
          STATE.shieldedGuests.splice(idx, 1);
          isShielded = false;
        } else {
          STATE.shieldedGuests.push(gid);
          isShielded = true;
        }
        saveState();
        return sendJson(res, { ok: true, myShielded: isShielded });
      }

      if (p === "/api/guest/volunteer") {
        if (!gid) return sendJson(res, { ok: false }, 400);
        STATE.guests[gid] = { name: gname, lastSeen: Math.floor(Date.now() / 1000) };
        const exists = (STATE.volunteers || []).some((v) => v.guestId === gid);
        if (exists) {
          STATE.volunteers = STATE.volunteers.filter((v) => v.guestId !== gid);
        } else {
          STATE.volunteers.push({ guestId: gid, name: gname, ts: Math.floor(Date.now() / 1000) });
        }
        saveState();
        return sendJson(res, { ok: true, isVolunteer: !exists });
      }

      return sendJson(res, { ok: false, error: "Unknown route" }, 404);
    }

    res.writeHead(405);
    res.end("Method Not Allowed");
  });

  // Otwarte strumienie SSE blokowałyby zamknięcie serwera przy wyjściu z aplikacji.
  const originalClose = server.close.bind(server);
  server.close = (cb) => {
    clearInterval(heartbeat);
    for (const client of SSE_CLIENTS) {
      try { client.res.end(); } catch (_) {}
    }
    SSE_CLIENTS.clear();
    return originalClose(cb);
  };

  return new Promise((resolve, reject) => {
    const tryListen = (portAttempt, remaining) => {
      server.once("error", (err) => {
        if (err.code === "EADDRINUSE" && remaining > 0) {
          tryListen(portAttempt + 1, remaining - 1);
        } else {
          reject(err);
        }
      });
      server.listen(portAttempt, "0.0.0.0", () => {
        boundPort = portAttempt;
        resolve({ server, port: boundPort, getActiveIp });
      });
    };
    tryListen(boundPort, 10);
  });
}

module.exports = { startServer, detectAllIps, buildWifiQrText };

if (require.main === module) {
  startServer({ port: Number(process.env.PORT) || 8080 })
    .then(({ port, getActiveIp }) => {
      const ip = getActiveIp();
      console.log("============================================================");
      console.log("  SALA PROJEKCYJNA 35MM — SERWER WI-FI (NODE.JS)");
      console.log("============================================================");
      console.log(`  Ekran TV:    http://localhost:${port}/tv`);
      console.log(`  Rezyserka:   http://${ip}:${port}/host   [PIN: 3535]`);
      console.log(`  Goscie (QR): http://${ip}:${port}/g`);
      console.log("============================================================");
    })
    .catch((err) => {
      console.error("Nie udalo sie uruchomic serwera:", err);
      process.exit(1);
    });
}
