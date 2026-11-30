import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { TtlCache } from "../src/utils/cache.js";
import { Throttle } from "../src/utils/throttle.js";
import { parseIndianNumber, enrichTopRatios } from "../src/utils/numbers.js";
import { getMetric, toTimeSeries, toCsv } from "../src/utils/table.js";
import { retryWithBackoff } from "../src/utils/retry.js";

describe("TtlCache (LRU + TTL)", () => {
  it("evicts least recently used entry when maxEntries is exceeded", () => {
    const cache = new TtlCache(60_000, 2);
    cache.set("a", 1);
    cache.set("b", 2);
    // Access "a" so "b" becomes least recently used
    assert.equal(cache.get("a"), 1);
    cache.set("c", 3);

    assert.equal(cache.get("a"), 1);
    assert.equal(cache.get("b"), undefined);
    assert.equal(cache.get("c"), 3);
    assert.equal(cache.size, 2);
  });
});

describe("Throttle", () => {
  it("serializes concurrent calls on the same scope", async () => {
    const throttle = new Throttle(40);
    const timestamps: number[] = [];

    await Promise.all([
      throttle.wait("test").then(() => timestamps.push(Date.now())),
      throttle.wait("test").then(() => timestamps.push(Date.now())),
      throttle.wait("test").then(() => timestamps.push(Date.now())),
    ]);

    assert.equal(timestamps.length, 3);
    assert.ok(
      timestamps[1] - timestamps[0] >= 30,
      `gap 1->2 too small: ${timestamps[1] - timestamps[0]}`,
    );
    assert.ok(
      timestamps[2] - timestamps[1] >= 30,
      `gap 2->3 too small: ${timestamps[2] - timestamps[1]}`,
    );
  });
});

describe("retryWithBackoff", () => {
  it("does not retry LOGIN_REQUIRED errors", async () => {
    let calls = 0;
    await assert.rejects(
      () =>
        retryWithBackoff(async () => {
          calls++;
          throw new Error("LOGIN_REQUIRED: auth needed");
        }, 3),
      /LOGIN_REQUIRED/,
    );
    assert.equal(calls, 1);
  });
});

describe("parseIndianNumber & enrichTopRatios", () => {
  it("parses crore, percentage, and plain numbers", () => {
    assert.deepEqual(parseIndianNumber("₹ 19,00,000 Cr."), {
      value: 1900000,
      unit: "Cr",
      raw: "₹ 19,00,000 Cr.",
    });
    assert.deepEqual(parseIndianNumber("18.5%"), {
      value: 18.5,
      unit: "%",
      raw: "18.5%",
    });
    assert.deepEqual(parseIndianNumber("-42.10"), {
      value: -42.1,
      unit: undefined,
      raw: "-42.10",
    });
    assert.equal(parseIndianNumber("N/A"), null);
  });

  it("enriches TopRatio array with numericValue and unit", () => {
    const enriched = enrichTopRatios([
      { name: "Stock P/E", value: "28.5" },
      { name: "ROE", value: "48%" },
    ]);
    assert.equal(enriched[0].numericValue, 28.5);
    assert.equal(enriched[1].numericValue, 48);
    assert.equal(enriched[1].unit, "%");
  });
});

describe("table helpers", () => {
  const table = {
    headers: ["Metric", "Mar 2022", "Mar 2023"],
    rows: [
      { Metric: "Sales +", "Mar 2022": "1,000", "Mar 2023": "1,200" },
      { Metric: "Net Profit", "Mar 2022": "100", "Mar 2023": "150" },
    ],
  };

  it("getMetric finds row by substring", () => {
    const row = getMetric(table, "sales");
    assert.equal(row?.["Mar 2023"], "1,200");
  });

  it("toTimeSeries extracts numeric points", () => {
    const series = toTimeSeries(table, "Net Profit");
    assert.deepEqual(series, [
      { period: "Mar 2022", value: 100, raw: "100" },
      { period: "Mar 2023", value: 150, raw: "150" },
    ]);
  });

  it("toCsv formats headers and rows", () => {
    const csv = toCsv(table);
    assert.equal(csv, 'Metric,Mar 2022,Mar 2023\nSales +,"1,000","1,200"\nNet Profit,100,150');
  });
});
