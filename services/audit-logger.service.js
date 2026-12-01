import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const LOGS_DIR = path.resolve(__dirname, "../logs");
const AUDIT_LOG_FILE = path.join(LOGS_DIR, "audit-logs.json");
const SESSIONS_DIR = path.join(LOGS_DIR, "sessions");

// In-memory queue to prevent concurrent write collisions on the JSON file
let writeQueue = Promise.resolve();

/**
 * Ensures the logs directory structure exists.
 */
async function ensureDirs() {
  await fs.mkdir(LOGS_DIR, { recursive: true });
  await fs.mkdir(SESSIONS_DIR, { recursive: true });
}

/**
 * Extracts network and client communication metadata from Express req
 */
export function extractCommunicationInfo(req, defaultPort = 5001) {
  const forwarded = req.headers["x-forwarded-for"];
  const clientIp = forwarded
    ? String(forwarded).split(",")[0].trim()
    : req.socket?.remoteAddress || req.ip || "127.0.0.1";

  const clientPort = req.socket?.remotePort ?? null;
  const serverPort = defaultPort || req.socket?.localPort || 5001;

  // Extract user credentials/identity from headers or body
  const userEmail =
    req.headers["x-user-email"] ||
    req.body?.userEmail ||
    req.body?.user?.email ||
    (req.body?.email ? String(req.body.email).trim().toLowerCase() : null) ||
    "guest@jobready.ai";

  return {
    clientIp,
    clientPort,
    serverPort,
    method: req.method,
    endpoint: req.originalUrl || req.url,
    protocol: req.protocol || "http",
    userAgent: req.headers["user-agent"] || "unknown",
    userEmail: String(userEmail),
  };
}

/**
 * Persists an audit entry into audit-logs.json and the per-session json file.
 */
export async function logAuditEntry(entry) {
  writeQueue = writeQueue.then(async () => {
    try {
      await ensureDirs();

      const logRecord = {
        id: `audit_${Date.now()}_${Math.random().toString(36).substr(2, 7)}`,
        timestamp: new Date().toISOString(),
        ...entry,
      };

      // 1. Update the master audit-logs.json array
      let allLogs = [];
      try {
        const raw = await fs.readFile(AUDIT_LOG_FILE, "utf-8");
        allLogs = JSON.parse(raw);
        if (!Array.isArray(allLogs)) allLogs = [];
      } catch (err) {
        // file doesn't exist yet or is empty
        allLogs = [];
      }

      allLogs.push(logRecord);

      // Write master logs JSON
      await fs.writeFile(AUDIT_LOG_FILE, JSON.stringify(allLogs, null, 2), "utf-8");

      // 2. If this log belongs to a specific session, save/update session-specific JSON
      const sessionId = entry.session?.sessionId;
      if (sessionId) {
        const sessionFile = path.join(SESSIONS_DIR, `${sessionId}.json`);
        let sessionData = {
          sessionId,
          user: entry.user || null,
          network: entry.communication || null,
          startedAt: logRecord.timestamp,
          events: [],
        };

        try {
          const rawSession = await fs.readFile(sessionFile, "utf-8");
          sessionData = JSON.parse(rawSession);
        } catch (e) {
          // first entry for this session
        }

        sessionData.lastUpdatedAt = logRecord.timestamp;
        sessionData.events.push(logRecord);

        await fs.writeFile(sessionFile, JSON.stringify(sessionData, null, 2), "utf-8");
      }

      console.log(`[AUDIT-LOG] Recorded event '${entry.eventType}' for session '${sessionId || "none"}' to JSON.`);
      return logRecord;
    } catch (err) {
      console.error("[AUDIT-LOG ERROR] Failed to write log:", err);
    }
  });

  return writeQueue;
}

/**
 * Returns all audit logs from audit-logs.json
 */
export async function getAllAuditLogs() {
  try {
    await ensureDirs();
    const raw = await fs.readFile(AUDIT_LOG_FILE, "utf-8");
    return JSON.parse(raw);
  } catch (err) {
    return [];
  }
}

/**
 * Returns a specific session log from sessions/{sessionId}.json
 */
export async function getSessionAuditLog(sessionId) {
  try {
    const sessionFile = path.join(SESSIONS_DIR, `${path.basename(sessionId)}.json`);
    const raw = await fs.readFile(sessionFile, "utf-8");
    return JSON.parse(raw);
  } catch (err) {
    return null;
  }
}
