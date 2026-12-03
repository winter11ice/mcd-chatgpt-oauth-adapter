"use strict";

const READ_ONLY_TOOLS = new Set([
  "list-nutrition-foods",
  "campaign-calendar",
  "now-time-info",
  "query-mall-products"
]);

function isPlainObject(value) {
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.getPrototypeOf(value) === Object.prototype
  );
}

async function callReadOnlyTool(client, name, args = {}) {
  if (typeof name !== "string" || !READ_ONLY_TOOLS.has(name)) {
    throw new Error("Tool is not allowed");
  }

  if (!isPlainObject(args)) {
    throw new Error("Tool arguments must be a plain object");
  }

  const result = await client.callTool({
    name,
    arguments: args
  });

  if (result.isError) {
    throw new Error("The upstream MCP tool returned an error");
  }

  return result;
}

function getAllowedTools() {
  return Array.from(READ_ONLY_TOOLS);
}

module.exports = {
  callReadOnlyTool,
  getAllowedTools
};
