
"use strict";

const {
  Client,
  StreamableHTTPClientTransport
} = require("@modelcontextprotocol/client");

async function withMcdClient(config, callback) {
  if (!config || !config.mcdMcpToken) {
    throw new Error("MCD_MCP_TOKEN is not configured");
  }

  const serverUrl = new URL(
    config.mcdMcpUrl || "https://mcp.mcd.cn"
  );

  if (
    serverUrl.protocol !== "https:" ||
    serverUrl.hostname !== "mcp.mcd.cn"
  ) {
    throw new Error("Unexpected MCP server URL");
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
    return await callback(client);
  } finally {
    try {
      await transport.terminateSession();
    } catch {
      // Session termination may not be supported.
    }

    await client.close();
  }
}

async function listMcdTools(config) {
  return withMcdClient(config, async (client) => {
    const result = await client.listTools();

    return result.tools.map((tool) => ({
      name: tool.name,
      description: tool.description || "",
      inputSchema: tool.inputSchema || {}
    }));
  });
}

async function callMcdTool(config, name, args) {
  return withMcdClient(config, async (client) => {
    const result = await client.callTool({
      name,
      arguments: args
    });

    if (result.isError) {
      throw new Error("The upstream MCP tool returned an error");
    }

    return result;
  });
}

module.exports = {
  listMcdTools,
  callMcdTool
};
