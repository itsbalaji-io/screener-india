import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mock } from "node:test";
import { ScreenerClient, CHART_PRESETS, SCHEDULE_BREAKDOWNS } from "../src/index.js";
import {
  parseCategorizedDocuments,
  parseHtml,
  parsePredefinedScreens,
  parseQuickRatiosHtml,
  parseRatioGallery,
  parseRelatedPartyTransactions,
  parseSegmentResultsTable,
  parseWarehouseId,
} from "../src/utils/parser.js";

const SAMPLE_COMPANY_HTML = `
<html>
  <head><title>TCS Ltd</title></head>
  <body>
    <main data-company-id="3365" data-warehouse-id="6599230">
      <h1>Tata Consultancy Services Ltd</h1>
      <section id="documents">
        <ul>
          <li><a href="https://www.bseindia.com/bseplus/AnnualReport/532540/2025.pdf">Annual Report 2025</a></li>
          <li><a href="https://www.crisil.com/rating-2025">CRISIL Rating</a></li>
          <li>
            Jan 2025
            <a href="https://example.com/transcript.pdf">Transcript</a>
            <button data-url="/concalls/summary/15080779/">Notes</button>
            <a href="https://example.com/ppt.pdf">PPT</a>
          </li>
        </ul>
      </section>
    </main>
  </body>
</html>
`;

describe("Extended parsers", () => {
  it("extracts warehouseId from data-warehouse-id", () => {
    const root = parseHtml(SAMPLE_COMPANY_HTML);
    assert.equal(parseWarehouseId(root), 6599230);
  });

  it("parses categorized documents including concalls and annual reports", () => {
    const root = parseHtml(SAMPLE_COMPANY_HTML);
    const docs = parseCategorizedDocuments(root, "https://www.screener.in");
    assert.equal(docs.annualReports.length, 1);
    assert.equal(docs.creditRatings.length, 1);
    assert.equal(docs.concalls.length, 1);
    assert.equal(docs.concalls[0].notesUrl, "https://www.screener.in/concalls/summary/15080779/");
    assert.equal(docs.concalls[0].transcriptUrl, "https://example.com/transcript.pdf");
    assert.equal(docs.concalls[0].pptUrl, "https://example.com/ppt.pdf");
  });

  it("parses segment results HTML table", () => {
    const html = `
      <table class="data-table">
        <thead><tr><th class="text"></th><th>Dec 2024</th><th>Mar 2025</th></tr></thead>
        <tbody><tr><td>BFSI</td><td>20,100</td><td>20,500</td></tr></tbody>
      </table>
    `;
    const table = parseSegmentResultsTable(parseHtml(html));
    assert.deepEqual(table.headers, ["Name", "Dec 2024", "Mar 2025"]);
    assert.equal(table.rows[0]["Name"], "BFSI");
    assert.equal(table.rows[0]["Mar 2025"], "20,500");
  });

  it("parses related party transactions HTML table", () => {
    const html = `
      <p>Requires Login</p>
      <table class="data-table blur">
        <thead><tr><th></th><th>Mar 2024</th><th>Mar 2025</th></tr></thead>
        <tbody>
          <tr><td>Tata Sons Private Limited <small>Associate</small></td><td colspan="2"></td></tr>
          <tr><td>Dividend paid</td><td>10,000</td><td>11,000</td></tr>
        </tbody>
      </table>
    `;
    const rpt = parseRelatedPartyTransactions(parseHtml(html));
    assert.equal(rpt.requiresLogin, true);
    assert.equal(rpt.transactions.length, 1);
    assert.equal(rpt.transactions[0].party, "Tata Sons Private Limited - Dividend paid");
    assert.equal(rpt.transactions[0].relationship, "Associate");
    assert.equal(rpt.transactions[0].values["Mar 2025"], "11,000");
  });

  it("parses predefined screens from /explore/", () => {
    const html = `<a href="/screens/1/the-bull-cartel/"><strong>The Bull Cartel</strong><p>High growth</p></a>`;
    const items = parsePredefinedScreens(parseHtml(html), "https://www.screener.in");
    assert.equal(items.length, 1);
    assert.equal(items[0].id, 1);
    assert.equal(items[0].slug, "the-bull-cartel");
    assert.equal(items[0].title, "The Bull Cartel");
  });

  it("parses ratio gallery operators and groups", () => {
    const html = `
      <button onclick="RatioGallery.insertOperator(this)">+</button>
      <button value="most_used" onclick="RatioGallery.showGroup(this)">Most Used</button>
      <div id="most_used"><button>Market Capitalization</button></div>
    `;
    const gallery = parseRatioGallery(parseHtml(html));
    assert.deepEqual(gallery.operators, ["+"]);
    assert.equal(gallery.groups[0].id, "most_used");
    assert.deepEqual(gallery.groups[0].ratios, ["Market Capitalization"]);
  });

  it("parses quick ratios HTML", () => {
    const html = `<ul><li><span class="name">ROCE</span><span class="value">64.6 %</span></li></ul>`;
    const items = parseQuickRatiosHtml(parseHtml(html));
    assert.equal(items.length, 1);
    assert.equal(items[0].name, "ROCE");
    assert.equal(items[0].numericValue, 64.6);
  });
});

describe("ExtendedClient registries & mocked endpoints", () => {
  it("exposes all 6 chart presets and all 13 schedule definitions", () => {
    const client = new ScreenerClient({ minIntervalMs: 0 });
    assert.equal(client.listChartPresets().length, 6);
    assert.equal(Object.keys(CHART_PRESETS).length, 6);
    assert.equal(client.listScheduleDefinitions().length, 13);
    assert.equal(Object.keys(SCHEDULE_BREAKDOWNS).length, 13);
  });

  it("fetches investor holdings drilldown and converts percentages", async () => {
    const client = new ScreenerClient({ minIntervalMs: 0 });
    mock.method(
      (client as unknown as { http: { get: (url: string) => Promise<unknown> } }).http,
      "get",
      async (url: string) => {
        if (url.includes("/api/3/3365/investors/promoters/quarterly/")) {
          return {
            data: { "Tata Sons Private Limited": { "Mar 2025": "71.74" } },
            request: { res: { responseUrl: url } },
          };
        }
        return { data: SAMPLE_COMPANY_HTML, request: { res: { responseUrl: url } } };
      },
    );

    const res = await client.getInvestorHoldings("TCS", "promoters");
    assert.equal(res.data.companyId, 3365);
    assert.equal(res.data.investors[0].name, "Tata Sons Private Limited");
    assert.equal(res.data.investors[0].numericPercentages["Mar 2025"], 71.74);
  });

  it("searches ratio definitions and HS codes", async () => {
    const client = new ScreenerClient({ minIntervalMs: 0 });
    mock.method(
      (client as unknown as { http: { get: (url: string) => Promise<unknown> } }).http,
      "get",
      async (url: string) => {
        if (url.includes("/api/ratio/search/")) {
          return {
            data: [{ name: "Market Capitalization", description: "Mcap", unit: "Rs.Cr." }],
            request: { res: { responseUrl: url } },
          };
        }
        return {
          data: [{ name: "HS-49070030: SOFTWARE", url: "/hs/49070030/chart/" }],
          request: { res: { responseUrl: url } },
        };
      },
    );

    const ratios = await client.searchRatioDefinitions("Market Capitalization");
    assert.equal(ratios.data[0].unit, "Rs.Cr.");

    const hs = await client.searchHsCodes("software");
    assert.equal(hs.data[0].code, "49070030");
  });
});
