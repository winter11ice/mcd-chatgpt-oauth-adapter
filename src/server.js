"use strict";

const express = require("express");
const session = require("express-session");
const PgSession = require("connect-pg-simple")(session);
const { createMcpHandler, McpServer } =
  require("@modelcontextprotocol/server");
const { toNodeHandler } = require("@modelcontextprotocol/node");
const z = require("zod/v4");

const { loadConfig } = require("./config");
const { listMcdTools } = require("./mcp-client");
const { callReadOnlyTool, getAllowedTools } = require("./mcp-proxy");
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
<p>管理登入成功。按下按鈕讀取四個唯讀工具及參數格式。</p>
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
    result.textContent = "測試發生錯誤，請查看 Render Logs。";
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

// MCP tool definitions: four read-only tools only.
function createMcpServer() {
  const server = new McpServer({
    name: "mcd-chatgpt-oauth-adapter",
    version: "1.0.0"
  });

  server.registerTool(
    "campaign-calendar",
    {
      description:
        "查詢麥當勞中國活動日曆。此工具僅供查詢活動資訊。",
      inputSchema: z.object({
        specifiedDate: z.string().optional()
      })
    },
    async (args) => {
      return callReadOnlyTool(
        loadConfig(),
        "campaign-calendar",
        args
      );
    }
  );

  server.registerTool(
    "list-nutrition-foods",
    {
      description:
        "查詢麥當勞常見餐品的營養成分資料。",
      inputSchema: z.object({})
    },
    async () => {
      return callReadOnlyTool(
        loadConfig(),
        "list-nutrition-foods",
        {}
      );
    }
  );

  server.registerTool(
    "now-time-info",
    {
      description:
        "查詢目前伺服器時間及日期資訊。",
      inputSchema: z.object({})
    },
    async () => {
      return callReadOnlyTool(
        loadConfig(),
        "now-time-info",
        {}
      );
    }
  );

  server.registerTool(
    "query-mall-products",
    {
      description:
        "唯讀查詢麥當勞積分商城商品列表，不執行兌換或購買。",
      inputSchema: z.object({
        catRuleIds: z.string().optional()
      })
    },
    async (args) => {
      return callReadOnlyTool(
        loadConfig(),
        "query-mall-products",
        args
      );
    }
  );

  return server;
}

const mcpHandler = createMcpHandler(() => createMcpServer());
const mcpNodeHandler = toNodeHandler(mcpHandler);

// Keep this endpoint behind the existing admin login.
// Pass req.body because express.json() has already read the request stream.
app.all("/mcp", requireAuth, (req, res) => {
  void mcpNodeHandler(req, res, req.body);
});

async function start() {
  await initDatabase();

  console.log("MCP_TOOLS_REGISTERED", getAllowedTools());

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server listening on port ${PORT}`);
  });
}

start().catch((error) => {
  console.error("Server startup failed:", error.message);
  process.exit(1);
});
