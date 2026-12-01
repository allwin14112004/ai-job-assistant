import "dotenv/config";
import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import fs from "node:fs/promises";
import { chatRouter } from "./api/chat.router.js";
import {
  logAuditEntry,
  extractCommunicationInfo,
  getAllAuditLogs,
  getSessionAuditLog,
} from "./services/audit-logger.service.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const port = process.env.PORT || 5001;

// body parser middleware
app.use(express.json());

// request logging
app.use((req, res, next) => {
  const start = Date.now();
  res.on("finish", () => {
    console.log(
      `${req.method} ${req.originalUrl} ${res.statusCode} ${Date.now() - start}ms`,
    );
  });
  next();
});

// serve static frontend from public
app.use(express.static(path.join(__dirname, "public")));

// health check
app.get("/health", (req, res) => {
  res.status(200).json({ status: "ok", message: "Health check completed" });
});

// app config info endpoint
app.get("/api/info", (req, res) => {
  res.status(200).json({
    status: "ok",
    model: process.env.OLLAMA_MODEL || "mistral:latest",
    ollamaUrl: process.env.OLLAMA_BASE_URL || "http://localhost:11434",
    port,
    hasGithubToken: Boolean(process.env.GITHUB_TOKEN),
  });
});

// authentication verification endpoint with JSON audit logging
app.post("/api/auth/verify", async (req, res) => {
  const { email, password } = req.body || {};
  const comm = extractCommunicationInfo(req, port);

  if (!email || !password) {
    await logAuditEntry({
      eventType: "user_login_failed",
      user: { email: email || "unknown", role: "Unverified" },
      session: { sessionId: `login_${Date.now()}`, stage: "login_attempt" },
      communication: {
        clientIp: comm.clientIp,
        clientPort: comm.clientPort,
        serverPort: comm.serverPort,
        method: comm.method,
        endpoint: comm.endpoint,
        userAgent: comm.userAgent,
      },
      input: { email, errorReason: "Missing credentials" },
      response: { status: "error", statusCode: 400 },
    });
    return res.status(400).json({ status: "error", message: "Email and password are required." });
  }

  if (password.length < 4) {
    await logAuditEntry({
      eventType: "user_login_failed",
      user: { email: email || "unknown", role: "Unverified" },
      session: { sessionId: `login_${Date.now()}`, stage: "login_attempt" },
      communication: {
        clientIp: comm.clientIp,
        clientPort: comm.clientPort,
        serverPort: comm.serverPort,
        method: comm.method,
        endpoint: comm.endpoint,
        userAgent: comm.userAgent,
      },
      input: { email, errorReason: "Password too short" },
      response: { status: "error", statusCode: 401 },
    });
    return res.status(401).json({ status: "error", message: "Password must be at least 4 characters." });
  }

  const cleanEmail = String(email).trim().toLowerCase();
  const userData = {
    email: cleanEmail,
    name: cleanEmail.split("@")[0] || "Evaluator",
    role: "Technical Auditor",
  };
  const token = `token_${Date.now()}_${Math.random().toString(36).substr(2, 8)}`;

  // Log successful user login to JSON file
  await logAuditEntry({
    eventType: "user_login_success",
    user: userData,
    session: { sessionId: `session_${Date.now()}`, stage: "authenticated" },
    communication: {
      clientIp: comm.clientIp,
      clientPort: comm.clientPort,
      serverPort: comm.serverPort,
      method: comm.method,
      endpoint: comm.endpoint,
      userAgent: comm.userAgent,
    },
    input: { email: cleanEmail },
    response: { status: "ok", verified: true, statusCode: 200 },
  });

  return res.status(200).json({
    status: "ok",
    verified: true,
    user: userData,
    token,
  });
});

// retrieve all JSON audit logs
app.get("/api/logs", async (req, res) => {
  try {
    const logs = await getAllAuditLogs();
    res.json(logs);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// retrieve specific session JSON audit log
app.get("/api/logs/:sessionId", async (req, res) => {
  try {
    const log = await getSessionAuditLog(req.params.sessionId);
    if (!log) return res.status(404).json({ error: "Session log not found" });
    res.json(log);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// client-sync audit log endpoint (allows client to push client-side verification logs to JSON)
app.post("/api/logs/sync", async (req, res) => {
  try {
    const comm = extractCommunicationInfo(req, port);
    const entry = req.body || {};
    await logAuditEntry({
      ...entry,
      communication: {
        clientIp: comm.clientIp,
        clientPort: comm.clientPort,
        serverPort: comm.serverPort,
        method: comm.method,
        endpoint: comm.endpoint,
        userAgent: comm.userAgent,
        ...(entry.communication || {}),
      },
    });
    res.json({ status: "ok", message: "Audit entry logged to JSON" });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// list saved roadmaps
app.get("/api/roadmaps", async (req, res) => {
  try {
    const outputDir = path.resolve(__dirname, process.env.ROADMAP_OUTPUT_DIR || "./roadmaps");
    await fs.mkdir(outputDir, { recursive: true });
    const files = await fs.readdir(outputDir);
    const mdFiles = files.filter((f) => f.endsWith(".md"));
    const list = await Promise.all(
      mdFiles.map(async (filename) => {
        const filePath = path.join(outputDir, filename);
        const stat = await fs.stat(filePath);
        return {
          filename,
          modified: stat.mtime,
          size: stat.size,
        };
      })
    );
    list.sort((a, b) => new Date(b.modified) - new Date(a.modified));
    res.json(list);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// read a specific saved roadmap
app.get("/api/roadmaps/:filename", async (req, res) => {
  try {
    const filename = path.basename(req.params.filename);
    const outputDir = path.resolve(__dirname, process.env.ROADMAP_OUTPUT_DIR || "./roadmaps");
    const filePath = path.join(outputDir, filename);
    const content = await fs.readFile(filePath, "utf-8");
    res.json({ filename, content });
  } catch (err) {
    res.status(404).json({ error: "Roadmap not found" });
  }
});

// routes will be mounted here, above the 404 and error handlers
app.use("/api/chat", chatRouter);

// 404 handler
app.use((req, res) => {
  res.status(404).json({
    status: "error",
    message: `Route not found: ${req.method} ${req.originalUrl}`,
  });
});

// error handling middleware (must stay last)
app.use((err, req, res, next) => {
  const statusCode = err.status || err.statusCode || 500;
  console.error(err);
  res.status(statusCode).json({
    status: "error",
    message: statusCode >= 500 ? "Internal server error" : err.message,
  });
});

// start server
app.listen(port, () => console.log(`server listening on port ${port}`));
