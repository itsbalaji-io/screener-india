# 1.1.0 (2026-11-30)

### Features

- add `ExtendedClient` (`src/client/extended.ts`) and extended HTML parsers (`src/utils/parsers/extended.ts`) with 16 methods covering chart presets (`CHART_PRESETS`, `listChartPresets`, `getCompanyChartPreset`), 13 schedule definitions (`SCHEDULE_BREAKDOWNS`, `listScheduleDefinitions`, `getScheduleByKey`, `getAllSchedules`), shareholding drilldowns (`getInvestorHoldings`, `getAllShareholdingDrilldowns`), segment results (`getSegmentResults`), related party transactions (`getRelatedPartyTransactions`), predefined screens (`listPredefinedScreens`), ratio definitions & gallery (`searchRatioDefinitions`, `getRatioGallery`), HS code search (`searchHsCodes`), categorized documents (`getCategorizedDocuments`), and warehouse endpoints (`getQuickRatios`, `getWarehousePeers`)
- add `BaseClient.setCookies()` for runtime session cookie updates with automatic cache invalidation
- expand CLI (`src/cli.ts`) with `--preset`, `--key`, `--all-schedules`, `--investors`, `--segments`, `--rpt`, `--predefined-screens`, `--ratios`, and `--hs` flags
- expand HTTP server (`src/server.ts`) with routes for chart presets, investor holdings, segment results, related party transactions, predefined screens, ratio search/gallery, and HS code search
- add entrypoint, client, and extension unit tests (`tests/entrypoints.test.ts`, `tests/extensions.test.ts`) and sync `README.md` / `CHANGELOG.md`

# 1.0.1 (2026-11-22)

### Features

- add HTTP API server (`src/server.ts`, `screener-india-server`) with `/health` and `/api/*` endpoints
- add Docker support (`Dockerfile` and `docker-compose.yml`) with production multi-stage build and healthcheck
- add stdio JSON-RPC 2.0 MCP server (`src/mcp.ts`, `screener-india-mcp`) exposing 11 Screener.in tools
- add CLI entrypoint (`src/cli.ts`, `screener-india`)
- add `getCompanyChart`, `getSchedule`, `runQuery`, `searchCompanies` (JSON search API), `login`, and `growthSummary` parsing
- add number & table helper utilities (`parseIndianNumber`, `enrichTopRatios`, `getMetric`, `toTimeSeries`, `toCsv`)

### Bug Fixes

- enforce `cacheMaxEntries` LRU eviction in `TtlCache` and detect `LOGIN_REQUIRED` / `BOT_CHALLENGE` conditions in `BaseClient`

# 1.0.0 (2026-04-14)

### Bug Fixes

- add semantic-release plugins to devDependencies, remove unused fast-xml-parser ([24763ff](https://github.com/sahiljani/screener-india/commit/24763ff8d28162f10b2dfddc1e03d7d0482c0201))

### Features

- add HTML/XML parser utilities for screener.in page structures ([2d16ea9](https://github.com/sahiljani/screener-india/commit/2d16ea9940ea7731cf6e65a4f181cab66c34e06f)), closes [ul#top-ratios](https://github.com/ul/issues/top-ratios) [section#analysis](https://github.com/section/issues/analysis) [section#documents](https://github.com/section/issues/documents) [section#peers](https://github.com/section/issues/peers)
- add internal utilities — cache, throttle, and retry ([fe4a576](https://github.com/sahiljani/screener-india/commit/fe4a576c93b26e93b191c20a391d01e996e61a22))
- define TypeScript interfaces for all public API contracts ([0e357e9](https://github.com/sahiljani/screener-india/commit/0e357e9b6ee1db8e3251e11d923e540366780e82))
- implement ScreenerClient with full screener.in API coverage ([971839f](https://github.com/sahiljani/screener-india/commit/971839fe1cbd64f5b9fd061c1b372fb3afd37026))
