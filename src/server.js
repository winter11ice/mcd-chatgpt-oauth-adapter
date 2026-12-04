"use strict";

const express = require("express");
const crypto = require("crypto");
const { loadConfig } = require("./config");
const { listMcdTools } = require("./mcp-client");
const { initDatabase } = require("./db");

const app = express();
app.disable("x-powered-by");
app.use(express.json({ limit: "2kb" }));

const PORT = process.env.PORT || 3000;
const attempts = new Map();

app.get("/healthz", (_req, res) => {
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

app.get("/admin/test", (_req, res) => {
  res.set("Cache-Control", "no-store");
  res.type("html").send(`<!doctype html>
<html lang="zh-Hant">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>MCP 唯讀連線測試</title>
</head>
<body style="font-family: sans-serif; max-width: 600px; margin: 40px auto; padding: 16px;">
<h2>麥當勞 MCP 唯讀連線測試</h2>
<p>輸入 Render 中設定的管理密碼。不要輸入官方 MCP Token。</p>
<form id="testForm">
<input id="password" type="password" autocomplete="current-password"
placeholder="管理密碼" required
style="box-sizing:border-box;width:100%;padding:12px;margin:8px 0;">
<button type="submit" style="padding:12px 20px;">測試連線</button>
</form>
<pre id="result" style="white-space:pre-wrap;overflow-wrap:anywhere;"></pre>
<script>
document.getElementById("testForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const passwordInput = document.getElementById("password");
  const result = document.getElementById("result");
  const password = passwordInput.value;
  result.textContent = "正在測試，請稍候……";

  try {
    const response = await fetch("/admin/mcp-tools", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password })
    });

    const data = await response.json();
    passwordInput.value = "";

    if (!response.ok) {
      result.textContent = "測試未成功：" + (data.error || "請稍後再試");
      return;
    }

    result.textContent =
      "連線成功！\\n工具數量：" + data.toolCount +
      "\\n\\n" + data.tools.map((tool) =>
        tool.name + (tool.description ? "\\n" + tool.description : "")
      ).join("\\n\\n");
  } catch {
    passwordInput.value = "";
    result.textContent = "連線測試發生錯誤，請查看 Render Logs。";
  }
});
</script>
</body>
</html>`);
});

app.post("/admin/mcp-tools", async (req, res) => {
  res.set("Cache-Control", "no-store");

  const now = Date.now();
  const ip = req.ip;
  const record = attempts.get(ip) || { count: 0, resetAt: now + 600000 };

  if (now > record.resetAt) {
    record.count = 0;
    record.resetAt = now + 600000;
  }

  if (record.count >= 5) {
    return res.status(429).json({
      error: "Too many attempts. Try again later."
    });
  }

  record.count += 1;
  attempts.set(ip, record);

  const expected = process.env.ADAPTER_OWNER_PASSWORD || "";
  const supplied =
    typeof req.body.password === "string" ? req.body.password : "";

  const expectedBuffer = Buffer.from(expected);
  const suppliedBuffer = Buffer.from(supplied);

  const valid =
    expectedBuffer.length > 0 &&
    expectedBuffer.length === suppliedBuffer.length &&
    crypto.timingSafeEqual(expectedBuffer, suppliedBuffer);

  if (!valid) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  try {
    const config = loadConfig();
    const tools = await listMcdTools(config);

    return res.json({
      status: "ok",
      upstream: "connected",
      toolCount: tools.length,
      tools: tools.map((tool) => ({
        name: tool.name,
        description: tool.description || ""
      }))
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

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server listening on port ${PORT}`);
  });
}

start().catch((error) => {
  console.error("Server startup failed:", error.message);
  process.exit(1);
});
