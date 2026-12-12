/** Общие правила проверки данных пользователя: используются при регистрации, входе и в личном кабинете. */
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
export const MIN_PASSWORD_LENGTH = 8;
export const MAX_PASSWORD_LENGTH = 128;

export function validateEmail(value: string): string | undefined {
  const email = value.trim();
  if (!email) return "Введите email";
  if (email.length > 254 || !EMAIL_RE.test(email)) return "Введите корректный email, например name@example.com";
  return undefined;
}

export function validateName(value: string): string | undefined {
  const name = value.trim();
  if (!name) return "Введите имя";
  if (name.length < 2) return "Минимум 2 символа";
  if (name.length > 100) return "Не длиннее 100 символов";
  return undefined;
}

/** Проверка нового пароля (при регистрации и смене пароля). */
export function validateNewPassword(value: string): string | undefined {
  if (!value) return "Придумайте пароль";
  if (value.length < MIN_PASSWORD_LENGTH) return `Пароль должен содержать минимум ${MIN_PASSWORD_LENGTH} символов`;
  if (value.length > MAX_PASSWORD_LENGTH) return `Пароль не длиннее ${MAX_PASSWORD_LENGTH} символов`;
  return undefined;
}
