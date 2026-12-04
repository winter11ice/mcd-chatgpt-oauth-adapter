"use strict";

const express = require("express");
const session = require("express-session");
const PgSession = require("connect-pg-simple")(session);

const { loadConfig } = require("./config");
const { listMcdTools } = require("./mcp-client");
const { getAllowedTools } = require("./mcp-proxy");
const { initDatabase, pool } = require("./db");
const { createLoginRouter, requireAuth } = require("./auth");

const app = express();
const PORT = process.env.PORT || 3000;

app.disable("x-powered-by");
app.set("trust proxy", 1);

app.use(express.json({ limit: "2kb" }));

if (
  !process.env.SESSION_SECRET ||
  process.env.SESSION_SECRET.length < 32
) {
  throw new Error("SESSION_SECRET must be at least 32 characters.");
}

app.use(session({
  name: "__Host-mcd.sid",
  secret: process.env.SESSION_SECRET,
  store: new PgSession({
    pool,
    tableName: "user_sessions",
    createTableIfMissing: true
  }),
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    secure: true,
    sameSite: "lax",
    path: "/",
    maxAge: 8 * 60 * 60 * 1000
  }
}));

// Login rate limit: maximum 5 POST attempts per IP per 10 minutes.
const loginAttempts = new Map();

app.use("/auth/login", (req, res, next) => {
  if (req.method !== "POST") return next();

  const now = Date.now();
  const ip = req.ip;
  let record = loginAttempts.get(ip);

  if (!record || now > record.resetAt) {
    record = {
      count: 0,
      resetAt: now + 10 * 60 * 1000
    };
  }

  if (record.count >= 5) {
    return res.status(429).send(
      "Too many login attempts. Try again later."
    );
  }

  record.count += 1;
  loginAttempts.set(ip, record);
  next();
});

app.use("/auth", createLoginRouter());

app.get("/healthz", (_req, res) => {
  res.set("Cache-Control", "no-store");
  res.json({
    status: "ok",
    service: "mcd-chatgpt-oauth-adapter",
    oauth: "not-ready",
    upstream: "not-tested",
    orderCreation: "blocked"
  });
});

app.get("/", (_req, res) => {
  res.status(200).send(
    "McDonald's China MCP adapter setup is in progress."
  );
});

app.get("/admin/test", requireAuth, (_req, res) => {
  res.set("Cache-Control", "no-store");

  res.type("html").send(`<!doctype html>
<html lang="zh-Hant">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>MCP 唯讀連線測試</title>
<style>
body {
  font-family: sans-serif;
  max-width: 760px;
  margin: 32px auto;
  padding: 16px;
  line-height: 1.6;
}
button {
  padding: 12px 20px;
  font-size: 16px;
}
pre {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  background: #f3f3f3;
  padding: 14px;
  border-radius: 8px;
  font-size: 13px;
}
</style>
</head>
<body>
<h2>麥當勞 MCP 唯讀連線測試</h2>
<p>管理登入成功。按下按鈕取得四個唯讀工具及完整參數格式。</p>
<button id="testButton" type="button">測試連線並讀取 Schema</button>
<pre id="result">尚未測試</pre>

<script>
document.getElementById("testButton").addEventListener("click", async () => {
  const result = document.getElementById("result");
  const button = document.getElementById("testButton");

  button.disabled = true;
  result.textContent = "正在測試，請稍候……";

  try {
    const response = await fetch("/admin/mcp-tools", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({})
    });

    const data = await response.json();

    if (!response.ok) {
      result.textContent =
        "測試未成功：" + (data.error || "請稍後再試");
      return;
    }

    result.textContent =
      "連線成功！\\n工具數量：" + data.toolCount +
      "\\n\\n" + data.tools.map((tool) => {
        return (
          "工具名稱：" + tool.name +
          "\\n說明：" + (tool.description || "無") +
          "\\n參數 Schema：\\n" +
          JSON.stringify(tool.inputSchema || {}, null, 2)
        );
      }).join("\\n\\n--------------------------------\\n\\n");
  } catch {
    result.textContent =
      "測試發生錯誤，請查看 Render Logs。";
  } finally {
    button.disabled = false;
  }
});
</script>
</body>
</html>`);
});

app.post("/admin/mcp-tools", requireAuth, async (_req, res) => {
  res.set("Cache-Control", "no-store");

  try {
    const config = loadConfig();
    const allowedNames = new Set(getAllowedTools());
    const upstreamTools = await listMcdTools(config);

    const tools = upstreamTools
      .filter((tool) => allowedNames.has(tool.name))
      .map((tool) => ({
        name: tool.name,
        description: tool.description || "",
        inputSchema: tool.inputSchema || {}
      }));

    return res.json({
      status: "ok",
      upstream: "connected",
      toolCount: tools.length,
      tools
    });
  } catch (error) {
    console.error("MCP read-only test failed:", error.message);

    return res.status(502).json({
      error: "MCP connection failed. Check Render Logs."
    });
  }
});

async function start() {
  await initDatabase();

  try {
    const sdk = await import("@modelcontextprotocol/server");

    console.log(
      "MCP_SDK_CHECK",
      JSON.stringify({
        McpServer: typeof sdk.McpServer === "function",
        createMcpHandler:
          typeof sdk.createMcpHandler === "function"
      })
    );
  } catch (error) {
    console.error("MCP_SDK_CHECK_FAILED:", error.message);
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server listening on port ${PORT}`);
  });
}

start().catch((error) => {
  console.error("Server startup failed:", error.message);
  process.exit(1);
});
