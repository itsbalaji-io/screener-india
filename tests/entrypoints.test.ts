import { describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { ScreenerClient } from "../src/index.js";
import type { ChartPresetKey, ScheduleKey } from "../src/types.js";

const COMPANY_HTML_WITH_IDS = `
<html>
  <head><title>TCS | Tata Consultancy Services</title></head>
  <body>
    <main data-company-id="3365" data-warehouse-id="6599230">
      <h1>Tata Consultancy Services Ltd</h1>
      <section id="documents">
        <ul>
          <li><a href="https://www.bseindia.com/bseplus/AnnualReport/532540/2025.pdf">Annual Report 2025</a></li>
          <li><a href="https://www.crisil.com/tcs-rating">CRISIL Rating</a></li>
          <li>
            Q4 FY25
            <a href="https://example.com/q4-transcript.pdf">Transcript</a>
            <button data-url="/concalls/summary/15080779/">Notes</button>
            <a href="https://example.com/q4-ppt.pdf">PPT</a>
            <a href="https://example.com/q4-rec.mp3">REC</a>
          </li>
          <li><a href="https://www.bseindia.com/xml-data/corpfiling/AttachLive/abc.pdf">Board Meeting</a></li>
          <li><a href="https://example.com/brochure.pdf">Company Profile</a></li>
        </ul>
      </section>
    </main>
  </body>
</html>
`;

const COMPANY_HTML_WITHOUT_WAREHOUSE = `
<html>
  <head><title>ABC Ltd</title></head>
  <body>
    <main data-company-id="9999">
      <h1>ABC Ltd</h1>
    </main>
  </body>
</html>
`;

interface InternalHttp {
  get: (url: string, config?: unknown) => Promise<unknown>;
  defaults: { headers: { common: Record<string, string | undefined> } };
}

function getInternalHttp(client: ScreenerClient): InternalHttp {
  return (client as unknown as { http: InternalHttp }).http;
}

function stubHttpGet(
  client: ScreenerClient,
  handler: (url: string, config?: unknown) => Promise<unknown>,
) {
  return mock.method(getInternalHttp(client), "get", handler);
}

describe("SectorClient", () => {
  it("listSectors parses unique sector items from /market/", async () => {
    const client = new ScreenerClient({ minIntervalMs: 0, maxRetries: 0 });
    const stub = stubHttpGet(client, async (url: string) => {
      assert.equal(url, "https://www.screener.in/market/");
      return {
        data: `
          <html><body>
            <a href="/market/IN02/IN0201/">IT Services</a>
            <a href="/market/IN02/IN0201/">IT Services Duplicate</a>
            <a href="/market/IN01/IN0101/">Banks</a>
            <a href="/market/IN03/">   </a>
          </body></html>
        `,
        request: { res: { responseUrl: url } },
      };
    });

    const res = await client.listSectors();
    assert.equal(res.data.length, 2);
    assert.deepEqual(res.data[0], {
      name: "IT Services",
      slug: "IN02/IN0201",
      url: "https://www.screener.in/market/IN02/IN0201/",
    });
    assert.equal(res.data[1].slug, "IN01/IN0101");
    assert.equal(res.meta.sourceUrl, "https://www.screener.in/market/");
    stub.mock.restore();
  });

  it("getSectorData fetches single page and auto-paginates when includeAllPages is true", async () => {
    const client = new ScreenerClient({ minIntervalMs: 0, maxRetries: 0 });
    const stub = stubHttpGet(client, async (url: string) => {
      if (url.includes("page=2")) {
        return {
          data: `
            <table class="data-table">
              <thead><tr><th>Name</th><th>P/E</th></tr></thead>
              <tbody><tr><td>INFY</td><td>25.4</td></tr></tbody>
            </table>
          `,
          request: { res: { responseUrl: url } },
        };
      }
      return {
        data: `
          <table class="data-table">
            <thead><tr><th>Name</th><th>P/E</th></tr></thead>
            <tbody><tr><td>TCS</td><td>30.1</td></tr></tbody>
          </table>
          <div class="pagination"><a href="?page=1">1</a><a href="?page=2">2</a></div>
        `,
        request: { res: { responseUrl: url } },
      };
    });

    const single = await client.getSectorData("IN02/IN0201", { page: 1, limit: 25 });
    assert.equal(single.data.sector, "IN02/IN0201");
    assert.equal(single.data.totalPages, 2);
    assert.equal(single.data.totalResults, 1);
    assert.equal(single.data.rows[0]["Name"], "TCS");

    client.clearCache();
    const all = await client.getSectorData("IN02/IN0201", {
      limit: 25,
      includeAllPages: true,
    });
    assert.equal(all.data.totalResults, 2);
    assert.deepEqual(
      all.data.rows.map((r) => r["Name"]),
      ["TCS", "INFY"],
    );
    stub.mock.restore();
  });
});

describe("ScreenClient", () => {
  it("listScreens paginates, deduplicates, filters by q, and sorts", async () => {
    const client = new ScreenerClient({ minIntervalMs: 0, maxRetries: 0 });
    const stub = stubHttpGet(client, async (url: string) => {
      if (url.includes("page=1")) {
        return {
          data: `
            <div>
              <a href="/screens/20/value-picks/">Value Picks\nLow PE stocks</a>
              <a href="/screens/10/growth-gems/">Growth Gems\nHigh ROE compounders</a>
            </div>
          `,
          request: { res: { responseUrl: url } },
        };
      }
      if (url.includes("page=2")) {
        return {
          data: `
            <div>
              <a href="/screens/20/value-picks/">Value Picks\nDuplicate on page 2</a>
              <a href="/screens/30/alpha-value/">Alpha Value\nDeep value screen</a>
            </div>
          `,
          request: { res: { responseUrl: url } },
        };
      }
      return { data: "<div></div>", request: { res: { responseUrl: url } } };
    });

    const res = await client.listScreens({
      includeAllPages: true,
      maxPages: 3,
      q: "value",
      sort: "title",
      order: "asc",
    });

    assert.equal(res.data.length, 2);
    assert.equal(res.data[0].title, "Alpha Value");
    assert.equal(res.data[1].title, "Value Picks");
    assert.equal(res.data[0].id, 30);

    const byIdDesc = await client.listScreens({
      includeAllPages: true,
      maxPages: 3,
      sort: "id",
      order: "desc",
    });
    assert.deepEqual(
      byIdDesc.data.map((s) => s.id),
      [30, 20, 10],
    );
    stub.mock.restore();
  });

  it("getScreenDetails parses screen title, table rows, and multi-page results", async () => {
    const client = new ScreenerClient({ minIntervalMs: 0, maxRetries: 0 });
    const stub = stubHttpGet(client, async (url: string) => {
      if (url.includes("page=2")) {
        return {
          data: `
            <h1>Undervalued Gems</h1>
            <table class="data-table">
              <thead><tr><th>Name</th><th>CMP</th></tr></thead>
              <tbody><tr><td>WIPRO</td><td>520</td></tr></tbody>
            </table>
          `,
          request: { res: { responseUrl: url } },
        };
      }
      return {
        data: `
          <h1>Undervalued Gems | Screener</h1>
          <table class="data-table">
            <thead><tr><th>Name</th><th>CMP</th></tr></thead>
            <tbody><tr><td>HCLTECH</td><td>1650</td></tr></tbody>
          </table>
          <div class="pagination"><a href="?page=2">2</a></div>
        `,
        request: { res: { responseUrl: url } },
      };
    });

    const res = await client.getScreenDetails(42, "undervalued-gems", {
      includeAllPages: true,
      limit: 50,
    });
    assert.equal(res.data.id, 42);
    assert.equal(res.data.slug, "undervalued-gems");
    assert.equal(res.data.title, "Undervalued Gems");
    assert.equal(res.data.totalPages, 2);
    assert.deepEqual(
      res.data.rows.map((r) => r["Name"]),
      ["HCLTECH", "WIPRO"],
    );
    stub.mock.restore();
  });
});

describe("ExtendedClient", () => {
  it("getCompanyChartPreset maps preset metrics/days and rejects unknown keys", async () => {
    const client = new ScreenerClient({ minIntervalMs: 0, maxRetries: 0 });
    let capturedUrl = "";
    const stub = stubHttpGet(client, async (url: string) => {
      capturedUrl = url;
      return {
        data: {
          datasets: [{ metric: "Price to Earning", label: "PE", values: [["2025-01-01", 29.4]] }],
        },
        request: { res: { responseUrl: url } },
      };
    });

    const res = await client.getCompanyChartPreset("TCS", "pe", { companyId: 3365 });
    assert.ok(capturedUrl.includes("/api/company/3365/chart/"));
    assert.ok(capturedUrl.includes("days=1825"));
    assert.ok(capturedUrl.includes(encodeURIComponent("Price to Earning-Median PE-EPS")));
    assert.equal(res.data.datasets[0].metric, "Price to Earning");

    await assert.rejects(
      () => client.getCompanyChartPreset("TCS", "unknown" as ChartPresetKey),
      /INVALID_CHART_PRESET/,
    );
    stub.mock.restore();
  });

  it("getScheduleByKey maps schedule definitions and rejects unknown keys", async () => {
    const client = new ScreenerClient({ minIntervalMs: 0, maxRetries: 0 });
    let capturedUrl = "";
    const stub = stubHttpGet(client, async (url: string) => {
      capturedUrl = url;
      return {
        data: { "Lease liabilities": { "Mar 2025": "7,500" } },
        request: { res: { responseUrl: url } },
      };
    });

    const res = await client.getScheduleByKey("TCS", "bs-borrowings", { companyId: 3365 });
    assert.ok(capturedUrl.includes("parent=Borrowings"));
    assert.ok(capturedUrl.includes("section=balance-sheet"));
    assert.equal(res.data.table["Lease liabilities"]["Mar 2025"], "7,500");

    await assert.rejects(
      () => client.getScheduleByKey("TCS", "invalid-key" as ScheduleKey),
      /INVALID_SCHEDULE_KEY/,
    );
    stub.mock.restore();
  });

  it("getAllSchedules aggregates requested schedules and captures per-key warnings", async () => {
    const client = new ScreenerClient({ minIntervalMs: 0, maxRetries: 0 });
    const stub = stubHttpGet(client, async (url: string) => {
      if (url.includes("parent=Borrowings")) {
        throw new Error("schedule unavailable");
      }
      if (url.includes("/api/company/3365/schedules/")) {
        return {
          data: { "Employee Cost": { "Mar 2025": "1,40,000" } },
          request: { res: { responseUrl: url } },
        };
      }
      return { data: COMPANY_HTML_WITH_IDS, request: { res: { responseUrl: url } } };
    });

    const res = await client.getAllSchedules("TCS", {
      keys: ["pl-expenses", "bs-borrowings"],
    });
    assert.equal(res.data.companyId, 3365);
    assert.ok(res.data.schedules["pl-expenses"]);
    assert.equal(res.data.schedules["bs-borrowings"], undefined);
    assert.equal(res.warnings.length, 1);
    assert.ok(res.warnings[0].includes("bs-borrowings"));
    stub.mock.restore();
  });

  it("getAllShareholdingDrilldowns fetches all 5 investor categories", async () => {
    const client = new ScreenerClient({ minIntervalMs: 0, maxRetries: 0 });
    const stub = stubHttpGet(client, async (url: string) => {
      if (url.includes("/investors/promoters/")) {
        return {
          data: { "Tata Sons": { "Mar 2025": "71.74" } },
          request: { res: { responseUrl: url } },
        };
      }
      if (url.includes("/investors/")) {
        return { data: {}, request: { res: { responseUrl: url } } };
      }
      return { data: COMPANY_HTML_WITH_IDS, request: { res: { responseUrl: url } } };
    });

    const res = await client.getAllShareholdingDrilldowns("TCS");
    assert.equal(res.data.promoters.investors[0].numericPercentages["Mar 2025"], 71.74);
    assert.equal(res.data.foreign_institutions.investors.length, 0);
    assert.equal(res.data.domestic_institutions.investors.length, 0);
    assert.equal(res.data.government.investors.length, 0);
    assert.equal(res.data.public.investors.length, 0);
    assert.equal(res.warnings.length, 4);
    stub.mock.restore();
  });

  it("getSegmentResults parses segment table and warns when empty", async () => {
    const client = new ScreenerClient({ minIntervalMs: 0, maxRetries: 0 });
    const stub = stubHttpGet(client, async (url: string) => {
      if (url.includes("/api/segments/3365/profit-loss/2/")) {
        return {
          data: `
            <table class="data-table">
              <thead><tr><th></th><th>Mar 2024</th><th>Mar 2025</th></tr></thead>
              <tbody><tr><td>BFSI</td><td>80,000</td><td>85,000</td></tr></tbody>
            </table>
          `,
          request: { res: { responseUrl: url } },
        };
      }
      if (url.includes("/api/segments/3365/quarters/1/")) {
        return {
          data: `<table class="data-table"><thead><tr><th>Name</th></tr></thead><tbody></tbody></table>`,
          request: { res: { responseUrl: url } },
        };
      }
      return { data: COMPANY_HTML_WITH_IDS, request: { res: { responseUrl: url } } };
    });

    const populated = await client.getSegmentResults("TCS", {
      section: "profit-loss",
      segtype: 2,
    });
    assert.equal(populated.data.companyId, 3365);
    assert.equal(populated.data.table.rows[0]["Name"], "BFSI");
    assert.equal(populated.warnings.length, 0);

    const empty = await client.getSegmentResults("TCS");
    assert.deepEqual(empty.warnings, ["No segment results found"]);
    stub.mock.restore();
  });

  it("getRelatedPartyTransactions respects mode and sets gated login warning", async () => {
    const client = new ScreenerClient({ minIntervalMs: 0, maxRetries: 0 });
    const urls: string[] = [];
    const stub = stubHttpGet(client, async (url: string) => {
      urls.push(url);
      if (url.includes("/results/rpt/3365/")) {
        return {
          data: `
            <p>Requires Login</p>
            <table class="data-table blur">
              <thead><tr><th></th><th>Mar 2025</th></tr></thead>
              <tbody>
                <tr><td>Tata Sons <small>Holding</small></td><td colspan="1"></td></tr>
                <tr><td>Dividend</td><td>11,000</td></tr>
              </tbody>
            </table>
          `,
          request: { res: { responseUrl: url } },
        };
      }
      return { data: COMPANY_HTML_WITH_IDS, request: { res: { responseUrl: url } } };
    });

    const consolidated = await client.getRelatedPartyTransactions("TCS");
    assert.ok(urls.some((u) => u.endsWith("/results/rpt/3365/consolidated/")));
    assert.equal(consolidated.data.requiresLogin, true);
    assert.equal(consolidated.data.transactions[0].party, "Tata Sons - Dividend");
    assert.equal(consolidated.warnings.length, 1);

    await client.getRelatedPartyTransactions("TCS", { companyId: 3365, mode: "default" });
    assert.ok(urls.some((u) => u.endsWith("/results/rpt/3365/")));
    stub.mock.restore();
  });

  it("listPredefinedScreens fetches /explore/ and warns if empty", async () => {
    const client = new ScreenerClient({ minIntervalMs: 0, maxRetries: 0 });
    let emptyMode = false;
    const stub = stubHttpGet(client, async (url: string) => {
      assert.equal(url, "https://www.screener.in/explore/");
      return {
        data: emptyMode
          ? "<div></div>"
          : `<a href="/screens/1/bull-cartel/"><strong>Bull Cartel</strong><p>Growth picks</p></a>`,
        request: { res: { responseUrl: url } },
      };
    });

    const res = await client.listPredefinedScreens();
    assert.equal(res.data.length, 1);
    assert.equal(res.data[0].slug, "bull-cartel");
    assert.equal(res.warnings.length, 0);

    client.clearCache();
    emptyMode = true;
    const emptyRes = await client.listPredefinedScreens();
    assert.equal(emptyRes.data.length, 0);
    assert.deepEqual(emptyRes.warnings, ["No predefined screens found on /explore/"]);
    stub.mock.restore();
  });

  it("getRatioGallery parses operators and ratio groups from /ratios/gallery/", async () => {
    const client = new ScreenerClient({ minIntervalMs: 0, maxRetries: 0 });
    const stub = stubHttpGet(client, async (url: string) => {
      assert.equal(url, "https://www.screener.in/ratios/gallery/");
      return {
        data: `
          <button onclick="RatioGallery.insertOperator(this)">AND</button>
          <button value="valuation" onclick="RatioGallery.showGroup(this)">Valuation</button>
          <div id="valuation"><button>Price to Earning</button><button>PEG Ratio</button></div>
        `,
        request: { res: { responseUrl: url } },
      };
    });

    const res = await client.getRatioGallery();
    assert.deepEqual(res.data.operators, ["AND"]);
    assert.equal(res.data.groups.length, 1);
    assert.deepEqual(res.data.groups[0].ratios, ["Price to Earning", "PEG Ratio"]);
    stub.mock.restore();
  });

  it("getCategorizedDocuments categorizes annual reports, ratings, concalls, announcements, and other", async () => {
    const client = new ScreenerClient({ minIntervalMs: 0, maxRetries: 0 });
    const stub = stubHttpGet(client, async (url: string) => {
      assert.equal(url, "https://www.screener.in/company/TCS/");
      return { data: COMPANY_HTML_WITH_IDS, request: { res: { responseUrl: url } } };
    });

    const res = await client.getCategorizedDocuments("TCS", "default");
    assert.equal(res.data.annualReports.length, 1);
    assert.equal(res.data.creditRatings.length, 1);
    assert.equal(res.data.concalls.length, 1);
    assert.equal(res.data.concalls[0].recordingUrl, "https://example.com/q4-rec.mp3");
    assert.equal(res.data.announcements.length, 1);
    assert.equal(res.data.other.length, 1);
    stub.mock.restore();
  });

  it("getQuickRatios and getWarehousePeers resolve warehouseId and throw when missing", async () => {
    const client = new ScreenerClient({ minIntervalMs: 0, maxRetries: 0 });
    const stub = stubHttpGet(client, async (url: string) => {
      if (url.includes("/company/ABC/")) {
        return { data: COMPANY_HTML_WITHOUT_WAREHOUSE, request: { res: { responseUrl: url } } };
      }
      if (url.includes("/api/company/6599230/quick_ratios/")) {
        return {
          data: `<ul><li><span class="name">ROCE</span><span class="value">64.6 %</span></li></ul>`,
          request: { res: { responseUrl: url } },
        };
      }
      if (url.includes("/api/company/6599230/peers/")) {
        return {
          data: `
            <table class="data-table">
              <thead><tr><th>Name</th><th>CMP Rs.</th></tr></thead>
              <tbody><tr><td>TCS</td><td>3,850</td></tr></tbody>
            </table>
          `,
          request: { res: { responseUrl: url } },
        };
      }
      return { data: COMPANY_HTML_WITH_IDS, request: { res: { responseUrl: url } } };
    });

    const quick = await client.getQuickRatios("TCS");
    assert.equal(quick.data.length, 1);
    assert.equal(quick.data[0].numericValue, 64.6);

    const peers = await client.getWarehousePeers("TCS");
    assert.equal(peers.data.warehouseId, 6599230);
    assert.equal(peers.data.table.rows[0]["Name"], "TCS");

    await assert.rejects(() => client.getQuickRatios("ABC"), /WAREHOUSE_ID_NOT_FOUND/);
    await assert.rejects(() => client.getWarehousePeers("ABC"), /WAREHOUSE_ID_NOT_FOUND/);
    stub.mock.restore();
  });

  it("setCookies updates HTTP default header, clears cache, and removes header when empty", async () => {
    const client = new ScreenerClient({ minIntervalMs: 0, maxRetries: 0 });
    const stub = stubHttpGet(client, async (url: string) => ({
      data: COMPANY_HTML_WITH_IDS,
      request: { res: { responseUrl: url } },
    }));

    await client.getCompany("TCS");
    assert.equal(stub.mock.callCount(), 1);

    client.setCookies("sessionid=abc123; csrftoken=xyz");
    assert.equal(
      getInternalHttp(client).defaults.headers.common["Cookie"],
      "sessionid=abc123; csrftoken=xyz",
    );

    // Cache was cleared by setCookies, so next call triggers a fresh HTTP request
    await client.getCompany("TCS");
    assert.equal(stub.mock.callCount(), 2);

    client.setCookies("");
    assert.equal(getInternalHttp(client).defaults.headers.common["Cookie"], undefined);
    stub.mock.restore();
  });
});

describe("BaseClient", () => {
  it("throws LOGIN_REQUIRED without retrying on /login or /register redirects in fetchHtml and fetchJson", async () => {
    const client = new ScreenerClient({ minIntervalMs: 0, maxRetries: 2 });
    const stub = stubHttpGet(client, async (url: string) => {
      if (url.includes("/api/company/search/")) {
        return {
          data: {},
          request: { res: { responseUrl: "https://www.screener.in/register/" } },
        };
      }
      return {
        data: "<html><title>Login</title></html>",
        request: {
          res: { responseUrl: "https://www.screener.in/login/?next=/screens/1/private/" },
        },
      };
    });

    await assert.rejects(() => client.getScreenDetails(1, "private"), /LOGIN_REQUIRED/);
    assert.equal(stub.mock.callCount(), 1);

    await assert.rejects(() => client.searchCompanies("TCS"), /LOGIN_REQUIRED/);
    assert.equal(stub.mock.callCount(), 2);
    stub.mock.restore();
  });

  it("throws BOT_CHALLENGE on Cloudflare challenge markers or empty responses", async () => {
    const client = new ScreenerClient({ minIntervalMs: 0, maxRetries: 0 });
    const payloads = [
      '<div id="cf-browser-verification">Checking your browser</div>',
      "<html><head><title>Just a moment...</title></head><body></body></html>",
      "   \n\t  ",
    ];
    let index = 0;

    const stub = stubHttpGet(client, async (url: string) => ({
      data: payloads[index++],
      request: { res: { responseUrl: url } },
    }));

    await assert.rejects(() => client.getCompany("TCS"), /BOT_CHALLENGE/);
    await assert.rejects(() => client.getCompany("INFY"), /BOT_CHALLENGE/);
    await assert.rejects(() => client.getCompany("WIPRO"), /BOT_CHALLENGE/);
    stub.mock.restore();
  });
});
