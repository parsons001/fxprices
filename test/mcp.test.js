import { test } from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createFxMcpServer } from "../lib/mcp/server.js";
import { handleMcpRequest } from "../lib/mcp/http-handler.js";
import { getTestCurrencySettings } from "./currency-settings-fixture.js";

function fakeDatabase(collections, aggregateResults = {}) {
  const calls = [];
  return {
    calls,
    collection(name) {
      return {
        aggregate: (pipeline) => ({
          toArray: async () => {
            calls.push({ method: "aggregate", name, pipeline });
            if (
              aggregateResults[name] &&
              !Array.isArray(aggregateResults[name]) &&
              !pipeline.some((stage) => stage.$unwind === "$quotes")
            ) {
              return aggregateResults[name].midMarketRates ?? [];
            }
            return (
              aggregateResults[name]?.quoteResults ??
              aggregateResults[name] ??
              []
            );
          },
        }),
        find: (filter, options) => {
          calls.push({ method: "find", name, filter, options });
          let skip = 0;
          let limit = Infinity;
          const cursor = {
            sort() {
              return cursor;
            },
            skip(value) {
              skip = value;
              return cursor;
            },
            limit(value) {
              limit = value;
              return cursor;
            },
            async toArray() {
              return (collections[name] ?? []).slice(skip, skip + limit);
            },
          };
          return cursor;
        },
      };
    },
  };
}

async function invokeTool(server, name, args) {
  const client = new Client({ name: "fx-test-client", version: "1.0.0" });
  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair();
  await Promise.all([
    server.connect(serverTransport),
    client.connect(clientTransport),
  ]);
  try {
    return await client.callTool({ name, arguments: args });
  } finally {
    await client.close();
    await server.close();
  }
}

test("MCP quote tool returns paged daily average rates for both collections", async () => {
  const dailyAverage = {
    date: "2026-10-16",
    senderCountry: "GB",
    sourceCurrency: "GBP",
    currency: "EUR",
    amount: 500,
    midMarketRate: 1.17,
    quotes: [
      {
        provider: "Wise",
        planId: null,
        option: null,
        averageRate: 1.16,
        averageFeeGbp: 1.2,
        averageReceivedAmount: 578,
        sampleCount: 24,
      },
    ],
  };
  const db = fakeDatabase(
    {
      conversion_snapshots: [],
      send_snapshots: [],
    },
    {
      conversion_snapshots: {
        quoteResults: [
          { metadata: [{ total: 2 }], dailyAverages: [dailyAverage] },
        ],
        midMarketRates: [
          {
            _id: {
              date: "2026-10-16",
              senderCountry: "GB",
              sourceCurrency: "GBP",
              currency: "EUR",
              amount: 500,
            },
            midMarketRate: 1.17,
          },
        ],
      },
      send_snapshots: {
        quoteResults: [
          { metadata: [{ total: 1 }], dailyAverages: [dailyAverage] },
        ],
        midMarketRates: [
          {
            _id: {
              date: "2026-10-16",
              senderCountry: "GB",
              sourceCurrency: "GBP",
              currency: "EUR",
              amount: 500,
            },
            midMarketRate: 1.17,
          },
        ],
      },
    },
  );
  const result = await invokeTool(
    createFxMcpServer(async () => db, getTestCurrencySettings),
    "list_quote_snapshots",
    { currency: "EUR", amount: 500, page: 2, pageSize: 1 },
  );
  assert.equal(result.isError, undefined);
  assert.deepEqual(
    result.structuredContent.collections.map((collection) => ({
      collection: collection.collection,
      total: collection.total,
      hasMore: collection.hasMore,
      dailyAverages: collection.dailyAverages.length,
    })),
    [
      {
        collection: "conversion_snapshots",
        total: 2,
        hasMore: false,
        dailyAverages: 1,
      },
      {
        collection: "send_snapshots",
        total: 1,
        hasMore: false,
        dailyAverages: 1,
      },
    ],
  );
  assert.deepEqual(
    result.structuredContent.collections[0].dailyAverages[0],
    dailyAverage,
  );
  const pipeline = db.calls.find(
    (call) => call.method === "aggregate",
  ).pipeline;
  assert.ok(pipeline.some((stage) => stage.$unwind === "$quotes"));
  const firstGroup = pipeline.find((stage) => stage.$group).$group;
  assert.deepEqual(firstGroup._id.date, {
    $dateToString: {
      format: "%Y-%m-%d",
      date: "$fetchedAt",
      timezone: "UTC",
    },
  });
  assert.deepEqual(firstGroup.averageRate, { $avg: "$quotes.rate" });
  assert.equal(
    db.calls.every((call) => call.method !== "insertOne"),
    true,
  );
});

test("MCP overview exposes collection and market counts", async () => {
  const db = fakeDatabase(
    { conversion_snapshots: [], send_snapshots: [] },
    {
      conversion_snapshots: [
        {
          _id: {
            senderCountry: "GB",
            sourceCurrency: "GBP",
            currency: "EUR",
            amount: 100,
          },
          snapshots: 3,
        },
        {
          _id: {
            senderCountry: "GB",
            sourceCurrency: "GBP",
            currency: "USD",
            amount: 100,
          },
          snapshots: 2,
        },
      ],
      send_snapshots: [],
    },
  );
  const result = await invokeTool(
    createFxMcpServer(async () => db, getTestCurrencySettings),
    "get_quote_database_overview",
    {},
  );
  assert.deepEqual(
    result.structuredContent.collections.map((collection) => [
      collection.collection,
      collection.snapshotCount,
    ]),
    [
      ["conversion_snapshots", 5],
      ["send_snapshots", 0],
    ],
  );
  assert.equal(db.calls.length, 2);
});

test("MCP endpoint requires OAuth and serves read-only Streamable HTTP tools", async () => {
  const previousBaseURL = process.env.BETTER_AUTH_URL;
  process.env.BETTER_AUTH_URL = "https://example.test";
  const unauthorized = await handleMcpRequest(
    new Request("https://example.test/api/mcp", {
      method: "POST",
      headers: {
        Accept: "application/json, text/event-stream",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-03-26",
          capabilities: {},
          clientInfo: { name: "mcp-test", version: "1.0.0" },
        },
      }),
    }),
  );
  assert.equal(unauthorized.status, 401);
  assert.match(
    unauthorized.headers.get("WWW-Authenticate"),
    /resource_metadata=/,
  );

  const response = await handleMcpRequest(
    new Request("https://example.test/api/mcp", {
      method: "POST",
      headers: {
        Accept: "application/json, text/event-stream",
        "Content-Type": "application/json",
        Authorization: "Bearer test-access-token",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-03-26",
          capabilities: {},
          clientInfo: { name: "mcp-test", version: "1.0.0" },
        },
      }),
    }),
    async () => ({
      token: "test-access-token",
      clientId: "test-client",
      scopes: ["mcp:read"],
      resource: new URL("https://example.test/api/mcp"),
    }),
  );
  assert.equal(response.status, 200);
  const initialized = await response.json();
  assert.equal(initialized.result.serverInfo.name, "fx-prices-readonly");

  const tools = await handleMcpRequest(
    new Request("https://example.test/api/mcp", {
      method: "POST",
      headers: {
        Accept: "application/json, text/event-stream",
        "Content-Type": "application/json",
        Authorization: "Bearer test-access-token",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 2,
        method: "tools/list",
        params: {},
      }),
    }),
    async () => ({
      token: "test-access-token",
      clientId: "test-client",
      scopes: ["mcp:read"],
      resource: new URL("https://example.test/api/mcp"),
    }),
  );
  const toolList = await tools.json();
  assert.deepEqual(toolList.result.tools.map((tool) => tool.name).sort(), [
    "get_quote_database_overview",
    "list_quote_snapshots",
  ]);
  assert.ok(
    toolList.result.tools.every((tool) => tool.annotations?.readOnlyHint),
  );
  if (previousBaseURL === undefined) delete process.env.BETTER_AUTH_URL;
  else process.env.BETTER_AUTH_URL = previousBaseURL;
});
