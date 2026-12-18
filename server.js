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
    activePair: "",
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
  // Stan ekranu TV raportowany co sekundę przez sam TV; tylko w pamięci, nie na dysku.
  let TV_STATUS = null;
  let TV_STATUS_AT = 0;
  STATE.wifi = normalizeWifi(STATE.wifi);
  let detectedSsid = "";
  detectCurrentSsid().then((ssid) => {
    detectedSsid = ssid;
    if (ssid) scheduleBroadcast();
  });
  if (!ALL_IPS.includes(STATE.selectedIp)) {
    STATE.selectedIp = ALL_IPS[0];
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

    const pushCounts = {};
    for (const target of Object.values(STATE.pushVotes || {})) {
      const t = String(target || "").trim();
      if (t) pushCounts[t] = (pushCounts[t] || 0) + 1;
    }
    const pushRanking = Object.entries(pushCounts)
      .sort((a, b) => b[1] - a[1] || a[0].toLowerCase().localeCompare(b[0].toLowerCase()))
      .map(([name, votes]) => ({ name, votes }));

    const shielded = new Set(STATE.shieldedGuests || []);
    const guestNamesSet = new Set();
    for (const [gid, g] of Object.entries(STATE.guests || {})) {
      const n = String((g && g.name) || "").trim();
      if (n && !shielded.has(gid)) guestNamesSet.add(n);
    }
    const guestNames = Array.from(guestNamesSet).sort((a, b) => a.localeCompare(b, "pl"));

    return {
      activeIp,
      allIps: ALL_IPS,
      serverUrl: `http://${activeIp}:${boundPort}`,
      tvUrl: `http://${activeIp}:${boundPort}/tv`,
      hostUrl: `http://${activeIp}:${boundPort}/host`,
      guestUrl: `http://${activeIp}:${boundPort}/g`,
      phase: STATE.phase,
      activePair: STATE.activePair || "",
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
      featureFlags: flags,
      wifi: {
        ssid: STATE.wifi.ssid,
        security: STATE.wifi.security,
        hidden: STATE.wifi.hidden,
        configured: Boolean(STATE.wifi.ssid),
        detectedSsid,
        ...(includeHostExtras ? { password: STATE.wifi.password } : {})
      },
      pushVoteCount: Object.keys(STATE.pushVotes || {}).length,
      pushRanking,
      tvCmdSeq: STATE.tvCmdSeq || 0,
      lastTvCmd: STATE.lastTvCmd || null,
      ...(includeHostExtras
        ? {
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
      data.myPushVote = (STATE.pushVotes || {})[guestId] || "";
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
      if (p.startsWith("/g") || p === "/guest" || p === "/guest.html") return sendFile(res, "guest.html");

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

        if (p === "/api/host/stage_pair") {
          STATE.activePair = String(body.pair || "").trim().slice(0, 80);
          const clearIds = Array.isArray(body.clearVolunteerIds) ? body.clearVolunteerIds : [];
          if (clearIds.length) {
            STATE.volunteers = (STATE.volunteers || []).filter((v) => !clearIds.includes(v.guestId));
          }
          saveState();
          return sendJson(res, { ok: true, state: computeSummary(true) });
        }

        if (p === "/api/host/add_round") {
          const num = (STATE.rounds || []).length + 1;
          const pair = String(body.pair || "").trim() || STATE.activePair || `Para #${num}`;
          const title = String(body.title || "").trim() || "Scena niespodzianka";
          const roles = String(body.roles || "2 os.").trim() || "2 os.";
          const rid = `r${num}_${Date.now()}`;
          STATE.rounds.push({
            id: rid,
            num,
            pair: pair.slice(0, 80),
            title: title.slice(0, 80),
            roles: roles.slice(0, 20),
            votes: {}
          });
          STATE.currentRoundId = rid;
          STATE.activePair = pair.slice(0, 80);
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
          if (raw.length < 20000) {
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
          if (cmd === "antrakt") STATE.phase = "antrakt";
          else if (cmd === "gala") STATE.phase = "gala";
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
          STATE = createDefaultState();
          STATE.pin = keepPin;
          STATE.selectedIp = keepIp;
          STATE.wifi = normalizeWifi(keepWifi);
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
        const target = String(body.target || "").trim().slice(0, 40);
        if (!gid || !target) return sendJson(res, { ok: false, error: "Wybierz lub wpisz imię" }, 400);
        STATE.guests[gid] = { name: gname, lastSeen: Math.floor(Date.now() / 1000) };
        STATE.pushVotes[gid] = target;
        saveState();
        return sendJson(res, { ok: true, myPushVote: target });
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
