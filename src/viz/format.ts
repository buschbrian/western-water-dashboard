export function formatAcreFeet(value: number | null): string {
  return value === null || !Number.isFinite(value)
    ? "—" : Math.round(value).toLocaleString("en-US");
}

export function formatPercent(value: number | null): string {
  return value === null || !Number.isFinite(value) ? "—" : `${value.toFixed(1)}%`;
}

/**
 * A change as a share of the water stored at the earlier reading, in words:
 * "1.3% more water than on Nov 19, 2026". A bare "+1.3%" beside a percent
 * full reads as points of full. Null where there is no share to give, which
 * includes an earlier or current storage of zero or less.
 */
export function relativeWaterChange(
  percent: number | null, amount: number | null, current: number | null,
  since: string | null | undefined
): string | null {
  if (percent === null || !Number.isFinite(percent) || amount === null ||
      current === null || !(current > 0) || !(current - amount > 0)) {
    return null;
  }
  const than = since ? `on ${formatDate(since)}` : "at the earlier reading";
  if (percent !== 0) {
    return `${formatPercent(Math.abs(percent))} ${percent > 0 ? "more" : "less"} water than ${than}`;
  }
  if (Math.round(amount) === 0) return `the same amount of water as ${than}`;
  return `less than 0.1% ${amount > 0 ? "more" : "less"} water than ${than}`;
}

export function formatDate(value: string): string {
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString("en-US", {
    year: "numeric", month: "short", day: "numeric", timeZone: "UTC"
  });
}

/** The same date without its year, for a label beside dated text: "Oct 26". */
export function formatShortDate(value: string): string {
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString("en-US", {
    month: "short", day: "numeric", timeZone: "UTC"
  });
}

/**
 * A drainage area's name with the states its water reaches after it.
 *
 * The model keeps the name and the states apart on purpose; this is the one
 * place they are put together, so a name never reaches a sort, a search or a
 * roster match with a parenthetical stuck to it. An area with no states left
 * after the foreign tags go -- nine of the subbasins hold no United States
 * ground at all -- reads as its bare name rather than as an empty bracket.
 */
export function drainageLabel(
  name: string,
  states?: readonly string[]
): string {
  return states?.length ? `${name} (${states.join(", ")})` : name;
}
