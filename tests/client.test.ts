import { describe, it, mock, before, after } from "node:test";
import assert from "node:assert/strict";
import { ScreenerClient } from "../src/client.js";

// ─── mock axios ──────────────────────────────────────────────────────────────
// We intercept at the cache + throttle level by stubbing fetchHtml on the
// prototype so no real HTTP requests are made.

const MOCK_COMPANY_HTML = `
<html>
<head><title>TCS | Tata Consultancy Services</title></head>
<body>
  <ul id="top-ratios">
    <li id="market-cap">
      <span class="name">Market Cap</span>
      <span class="value">₹14,00,000 Cr.</span>
    </li>
    <li id="stock-pe">
      <span class="name">Stock P/E</span>
      <span class="value">30.1</span>
    </li>
    <li id="roe">
      <span class="name">ROE</span>
      <span class="value">48%</span>
    </li>
  </ul>
  <section id="ratios">
    <table>
      <thead><tr><th>Mar 2022</th><th>Mar 2023</th></tr></thead>
      <tbody><tr><td>ROE</td><td>48%</td></tr></tbody>
    </table>
  </section>
  <section id="analysis">
    <div class="pros"><ul><li>High ROE</li></ul></div>
    <div class="cons"><ul><li>Currency risk</li></ul></div>
    <p>TCS is India's largest IT company.</p>
  </section>
</body>
</html>
`;

describe("ScreenerClient", () => {
  let client: ScreenerClient;
  let fetchHtmlMock: ReturnType<typeof mock.method>;

  before(() => {
    client = new ScreenerClient({ minIntervalMs: 0 });
    // Stub the private fetchHtml method so no real HTTP calls happen
    fetchHtmlMock = mock.method(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      client as any,
      "fetchHtml",
      async (_url: string, _scope?: string) => MOCK_COMPANY_HTML,
    );
  });

  after(() => {
    fetchHtmlMock.mock.restore();
  });

  describe("getCompany", () => {
    it("returns a company with name and topRatios", async () => {
      const result = await client.getCompany("TCS");
      assert.equal(result.data.symbol, "TCS");
      assert.equal(result.data.name, "TCS");
      assert.equal(result.data.topRatios.length, 3);
    });

    it("includes meta with sourceUrl and fetchedAt", async () => {
      const result = await client.getCompany("TCS");
      assert.ok(result.meta.sourceUrl.includes("TCS"));
      assert.ok(result.meta.fetchedAt);
      assert.ok(result.meta.parserVersion);
    });

    it("returns warnings array (empty on success)", async () => {
      const result = await client.getCompany("TCS");
      assert.ok(Array.isArray(result.warnings));
    });

    it("defaults mode to consolidated", async () => {
      const result = await client.getCompany("TCS");
      assert.equal(result.data.mode, "consolidated");
    });
  });

  describe("getCompanyTab", () => {
    it("returns only the requested tab data", async () => {
      const result = await client.getCompanyTab("TCS", "ratios");
      assert.ok(result.data.ratios);
      assert.equal(result.data.ratios.headers.length, 2);
      // Other tabs should not be present
      assert.equal(result.data.quarters, undefined);
    });

    it("returns analysis tab correctly", async () => {
      const result = await client.getCompanyTab("TCS", "analysis");
      assert.ok(result.data.analysis);
      assert.deepEqual(result.data.analysis.pros, ["High ROE"]);
      assert.deepEqual(result.data.analysis.cons, ["Currency risk"]);
    });
  });

  describe("compareCompanies", () => {
    it("returns a summary per symbol", async () => {
      const result = await client.compareCompanies(["TCS", "INFY"]);
      assert.equal(result.data.length, 2);
    });

    it("includes market cap and P/E fields", async () => {
      const result = await client.compareCompanies(["TCS"]);
      const summary = result.data[0];
      assert.ok(summary.marketCap);
      assert.ok(summary.pe);
      assert.ok(summary.roe);
    });
  });

  describe("cache", () => {
    it("clearCache() does not throw", () => {
      assert.doesNotThrow(() => client.clearCache());
    });

    it("serves cached response on second call without extra http.get", async () => {
      const freshClient = new ScreenerClient({ minIntervalMs: 0 });
      // Stub http.get so the cache inside fetchHtml still operates normally
      const stubbed = mock.method(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (freshClient as any).http,
        "get",
        async () => ({ data: MOCK_COMPANY_HTML }),
      );

      await freshClient.getCompany("TCS");
      await freshClient.getCompany("TCS"); // second call should be served from cache
      // http.get only called once — cache absorbed the second request
      assert.equal(stubbed.mock.callCount(), 1);
      stubbed.mock.restore();
    });
  });

  describe("new endpoints (chart, schedule, runQuery, searchCompanies, login)", () => {
    it("getCompanyChart fetches chart datasets using companyId", async () => {
      const c = new ScreenerClient({ minIntervalMs: 0 });
      const stub = mock.method(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (c as any).http,
        "get",
        async () => ({
          data: {
            datasets: [{ metric: "Price", label: "Price on NSE", values: [["2025-01-01", 3500]] }],
          },
        }),
      );
      const res = await c.getCompanyChart("TCS", { companyId: 3365, days: 30 });
      assert.equal(res.data.companyId, 3365);
      assert.equal(res.data.datasets[0].metric, "Price");
      assert.equal(res.data.datasets[0].values[0][1], 3500);
      stub.mock.restore();
    });

    it("getSchedule fetches line-item schedule", async () => {
      const c = new ScreenerClient({ minIntervalMs: 0 });
      const stub = mock.method(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (c as any).http,
        "get",
        async () => ({
          data: { "Domestic Sales": { "Mar 2024": "1000" } },
        }),
      );
      const res = await c.getSchedule("TCS", {
        companyId: 3365,
        parent: "Sales",
        section: "profit-loss",
      });
      assert.equal(res.data.table["Domestic Sales"]["Mar 2024"], "1000");
      stub.mock.restore();
    });

    it("runQuery parses formula screen results", async () => {
      const c = new ScreenerClient({ minIntervalMs: 0 });
      const stub = mock.method(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (c as any).http,
        "get",
        async () => ({
          data: `
            <div data-page-results="true">
              <table>
                <thead><tr><th>Name</th><th>CMP</th></tr></thead>
                <tbody><tr><td>TCS</td><td>3500</td></tr></tbody>
              </table>
            </div>
          `,
        }),
      );
      const res = await c.runQuery("Market Capitalization > 500");
      assert.equal(res.data.totalResults, 1);
      assert.equal(res.data.rows[0]["Name"], "TCS");
      stub.mock.restore();
    });

    it("searchCompanies caches JSON responses via fetchJson", async () => {
      const c = new ScreenerClient({ minIntervalMs: 0 });
      const stub = mock.method(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (c as any).http,
        "get",
        async () => ({
          data: [
            { id: 1, name: "Tata Consultancy Services Ltd", url: "/company/TCS/consolidated/" },
          ],
        }),
      );
      const first = await c.searchCompanies("TCS");
      const second = await c.searchCompanies("TCS");
      assert.equal(first.data[0].symbol, "TCS");
      assert.equal(second.data[0].symbol, "TCS");
      assert.equal(stub.mock.callCount(), 1);
      stub.mock.restore();
    });

    it("login stores sessionid and csrftoken cookies", async () => {
      const c = new ScreenerClient({ minIntervalMs: 0 });
      const getStub = mock.method(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (c as any).http,
        "get",
        async () => ({
          data: '<input type="hidden" name="csrfmiddlewaretoken" value="csrf123" />',
          headers: { "set-cookie": ["csrftoken=csrf123; Path=/"] },
        }),
      );
      const postStub = mock.method(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (c as any).http,
        "post",
        async () => ({
          data: "",
          headers: { "set-cookie": ["sessionid=sess999; Path=/; HttpOnly"] },
        }),
      );
      await c.login("user@example.com", "secret");
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      assert.equal(
        (c as any).http.defaults.headers.common["Cookie"],
        "sessionid=sess999; csrftoken=csrf123",
      );
      getStub.mock.restore();
      postStub.mock.restore();
    });
  });
});
