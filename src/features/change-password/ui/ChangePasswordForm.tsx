import { FormEvent, useState } from "react";
import { Alert, Box, Button, CircularProgress, Collapse, Stack, TextField } from "@mui/material";
import { ApiError } from "@/shared/api/ApiError";
import { MIN_PASSWORD_LENGTH, changePassword, validateNewPassword } from "@/entities/user";

type Field = "current" | "next" | "repeat";

export default function ChangePasswordForm() {
  const [values, setValues] = useState<Record<Field, string>>({ current: "", next: "", repeat: "" });
  const [touched, setTouched] = useState<Set<Field>>(new Set());
  const [submitted, setSubmitted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [serverErrors, setServerErrors] = useState<Partial<Record<Field, string>>>({});

  const errors: Partial<Record<Field, string>> = {
    current: values.current ? undefined : "Введите текущий пароль",
    next:
      validateNewPassword(values.next) ??
      (values.next && values.next === values.current ? "Новый пароль должен отличаться от текущего" : undefined),
    repeat: !values.repeat ? "Повторите новый пароль" : values.repeat !== values.next ? "Пароли не совпадают" : undefined,
  };
  const error = (f: Field) => ((submitted || touched.has(f) ? errors[f] : undefined) ?? serverErrors[f]);
  const touch = (f: Field) => setTouched((prev) => new Set(prev).add(f));
  const setField = (f: Field, value: string) => {
    setValues((prev) => ({ ...prev, [f]: value }));
    setDone(false);
    setServerErrors((prev) => ({ ...prev, [f]: undefined }));
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitted(true);
    setSubmitError(null);
    setDone(false);
    if (errors.current || errors.next || errors.repeat) return;

    setSaving(true);
    try {
      await changePassword({ currentPassword: values.current, newPassword: values.next });
      setValues({ current: "", next: "", repeat: "" });
      setTouched(new Set());
      setSubmitted(false);
      setDone(true);
    } catch (err) {
      if (err instanceof ApiError && err.status === 400) {
        // Сервер различает «неверный текущий» и «новый совпадает с текущим»
        setServerErrors(err.message.includes("текущий пароль") && !err.message.includes("отличаться") ? { current: err.message } : { next: err.message });
      } else setSubmitError(err instanceof Error ? err.message : "Не удалось сменить пароль");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Box component="form" noValidate onSubmit={handleSubmit} aria-label="Смена пароля">
      <Stack spacing={2}>
        <TextField
          label="Текущий пароль"
          type="password"
          autoComplete="current-password"
          value={values.current}
          onChange={(e) => setField("current", e.target.value)}
          onBlur={() => touch("current")}
          error={!!error("current")}
          helperText={error("current") || " "}
          disabled={saving}
          fullWidth
        />
        <TextField
          label="Новый пароль"
          type="password"
          autoComplete="new-password"
          value={values.next}
          onChange={(e) => setField("next", e.target.value)}
          onBlur={() => touch("next")}
          error={!!error("next")}
          helperText={error("next") || `Минимум ${MIN_PASSWORD_LENGTH} символов`}
          disabled={saving}
          fullWidth
        />
        <TextField
          label="Повторите новый пароль"
          type="password"
          autoComplete="new-password"
          value={values.repeat}
          onChange={(e) => setField("repeat", e.target.value)}
          onBlur={() => touch("repeat")}
          error={!!error("repeat")}
          helperText={error("repeat") || " "}
          disabled={saving}
          fullWidth
        />
        <Collapse in={!!submitError} mountOnEnter unmountOnExit>
          <Alert severity="error">{submitError}</Alert>
        </Collapse>
        <Collapse in={done} mountOnEnter unmountOnExit>
          <Alert severity="success">Пароль изменён. На остальных устройствах выполнен выход из аккаунта.</Alert>
        </Collapse>
        <Box>
          <Button
            type="submit"
            variant="contained"
            disabled={saving}
            startIcon={saving ? <CircularProgress size={18} color="inherit" /> : undefined}
          >
            {saving ? "Сохранение…" : "Сменить пароль"}
          </Button>
        </Box>
      </Stack>
    </Box>
  );
}
