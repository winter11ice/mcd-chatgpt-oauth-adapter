
"use strict";

async function main() {
  const server = await import("@modelcontextprotocol/server");

  console.log(
    "MCP Server SDK exports:",
    Object.keys(server).sort()
  );

  console.log(
    "McpServer available:",
    typeof server.McpServer === "function"
  );

  console.log(
    "createMcpHandler available:",
    typeof server.createMcpHandler === "function"
  );
}

main().catch((error) => {
  console.error("SDK check failed:", error.message);
  process.exitCode = 1;
});
