/**
 * Static server + robust API proxy with ArcFace compare.
 * English comments everywhere.
 *
 * Key fixes vs last version:
 *  - Strong error surfacing: we return upstream status + response text when non-OK.
 *  - ArcFace proxy now tries path variants to avoid 404 (with/without trailing slash).
 *  - Adds Accept header; always sends empty 'url' field as the API example shows.
 *  - Debug logs gated by DEBUG=1 (do not enable in prod unless needed).
 *
 * ENV you may set:
 *   HOST=0.0.0.0
 *   PORT=8080
 *   UPSTREAM_IDENTIFY=https://ai.api.fr.aiengines.ir/face-recognizer/upload-file
 *   UPSTREAM_VERIFY=https://ai.api.fr.aiengines.ir/face-verification/verify
 *   ARC_IDENTIFY=https://api.alavi.aiengines.ir/face-recognizer/upload-file
 *   ARC_BEARER=<your bearer token>
 *   DEBUG=1
 */
const express = require("express");
const path = require("path");
const multer = require("multer");
const upload = multer({ storage: multer.memoryStorage() });

const app = express();
const HOST = process.env.HOST || "0.0.0.0";
const PORT = Number(process.env.PORT || 8085);
const DEBUG = process.env.DEBUG === "1";

/* ------------------------ Upstream endpoints ------------------------ */
const UP_IDENTIFY =
  process.env.UPSTREAM_IDENTIFY ||
  "https://ai.api.fr.aiengines.ir/face-recognizer/upload-file";

const UP_VERIFY =
  process.env.UPSTREAM_VERIFY ||
  "https://ai.api.fr.aiengines.ir/face-verification/verify";

const ARC_IDENTIFY_BASE =
  process.env.ARC_IDENTIFY ||
  "https://api.alavi.aiengines.ir/face-recognizer/upload-file";

// IMPORTANT: keep token server-side only
const ARC_BEARER =
  process.env.ARC_BEARER ||
  // Fallback (from user sample). Replace in production.
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJhZG1pbiIsImV4cCI6MTc1OTA2OTk2MH0.7gkKS9-IgzSUuBnlxFXd1hf2-Zb6ptZX-DAVE4a5RSw";

/* ----------------------------- Helpers ----------------------------- */
function logDebug(...args) {
  if (DEBUG) console.log("[DEBUG]", ...args);
}

// Return a JSON error with upstream details for front-end debugging
async function relayUpstream(res, upRes) {
  const text = await upRes.text();
  let parsed;
  try { parsed = JSON.parse(text); } catch { parsed = null; }
  if (upRes.ok) {
    res.status(upRes.status).json(parsed ?? { raw: text });
    return;
  }
  res.status(upRes.status).json({
    error: "Upstream error",
    status: upRes.status,
    upstream_text: text.slice(0, 2000) // cap to avoid flooding
  });
}

// Build a URL by cloning base and applying req.query
function buildUrlWithQuery(base, queryObj = {}) {
  const url = new URL(base);
  Object.entries(queryObj).forEach(([k, v]) => url.searchParams.set(k, v));
  return url;
}

/* ----------------------------- Routes ------------------------------ */
app.get("/healthz", (_req, res) => res.json({ ok: true }));

app.use(
  express.static(path.join(__dirname, "public"), {
    etag: true,
    lastModified: true,
    maxAge: "1d",
    setHeaders: (res) => {
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Referrer-Policy", "no-referrer");
    }
  })
);

/** Identify (your model, 1:N) */
app.post("/api/identify", upload.single("file"), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: "file is required" });

    const upstreamUrl = buildUrlWithQuery(UP_IDENTIFY, req.query);
    const form = new FormData();
    form.append(
      "file",
      new Blob([req.file.buffer], { type: req.file.mimetype }),
      req.file.originalname || "image.jpg"
    );

    logDebug("IDENTIFY ->", upstreamUrl.toString());
    const upRes = await fetch(upstreamUrl, {
      method: "POST",
      headers: { Accept: "application/json" },
      body: form
    });
    await relayUpstream(res, upRes);
  } catch (err) {
    console.error("IDENTIFY proxy error:", err);
    res.status(502).json({ error: "Upstream identify failed" });
  }
});

/** Verify (your model, 1:1) */
app.post(
  "/api/verify",
  upload.fields([{ name: "file1", maxCount: 1 }, { name: "file2", maxCount: 1 }]),
  async (req, res) => {
    try {
      const f1 = req.files?.file1?.[0];
      const f2 = req.files?.file2?.[0];
      if (!f1 || !f2) return res.status(400).json({ error: "file1 and file2 are required" });

      const upstreamUrl = buildUrlWithQuery(UP_VERIFY, req.query);
      const form = new FormData();
      form.append("file1", new Blob([f1.buffer], { type: f1.mimetype }), f1.originalname || "img1.jpg");
      form.append("file2", new Blob([f2.buffer], { type: f2.mimetype }), f2.originalname || "img2.jpg");

      logDebug("VERIFY ->", upstreamUrl.toString());
      const upRes = await fetch(upstreamUrl, {
        method: "POST",
        headers: { Accept: "application/json" },
        body: form
      });
      await relayUpstream(res, upRes);
    } catch (err) {
      console.error("VERIFY proxy error:", err);
      res.status(502).json({ error: "Upstream verify failed" });
    }
  }
);

/**
 * Identify (ArcFace) with path fallbacks.
 * Tries these paths in order (to avoid 404 due to routing quirks):
 *   1) ARC_IDENTIFY_BASE (as provided)
 *   2) ARC_IDENTIFY_BASE + '/' (trailing slash)
 *
 * Always sends:
 *   - Authorization: Bearer <ARC_BEARER>
 *   - Accept: application/json
 *   - form-data: file=<blob>, url=""
 */
app.post("/api/identify-arcface", upload.single("file"), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: "file is required" });

    // Build query with user's params + ensure url="" also exists in query (as per sample)
    const commonQuery = { ...req.query };
    if (!("url" in commonQuery)) commonQuery.url = "";

    const candidatePaths = [];
    // 1) base as-is
    candidatePaths.push(buildUrlWithQuery(ARC_IDENTIFY_BASE, commonQuery));
    // 2) with trailing slash if missing
    if (!ARC_IDENTIFY_BASE.endsWith("/")) {
      candidatePaths.push(buildUrlWithQuery(ARC_IDENTIFY_BASE + "/", commonQuery));
    }

    // Prepare form once
    const form = new FormData();
    form.append(
      "file",
      new Blob([req.file.buffer], { type: req.file.mimetype }),
      req.file.originalname || "image.jpg"
    );
    // Also include url="" in the body for maximum compatibility (sample uses -F url=)
    form.append("url", "");

    // Try each path until one returns non-404/non-405 or OK
    let lastNonOk = null;
    for (const url of candidatePaths) {
      logDebug("ARC IDENTIFY try ->", url.toString());
      const upRes = await fetch(url, {
        method: "POST",
        headers: {
          Accept: "application/json",
          Authorization: `Bearer ${ARC_BEARER}`
        },
        body: form
      });

      if (upRes.status === 404 || upRes.status === 405) {
        // Keep last response to show back in case all fail
        lastNonOk = upRes;
        logDebug("ARC IDENTIFY got", upRes.status, "trying next path…");
        continue; // try next variant
      }
      // Either OK or some other error -> relay
      return await relayUpstream(res, upRes);
    }

    // If we are here, all retries failed with 404/405
    if (lastNonOk) {
      logDebug("ARC IDENTIFY exhausted fallbacks, returning last response");
      return await relayUpstream(res, lastNonOk);
    }
    res.status(502).json({ error: "ArcFace identify failed: no route matched" });
  } catch (err) {
    console.error("ARC IDENTIFY proxy error:", err);
    res.status(502).json({ error: "ArcFace identify failed" });
  }
});

/** Quick debug endpoint to verify server config WITHOUT calling upstream */
app.get("/api/debug/config", (_req, res) => {
  res.json({
    identify: UP_IDENTIFY,
    verify: UP_VERIFY,
    arc_identify_base: ARC_IDENTIFY_BASE,
    arc_bearer_present: !!ARC_BEARER,
    debug: DEBUG
  });
});

/* --------------------------- SPA fallback --------------------------- */
app.get("*", (_req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

app.listen(PORT, HOST, () => {
  console.log(`Face App on http://${HOST}:${PORT}
Upstreams:
  IDENTIFY (yours) -> ${UP_IDENTIFY}
  VERIFY   (yours) -> ${UP_VERIFY}
  ARC IDENTIFY     -> ${ARC_IDENTIFY_BASE}
  ARC Bearer set?  -> ${Boolean(ARC_BEARER)}
DEBUG=${DEBUG ? "ON" : "OFF"}`);
});
