const formatter = new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "long", year: "numeric" });

/** "2026-10-05" → "5 октября 2026" */
export function formatDate(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  return formatter.format(new Date(y, m - 1, d));
}

/** Сегодняшняя дата в формате YYYY-MM-DD (по локальному времени). */
export function todayIso(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** Проверяет, что строка — существующая дата формата YYYY-MM-DD. */
export function isValidIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  const date = new Date(y, m - 1, d);
  return date.getFullYear() === y && date.getMonth() === m - 1 && date.getDate() === d;
}

const dateTimeFormatter = new Intl.DateTimeFormat("ru-RU", {
  day: "numeric",
  month: "long",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

/** Разбирает дату-время от сервера. Если часового пояса нет (SQLite), считаем время UTC. */
export function parseServerDateTime(value: string): Date {
  const hasZone = /(Z|[+-]\d{2}:?\d{2})$/.test(value);
  return new Date(hasZone ? value : `${value}Z`);
}

/** "2026-12-06T10:05:00+00:00" → "6 декабря 2026 г., 13:05" (по локальному времени). */
export function formatDateTime(value: string): string {
  return dateTimeFormatter.format(parseServerDateTime(value));
}

/** Только дата из даты-времени: "6 декабря 2026 г." */
export function formatDateFromDateTime(value: string): string {
  return formatter.format(parseServerDateTime(value));
}
