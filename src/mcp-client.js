"use strict";

const {
  Client,
  StreamableHTTPClientTransport
} = require("@modelcontextprotocol/client");

async function listMcdTools(config) {
  if (!config || !config.mcdMcpToken) {
    throw new Error("MCD_MCP_TOKEN is not configured");
  }

  const serverUrl = new URL(
    config.mcdMcpUrl || "https://mcp.mcd.cn"
  );

  if (serverUrl.protocol !== "https:") {
    throw new Error("MCP server must use HTTPS");
  }

  if (serverUrl.hostname !== "mcp.mcd.cn") {
    throw new Error("Unexpected MCP server hostname");
  }

  const client = new Client({
    name: "mcd-chatgpt-oauth-adapter",
    version: "1.0.0"
  });

  const transport = new StreamableHTTPClientTransport(
    serverUrl,
    {
      requestInit: {
        headers: {
          Authorization: `Bearer ${config.mcdMcpToken}`
        }
      }
    }
  );

  try {
    await client.connect(transport);

    const result = await client.listTools();

    return result.tools.map((tool) => ({
      name: tool.name,
      description: tool.description || "",
      inputSchema: tool.inputSchema || {}
    }));
  } finally {
    try {
      await transport.terminateSession();
    } catch {
      // Some MCP servers do not support session termination.
    }

    await client.close();
  }
}

module.exports = {
  listMcdTools
};
