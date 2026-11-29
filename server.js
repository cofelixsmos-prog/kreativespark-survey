// Serves the survey and stores every completed response in responses.json.
// Run: node server.js   →   http://localhost:3000

const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const PORT = process.env.PORT || 3000;
const ROOT = __dirname;
const DATA_FILE = path.join(ROOT, "responses.json");
const MAX_BODY = 100 * 1024;

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
};

// Files the browser is allowed to fetch. responses.json and server code stay private.
const PUBLIC_FILES = new Set(["index.html", "mascot.png"]);

function readResponses() {
  try {
    return JSON.parse(fs.readFileSync(DATA_FILE, "utf8"));
  } catch (err) {
    if (err.code === "ENOENT") return [];
    throw err;
  }
}

// Write to a temp file then rename, so a crash mid-write never corrupts responses.json.
function writeResponses(list) {
  const tmp = DATA_FILE + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(list, null, 2));
  fs.renameSync(tmp, DATA_FILE);
}

// Serialize writes so two submissions arriving together can't overwrite each other.
let queue = Promise.resolve();
function saveResponse(entry) {
  queue = queue.then(() => {
    const list = readResponses();
    list.push(entry);
    writeResponses(list);
    return list.length;
  });
  return queue;
}

function sendJSON(res, status, body) {
  res.writeHead(status, { "Content-Type": MIME[".json"] });
  res.end(JSON.stringify(body));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(Object.assign(new Error("Payload too large"), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

async function handleSubmit(req, res) {
  try {
    const raw = await readBody(req);
    let data;
    try {
      data = JSON.parse(raw);
    } catch {
      return sendJSON(res, 400, { error: "Invalid JSON" });
    }
    if (!data || !Array.isArray(data.responses)) {
      return sendJSON(res, 400, { error: "Missing responses array" });
    }
    const entry = {
      id: crypto.randomUUID(),
      receivedAt: new Date().toISOString(),
      submittedAt: data.submittedAt || null,
      durationSeconds: data.durationSeconds ?? null,
      responses: data.responses,
    };
    const total = await saveResponse(entry);
    console.log(`Saved response ${entry.id} (total: ${total})`);
    sendJSON(res, 201, { ok: true, id: entry.id });
  } catch (err) {
    console.error("Failed to save response:", err);
    sendJSON(res, err.status || 500, { error: err.status ? err.message : "Could not save response" });
  }
}

function serveStatic(req, res) {
  const urlPath = decodeURIComponent(new URL(req.url, "http://x").pathname);
  const name = urlPath === "/" ? "index.html" : urlPath.replace(/^\/+/, "");
  if (!PUBLIC_FILES.has(name)) {
    res.writeHead(404, { "Content-Type": "text/plain" });
    return res.end("Not found");
  }
  fs.readFile(path.join(ROOT, name), (err, buf) => {
    if (err) {
      res.writeHead(500, { "Content-Type": "text/plain" });
      return res.end("Server error");
    }
    res.writeHead(200, { "Content-Type": MIME[path.extname(name)] || "application/octet-stream" });
    res.end(buf);
  });
}

const server = http.createServer((req, res) => {
  const { pathname } = new URL(req.url, "http://x");

  if (pathname === "/api/responses") {
    if (req.method === "POST") return handleSubmit(req, res);
    res.writeHead(405, { Allow: "POST" });
    return res.end();
  }

  if (req.method === "GET") return serveStatic(req, res);

  res.writeHead(405, { Allow: "GET" });
  res.end();
});

server.listen(PORT, () => {
  console.log(`Survey running at http://localhost:${PORT}`);
  console.log(`Responses are saved to ${DATA_FILE}`);
});
