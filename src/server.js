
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
  res.send(
    "McDonald's China MCP adapter setup is in progress."
  );
});

function createMcpServer() {
  const server = new McpServer({
    name: "mcd-chatgpt-oauth-adapter",
    version: "1.0.0"
  });

  server.registerTool(
    "campaign-calendar",
    {
      description: "查詢麥當勞中國活動日曆。",
      inputSchema: z.object({
        specifiedDate: z.string().optional()
      })
    },
    async (args) => ({
      content: [{
        type: "text",
        text: JSON.stringify(
          await callReadOnlyTool(
            loadConfig(),
            "campaign-calendar",
            args
          )
        )
      }]
    })
  );

  server.registerTool(
    "list-nutrition-foods",
    {
      description: "查詢麥當勞餐品營養成分。",
      inputSchema: z.object({})
    },
    async () => ({
      content: [{
        type: "text",
        text: JSON.stringify(
          await callReadOnlyTool(
            loadConfig(),
            "list-nutrition-foods",
            {}
          )
        )
      }]
    })
  );

  server.registerTool(
    "now-time-info",
    {
      description: "查詢目前伺服器時間。",
      inputSchema: z.object({})
    },
    async () => ({
      content: [{
        type: "text",
        text: JSON.stringify(
          await callReadOnlyTool(
            loadConfig(),
            "now-time-info",
            {}
          )
        )
      }]
    })
  );

  server.registerTool(
    "query-mall-products",
    {
      description:
        "唯讀查詢麥當勞商城商品列表，不執行購買或兌換。",
      inputSchema: z.object({
        catRuleIds: z.string().optional()
      })
    },
    async (args) => ({
      content: [{
        type: "text",
        text: JSON.stringify(
          await callReadOnlyTool(
            loadConfig(),
            "query-mall-products",
            args
          )
        )
      }]
    })
  );

  return server;
}

const mcpHandler = createMcpHandler(
  () => createMcpServer()
);

const mcpNodeHandler = toNodeHandler(mcpHandler);

app.all("/mcp", requireAuth, (req, res) => {
  void mcpNodeHandler(req, res, req.body);
});

app.get("/admin/test", requireAuth, (_req, res) => {
  res.set("Cache-Control", "no-store");

  res.type("html").send(`<!doctype html>
<html lang="zh-Hant">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>MCP 唯讀測試</title>
<style>
body {
  font-family: sans-serif;
  max-width: 760px;
  margin: 32px auto;
  padding: 16px;
  line-height: 1.6;
}
button {
  display: block;
  width: 100%;
  margin: 12px 0;
  padding: 14px;
  font-size: 16px;
}
button:disabled {
  opacity: 0.5;
}
pre {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  background: #f3f3f3;
  padding: 14px;
  border-radius: 6px;
}
</style>
</head>
<body>

<h2>麥當勞 MCP 唯讀測試</h2>

<button id="test-list" type="button">
  測試 MCP 工具列表
</button>

<button id="test-time" type="button">
  測試 now-time-info
</button>

<button id="test-nutrition" type="button">
  測試 list-nutrition-foods
</button>

<button id="test-campaign" type="button">
  測試 campaign-calendar
</button>

<button id="test-products" type="button">
  測試 query-mall-products
</button>

<pre id="result">請選擇一項測試</pre>

<script>
const output = document.getElementById("result");

async function runTest(button, requestBody) {
  button.disabled = true;
  output.textContent = "測試中……";

  try {
    const response = await fetch("/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Accept": "application/json, text/event-stream"
      },
      body: JSON.stringify(requestBody)
    });

    const result = await response.text();

    output.textContent =
      "HTTP " + response.status + "\\n\\n" + result;

  } catch (error) {
    output.textContent =
      "測試失敗：" + error.message;
  } finally {
    button.disabled = false;
  }
}

document
  .getElementById("test-list")
  .addEventListener("click", function () {
    runTest(this, {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/list"
    });
  });

document
  .getElementById("test-time")
  .addEventListener("click", function () {
    runTest(this, {
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: {
        name: "now-time-info",
        arguments: {}
      }
    });
  });

document
  .getElementById("test-nutrition")
  .addEventListener("click", function () {
    runTest(this, {
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: {
        name: "list-nutrition-foods",
        arguments: {}
      }
    });
  });

document
  .getElementById("test-campaign")
  .addEventListener("click", function () {
    runTest(this, {
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: {
        name: "campaign-calendar",
        arguments: {}
      }
    });
  });

document
  .getElementById("test-products")
  .addEventListener("click", function () {
    runTest(this, {
      jsonrpc: "2.0",
      id: 5,
      method: "tools/call",
      params: {
        name: "query-mall-products",
        arguments: {}
      }
    });
  });
</script>

</body>
</html>`);
});

app.post(
  "/admin/mcp-tools",
  requireAuth,
  async (_req, res) => {
    res.set("Cache-Control", "no-store");

    try {
      const allowed = new Set(getAllowedTools());

      const tools = (await listMcdTools(loadConfig()))
        .filter(tool => allowed.has(tool.name));

      res.json({
        status: "ok",
        toolCount: tools.length,
        tools
      });
    } catch (error) {
      console.error(
        "MCP test failed:",
        error.message
      );

      res.status(502).json({
        error:
          "MCP connection failed. Check Render Logs."
      });
    }
  }
);

async function start() {
  await initDatabase();

  console.log(
    "MCP_TOOLS_REGISTERED",
    getAllowedTools()
  );

  app.listen(PORT, "0.0.0.0", () => {
    console.log(
      "Server listening on port " + PORT
    );
  });
}

start().catch(error => {
  console.error(
    "Server startup failed:",
    error.message
  );

  process.exit(1);
});
