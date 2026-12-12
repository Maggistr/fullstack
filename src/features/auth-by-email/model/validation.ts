import type { FormErrors } from "@/shared/lib/validation";
import { MIN_PASSWORD_LENGTH, validateEmail, validateName, validateNewPassword } from "@/entities/user";

export interface LoginFormValues {
  email: string;
  password: string;
}

export interface RegisterFormValues extends LoginFormValues {
  name: string;
  passwordRepeat: string;
}

export { MIN_PASSWORD_LENGTH };

export function validateLoginForm(values: LoginFormValues): FormErrors<LoginFormValues> {
  const errors: FormErrors<LoginFormValues> = {};
  const email = validateEmail(values.email);
  if (email) errors.email = email;
  if (!values.password) errors.password = "Введите пароль";
  return errors;
}

export function validateRegisterForm(values: RegisterFormValues): FormErrors<RegisterFormValues> {
  const errors: FormErrors<RegisterFormValues> = {};

  const name = validateName(values.name);
  if (name) errors.name = name;

  const email = validateEmail(values.email);
  if (email) errors.email = email;

  const password = validateNewPassword(values.password);
  if (password) errors.password = password;

  if (!values.passwordRepeat) errors.passwordRepeat = "Повторите пароль";
  else if (values.passwordRepeat !== values.password) errors.passwordRepeat = "Пароли не совпадают";

  return errors;
}
