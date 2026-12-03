
"use strict";

const { callMcdTool } = require("./mcp-client");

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

async function callReadOnlyTool(config, name, args = {}) {
  if (
    typeof name !== "string" ||
    !READ_ONLY_TOOLS.has(name)
  ) {
    throw new Error("Tool is not allowed");
  }

  if (!isPlainObject(args)) {
    throw new Error("Tool arguments must be a plain object");
  }

  return callMcdTool(config, name, args);
}

function getAllowedTools() {
  return Array.from(READ_ONLY_TOOLS);
}

module.exports = {
  callReadOnlyTool,
  getAllowedTools
};
