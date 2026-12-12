import { describe, expect, it } from "vitest";
import { formatDateFromDateTime, parseServerDateTime } from "./date";

describe("parseServerDateTime", () => {
  it("время без часового пояса (SQLite) считает UTC", () => {
    expect(parseServerDateTime("2026-12-06T10:05:00").toISOString()).toBe("2026-12-06T10:05:00.000Z");
  });

  it("учитывает явный часовой пояс", () => {
    expect(parseServerDateTime("2026-12-06T10:05:00+00:00").toISOString()).toBe("2026-12-06T10:05:00.000Z");
    expect(parseServerDateTime("2026-12-06T13:05:00+03:00").toISOString()).toBe("2026-12-06T10:05:00.000Z");
    expect(parseServerDateTime("2026-12-06T10:05:00Z").toISOString()).toBe("2026-12-06T10:05:00.000Z");
  });
});

describe("formatDateFromDateTime", () => {
  it("форматирует дату по-русски", () => {
    expect(formatDateFromDateTime("2026-11-01T12:00:00Z")).toMatch(/1 ноября 2026/);
  });
});
