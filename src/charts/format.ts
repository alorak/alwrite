// Number formats of spreadsheets, as far as charts use them: "0.0%", "#,##0 \"TL\"", "dd.mm.yyyy".

const DAY = 86400000;
/** Day 0 of a spreadsheet, which wrongly counts 29 February 1900. */
const START = Date.UTC(1899, 11, 30);

export function formatNumber(value: number, code: string | null, locale: string): string {
  if (!Number.isFinite(value)) return "";
  const sections = (code || "General").split(/;(?=(?:[^"]*"[^"]*")*[^"]*$)/);
  let section = value < 0 && sections[1] ? sections[1] : value === 0 && sections[2] !== undefined ? sections[2] : sections[0]!;
  let amount = value < 0 && sections[1] ? -value : value;
  section = section.replace(/\[\$([^\]-]*)[^\]]*\]/g, '"$1"').replace(/\[[^\]]*\]/g, "").replace(/_.|\*./g, "");
  // What is in quotes or behind a backslash is text, not a pattern.
  const texts: string[] = [];
  const pattern = section.replace(/"([^"]*)"|\\(.)/g, (_, quoted: string | undefined, one: string | undefined) => `\u0001${String.fromCharCode(0xe000 + texts.push(quoted ?? one ?? "") - 1)}`);
  const back = (text: string) => text.replace(/\u0001(.)/g, (_, mark: string) => texts[mark.charCodeAt(0) - 0xe000] ?? "");

  if (/general/i.test(pattern)) return back(pattern.replace(/general/i, new Intl.NumberFormat(locale, { maximumSignificantDigits: 10, useGrouping: false }).format(amount)));
  if (/@/.test(pattern)) return back(pattern.replace("@", String(value)));
  if (/[dyhs]|m/i.test(pattern)) return back(formatDate(value, pattern, locale));
  const digits = /[#0?](?:[#0?,.]*[#0?])?(,*)/.exec(pattern);
  if (!digits) return back(pattern);
  if (pattern.includes("%")) amount *= 100;
  amount /= 1000 ** digits[1]!.length;
  const [whole = "", part = ""] = digits[0].split(".");
  if (/E[+-]?0+/i.test(pattern)) return back(pattern.replace(/[#0?.,]+E[+-]?0+/i, amount.toExponential(part.replace(/[^#0?]/g, "").length).toUpperCase()));
  const shown = new Intl.NumberFormat(locale, {
    minimumIntegerDigits: Math.min(20, Math.max(1, whole.replace(/[^0]/g, "").length)), minimumFractionDigits: Math.min(20, part.replace(/[^0]/g, "").length),
    maximumFractionDigits: Math.min(20, part.replace(/[^#0?]/g, "").length), useGrouping: whole.replace(/,+$/, "").includes(","),
  }).format(amount);
  return back(pattern.slice(0, digits.index) + shown + pattern.slice(digits.index + digits[0].length));
}

function formatDate(value: number, pattern: string, locale: string): string {
  const date = new Date(START + Math.round(value * DAY));
  const say = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(locale, { ...options, timeZone: "UTC" }).format(date);
  const two = (amount: number, mask: string) => String(amount).padStart(mask.length > 1 ? 2 : 1, "0");
  const half = /am\/pm|a\/p/i.test(pattern);
  let afterHour = false;
  return pattern.replace(/am\/pm|a\/p|y+|m+|d+|h+|s+/gi, (mask, at: number) => {
    const kind = mask[0]!.toLowerCase();
    // "m" next to hours or seconds means minutes.
    const minutes = kind === "m" && (afterHour || /^[^a-z]*s/i.test(pattern.slice(at + mask.length)));
    if (/[ymdhs]/.test(kind) && !mask.includes("/")) afterHour = kind === "h";
    if (mask.includes("/")) return date.getUTCHours() < 12 ? "AM" : "PM";
    if (minutes) return two(date.getUTCMinutes(), mask);
    if (kind === "y") return mask.length > 2 ? String(date.getUTCFullYear()) : two(date.getUTCFullYear() % 100, "yy");
    if (kind === "m") return mask.length > 2 ? say({ month: mask.length === 3 ? "short" : mask.length === 5 ? "narrow" : "long" }) : two(date.getUTCMonth() + 1, mask);
    if (kind === "d") return mask.length > 2 ? say({ weekday: mask.length === 3 ? "short" : "long" }) : two(date.getUTCDate(), mask);
    if (kind === "h") return two(half ? date.getUTCHours() % 12 || 12 : date.getUTCHours(), mask);
    return two(date.getUTCSeconds(), mask);
  });
}
