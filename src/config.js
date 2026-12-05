
"use strict";

function required(name) {
  const value = process.env[name];

  if (!value || !value.trim()) {
    throw new Error(`Missing required environment variable: ${name}`);
  }

  return value.trim();
}

function loadConfig() {
  const publicBaseUrl = required("PUBLIC_BASE_URL");
  const parsedUrl = new URL(publicBaseUrl);

  if (parsedUrl.protocol !== "https:") {
    throw new Error("PUBLIC_BASE_URL must use HTTPS");
  }

  if (
    parsedUrl.pathname !== "/" ||
    parsedUrl.search ||
    parsedUrl.hash
  ) {
    throw new Error(
      "PUBLIC_BASE_URL must be an origin without a path"
    );
  }

  const auth0Issuer = required("AUTH0_ISSUER")
    .replace(/\/+$/, "") + "/";

  const auth0Audience = required("AUTH0_AUDIENCE");
  const audienceUrl = new URL(auth0Audience);

  if (
    audienceUrl.protocol !== "https:" ||
    audienceUrl.pathname !== "/mcp" ||
    audienceUrl.search ||
    audienceUrl.hash
  ) {
    throw new Error(
      "AUTH0_AUDIENCE must be the HTTPS MCP resource URL ending in /mcp"
    );
  }

  return Object.freeze({
    port: Number(process.env.PORT || 3000),
    publicBaseUrl: parsedUrl.origin,
    auth0Issuer,
    auth0Audience,
    mcdMcpUrl:
      process.env.MCD_MCP_URL || "https://mcp.mcd.cn",
    mcdMcpToken: required("MCD_MCP_TOKEN"),
    ownerPassword: required("ADAPTER_OWNER_PASSWORD"),
    allowOrderCreation:
      process.env.ALLOW_ORDER_CREATION === "true"
  });
}

module.exports = { loadConfig };
