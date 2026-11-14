import type { NumericTopRatio, ParsedNumber, TopRatio } from "../types.js";

/**
 * Parse an Indian-formatted financial string (e.g. "₹ 19,00,000 Cr.", "18.5%", "-42.10")
 * into a numeric value and optional unit. Returns null if no valid number is found.
 */
export function parseIndianNumber(raw: string): ParsedNumber | null {
  const trimmed = raw.replace(/\s+/g, " ").trim();
  if (!trimmed || trimmed === "-" || trimmed === "NA" || trimmed === "N/A") {
    return null;
  }

  const match = trimmed.match(/([-+]?\d[\d,]*\.?\d*)/);
  if (!match) return null;

  const num = Number(match[1].replace(/,/g, ""));
  if (!Number.isFinite(num)) return null;

  let unit: string | undefined;
  if (trimmed.includes("%")) {
    unit = "%";
  } else if (/\bCr\.?\b/i.test(trimmed)) {
    unit = "Cr";
  } else if (trimmed.includes("₹")) {
    unit = "INR";
  }

  return { value: num, unit, raw: trimmed };
}

/**
 * Enrich TopRatio[] entries with parsed numericValue and unit fields.
 */
export function enrichTopRatios(ratios: TopRatio[]): NumericTopRatio[] {
  return ratios.map((r) => {
    const parsed = parseIndianNumber(r.value);
    return {
      ...r,
      numericValue: parsed?.value ?? null,
      unit: parsed?.unit,
    };
  });
}
