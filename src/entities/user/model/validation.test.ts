import { describe, expect, it } from "vitest";
import { validateEmail, validateName, validateNewPassword } from "./validation";

describe("validateEmail", () => {
  it("принимает корректные адреса и отклоняет некорректные", () => {
    expect(validateEmail("name@example.com")).toBeUndefined();
    expect(validateEmail("  name@example.com  ")).toBeUndefined();
    expect(validateEmail("")).toBe("Введите email");
    expect(validateEmail("name@")).toMatch(/корректный email/);
    expect(validateEmail("a b@example.com")).toMatch(/корректный email/);
  });
});

describe("validateName", () => {
  it("проверяет длину после обрезки пробелов", () => {
    expect(validateName("Ан")).toBeUndefined();
    expect(validateName("   ")).toBe("Введите имя");
    expect(validateName(" А ")).toBe("Минимум 2 символа");
    expect(validateName("а".repeat(101))).toBe("Не длиннее 100 символов");
  });
});

describe("validateNewPassword", () => {
  it("требует от 8 до 128 символов", () => {
    expect(validateNewPassword("12345678")).toBeUndefined();
    expect(validateNewPassword("")).toBe("Придумайте пароль");
    expect(validateNewPassword("1234567")).toMatch(/минимум 8/);
    expect(validateNewPassword("a".repeat(129))).toMatch(/не длиннее 128/);
  });
});
