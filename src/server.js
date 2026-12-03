"use strict";

const express = require("express");
const { loadConfig } = require("./config");
const { listMcdTools } = require("./mcp-client");

const app = express();
app.disable("x-powered-by");

const PORT = process.env.PORT || 3000;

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

app.get("/admin/mcp-tools", async (req, res) => {
  const password = process.env.ADAPTER_OWNER_PASSWORD;

  if (!password) {
    return res.status(503).json({
      error: "Admin authentication is not configured"
    });
  }

  const supplied = req.get("x-adapter-password") || "";

  const crypto = require("crypto");
  const expectedBuffer = Buffer.from(password);
  const suppliedBuffer = Buffer.from(supplied);

  if (
    expectedBuffer.length !== suppliedBuffer.length ||
    !crypto.timingSafeEqual(expectedBuffer, suppliedBuffer)
  ) {
    return res.status(401).json({
      error: "Unauthorized"
    });
  }

  try {
    const config = loadConfig();
    const tools = await listMcdTools(config);

    return res.json({
      status: "ok",
      upstream: "connected",
      toolCount: tools.length,
      tools
    });
  } catch (error) {
    console.error("MCP read-only test failed:", error.message);

    return res.status(502).json({
      error: "MCP connection failed",
      message: error.message
    });
  }
});

app.listen(PORT, "0.0.0.0", () => {
  console.log(`Server listening on port ${PORT}`);
});
