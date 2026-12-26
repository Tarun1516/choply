// A date a cook typed by hand → ISO yyyy-mm-dd, or null when it is not a real day.
// Accepts 2026-03-09, 9/3/2026, 09-03-2026, 9.3.2026 (day first, as printed on
// Indian packs) and 03/2026, which means the last day of that month.

export function parseDateInput(text: string): string | null {
  const value = text.trim();
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(value);
  if (iso) return build(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  const dayFirst = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(value);
  if (dayFirst) return build(Number(dayFirst[3]), Number(dayFirst[2]), Number(dayFirst[1]));
  const monthYear = /^(\d{1,2})[/.-](\d{4})$/.exec(value);
  if (monthYear) {
    const month = Number(monthYear[1]);
    const year = Number(monthYear[2]);
    return build(year, month, new Date(Date.UTC(year, month, 0)).getUTCDate());
  }
  return null;
}

function build(year: number, month: number, day: number): string | null {
  if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCMonth() === month - 1 ? date.toISOString().slice(0, 10) : null;
}
