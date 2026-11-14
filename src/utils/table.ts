import type { FinancialTable, TableRow, TimeSeriesPoint } from "../types.js";
import { parseIndianNumber } from "./numbers.js";

/**
 * Find a row in a FinancialTable by matching the first column (case-insensitive substring).
 */
export function getMetric(
  table: FinancialTable | undefined,
  metricName: string,
): TableRow | undefined {
  if (!table || table.rows.length === 0) return undefined;
  const labelKey = table.headers[0] ?? Object.keys(table.rows[0])[0];
  if (!labelKey) return undefined;
  const needle = metricName.toLowerCase().trim();

  const exact = table.rows.find((row) => (row[labelKey] ?? "").toLowerCase().trim() === needle);
  if (exact) return exact;

  return table.rows.find((row) => (row[labelKey] ?? "").toLowerCase().includes(needle));
}

/**
 * Extract a numeric time series for a given metric row across period columns.
 */
export function toTimeSeries(
  table: FinancialTable | undefined,
  metricName: string,
): TimeSeriesPoint[] {
  if (!table) return [];
  const row = getMetric(table, metricName);
  if (!row) return [];

  const periodHeaders = table.headers.slice(1);
  return periodHeaders.map((period) => {
    const raw = row[period] ?? "";
    const parsed = parseIndianNumber(raw);
    return {
      period,
      value: parsed?.value ?? null,
      raw,
    };
  });
}

/**
 * Convert a FinancialTable to an RFC 4180 CSV string.
 */
export function toCsv(table: FinancialTable): string {
  const escape = (val: string) => {
    if (/[",\n\r]/.test(val)) {
      return `"${val.replace(/"/g, '""')}"`;
    }
    return val;
  };

  const lines: string[] = [table.headers.map(escape).join(",")];
  for (const row of table.rows) {
    const cells = table.headers.map((h, i) => escape(row[h] ?? row[`col_${i}`] ?? ""));
    lines.push(cells.join(","));
  }
  return lines.join("\n");
}
