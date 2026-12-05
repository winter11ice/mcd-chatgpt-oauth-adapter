
"use strict";

const express = require("express");
const session = require("express-session");
const PgSession = require("connect-pg-simple")(session);

const {
  createMcpHandler,
  McpServer,
  OAuthError,
  OAuthErrorCode
} = require("@modelcontextprotocol/server");

const { toNodeHandler } =
  require("@modelcontextprotocol/node");

const {
  getOAuthProtectedResourceMetadataUrl,
  mcpAuthMetadataRouter,
  requireBearerAuth
} = require("@modelcontextprotocol/express");

const z = require("zod/v4");

const { errors, jwtVerify, createRemoteJWKSet } =
  require("jose");

const { loadConfig } = require("./config");
const { listMcdTools } = require("./mcp-client");
const {
  callReadOnlyTool,
  getAllowedTools
} = require("./mcp-proxy");
const { initDatabase, pool } = require("./db");
const {
  createLoginRouter,
  requireAuth
} = require("./auth");

const config = loadConfig();
const app = express();
const PORT = process.env.PORT || 3000;

const MCP_RESOURCE_URL = new URL(config.auth0Audience);
const AUTH0_ISSUER = config.auth0Issuer;

app.disable("x-powered-by");
app.set("trust proxy", 1);
app.use(express.json({ limit: "2kb" }));

if (
  !process.env.SESSION_SECRET ||
  process.env.SESSION_SECRET.length < 32
) {
  throw new Error(
    "SESSION_SECRET must be at least 32 characters."
  );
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
    oauth: "auth0-jwt",
    upstream: "not-tested",
    orderCreation: "blocked"
  });
});

app.get("/", (_req, res) => {
  res.send(
    "McDonald's China MCP adapter is running."
  );
});

/* Auth0 OpenID Connect metadata and signing keys */

let auth0Metadata;
let auth0Jwks;

async function verifyAccessToken(token) {
  try {
    const { payload } = await jwtVerify(
      token,
      auth0Jwks,
      {
        algorithms: ["RS256"],
        issuer: AUTH0_ISSUER,
        audience: config.auth0Audience,
        requiredClaims: ["exp"],
        clockTolerance: 30
      }
    );

    return {
      token,
      clientId: String(
        payload.client_id ||
        payload.azp ||
        payload.sub ||
        ""
      ),
      scopes:
        typeof payload.scope === "string"
          ? payload.scope.split(" ").filter(Boolean)
          : [],
      expiresAt: payload.exp,
      resource: MCP_RESOURCE_URL,
      extra: {
        sub: payload.sub
      }
    };
  } catch (error) {
    if (
      error instanceof errors.JOSEError &&
      ![
        "ERR_JWKS_TIMEOUT",
        "ERR_JWKS_INVALID",
        "ERR_JOSE_GENERIC"
      ].includes(error.code)
    ) {
      throw new OAuthError(
        OAuthErrorCode.InvalidToken,
        "Invalid access token"
      );
    }

    console.error(
      "Auth0 token verification error:",
      error.message
    );

    throw error;
  }
}

/* Four read-only MCP tools */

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
            config,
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
            config,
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
            config,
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
        "唯讀查詢麥當勞商城商品資料，不執行購買或兌換。",
      inputSchema: z.object({
        catRuleIds: z.string().optional()
      })
    },
    async (args) => ({
      content: [{
        type: "text",
        text: JSON.stringify(
          await callReadOnlyTool(
            config,
            "query-mall-products",
            args
          )
        )
      }]
    })
  );

  return server;
}

/* OAuth protected-resource metadata */

const mcpAuth = requireBearerAuth({
  verifier: {
    verifyAccessToken
  },
  expectedResource: MCP_RESOURCE_URL,
  resourceMetadataUrl:
    getOAuthProtectedResourceMetadataUrl(
      MCP_RESOURCE_URL
    )
});

const mcpHandler = toNodeHandler(
  createMcpHandler(createMcpServer)
);

app.all("/mcp", mcpAuth, (req, res) => {
  void mcpHandler(req, res, req.body);
});

/* Owner-only diagnostic page.
   This does not bypass the public MCP OAuth protection. */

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
pre {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  background: #f3f3f3;
  padding: 14px;
}
</style>
</head>
<body>
<h2>麥當勞 MCP 唯讀測試</h2>
<button onclick="run('tools/list')">測試工具列表</button>
<button onclick="run('now-time-info')">測試伺服器時間</button>
<button onclick="run('list-nutrition-foods')">測試餐品營養</button>
<button onclick="run('campaign-calendar')">測試活動日曆</button>
<button onclick="run('query-mall-products')">測試商城資料</button>
<pre id="result">請選擇測試項目</pre>
<script>
async function run(name) {
  const output = document.getElementById("result");
  output.textContent = "測試中……";

  try {
    const response = await fetch("/admin/test-tool", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name })
    });

    const text = await response.text();
    output.textContent =
      "HTTP " + response.status + "\\n\\n" + text;
  } catch (error) {
    output.textContent = error.message;
  }
}
</script>
</body>
</html>`);
});

app.post(
  "/admin/test-tool",
  requireAuth,
  async (req, res) => {
    res.set("Cache-Control", "no-store");

    try {
      const name = req.body && req.body.name;

      if (name === "tools/list") {
        const allowed = new Set(getAllowedTools());
        const tools = (await listMcdTools(config))
          .filter(tool => allowed.has(tool.name));

        return res.json({
          status: "ok",
          toolCount: tools.length,
          tools
        });
      }

      if (!getAllowedTools().includes(name)) {
        return res.status(403).json({
          error: "Tool is not allowed."
        });
      }

      const result = await callReadOnlyTool(
        config,
        name,
        {}
      );

      return res.json(result);
    } catch (error) {
      console.error(
        "Admin MCP test failed:",
        error.message
      );

      return res.status(502).json({
        error: "MCP test failed. Check Render Logs."
      });
    }
  }
);

/* Start only after Auth0 metadata has been validated */

async function start() {
  const metadataUrl =
    AUTH0_ISSUER + ".well-known/openid-configuration";

  const metadataResponse = await fetch(metadataUrl);

  if (!metadataResponse.ok) {
    throw new Error(
      "Could not load Auth0 OpenID configuration."
    );
  }

  auth0Metadata = await metadataResponse.json();

  if (
    auth0Metadata.issuer !== AUTH0_ISSUER ||
    typeof auth0Metadata.authorization_endpoint !== "string" ||
    typeof auth0Metadata.token_endpoint !== "string" ||
    typeof auth0Metadata.jwks_uri !== "string" ||
    !Array.isArray(
      auth0Metadata.code_challenge_methods_supported
    ) ||
    !auth0Metadata.code_challenge_methods_supported.includes("S256")
  ) {
    throw new Error(
      "Auth0 metadata is missing required OAuth/PKCE fields."
    );
  }

  auth0Jwks = createRemoteJWKSet(
    new URL(auth0Metadata.jwks_uri)
  );

  app.use(
    mcpAuthMetadataRouter({
      oauthMetadata: auth0Metadata,
      resourceServerUrl: MCP_RESOURCE_URL,
      scopesSupported: []
    })
  );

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
