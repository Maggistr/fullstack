import { FormEvent, useState } from "react";
import { Alert, Box, Button, CircularProgress, Collapse, Stack, TextField } from "@mui/material";
import { ApiError } from "@/shared/api/ApiError";
import { User, updateProfile, validateEmail, validateName } from "@/entities/user";
import type { ProfilePatch } from "@/entities/user";

interface EditProfileFormProps {
  user: User;
  onSaved: (user: User) => void;
}

type Field = "name" | "email" | "currentPassword";

export default function EditProfileForm({ user, onSaved }: EditProfileFormProps) {
  const [name, setName] = useState(user.name);
  const [email, setEmail] = useState(user.email);
  const [currentPassword, setCurrentPassword] = useState("");
  const [touched, setTouched] = useState<Set<Field>>(new Set());
  const [submitted, setSubmitted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  /** Ошибки, пришедшие с сервера: email занят, неверный пароль. */
  const [serverErrors, setServerErrors] = useState<Partial<Record<Field, string>>>({});

  const emailChanged = email.trim().toLowerCase() !== user.email;
  const nameChanged = name.trim() !== user.name;
  const changed = emailChanged || nameChanged;

  const errors: Partial<Record<Field, string>> = {
    name: validateName(name),
    email: validateEmail(email),
    currentPassword: emailChanged && !currentPassword ? "Введите текущий пароль, чтобы сменить email" : undefined,
  };
  const shown = (f: Field) => submitted || touched.has(f);
  const error = (f: Field) => (shown(f) ? errors[f] : undefined) ?? serverErrors[f];
  const touch = (f: Field) => setTouched((prev) => new Set(prev).add(f));
  const edit = (f: Field, set: (v: string) => void) => (value: string) => {
    set(value);
    setSaved(false);
    setServerErrors((prev) => ({ ...prev, [f]: undefined }));
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitted(true);
    setSubmitError(null);
    setSaved(false);
    if (!changed || errors.name || errors.email || errors.currentPassword) return;

    const patch: ProfilePatch = {};
    if (nameChanged) patch.name = name.trim();
    if (emailChanged) {
      patch.email = email.trim();
      patch.currentPassword = currentPassword;
    }

    setSaving(true);
    try {
      const updated = await updateProfile(patch);
      onSaved(updated);
      setName(updated.name);
      setEmail(updated.email);
      setCurrentPassword("");
      setSubmitted(false);
      setTouched(new Set());
      setSaved(true);
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) setServerErrors({ email: err.message });
      else if (err instanceof ApiError && err.status === 400) setServerErrors({ currentPassword: err.message });
      else setSubmitError(err instanceof Error ? err.message : "Не удалось сохранить изменения");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Box component="form" noValidate onSubmit={handleSubmit} aria-label="Личные данные">
      <Stack spacing={2}>
        <TextField
          label="Имя"
          autoComplete="name"
          value={name}
          onChange={(e) => edit("name", setName)(e.target.value)}
          onBlur={() => touch("name")}
          error={!!error("name")}
          helperText={error("name") || " "}
          disabled={saving}
          fullWidth
        />
        <TextField
          label="Email"
          type="email"
          autoComplete="email"
          value={email}
          onChange={(e) => edit("email", setEmail)(e.target.value)}
          onBlur={() => touch("email")}
          error={!!error("email")}
          helperText={error("email") || " "}
          disabled={saving}
          fullWidth
        />
        <Collapse in={emailChanged}>
          <TextField
            label="Текущий пароль"
            type="password"
            autoComplete="current-password"
            value={currentPassword}
            onChange={(e) => edit("currentPassword", setCurrentPassword)(e.target.value)}
            onBlur={() => touch("currentPassword")}
            error={!!error("currentPassword")}
            helperText={error("currentPassword") || "Для смены email нужно подтвердить пароль"}
            disabled={saving}
            fullWidth
          />
        </Collapse>
        <Collapse in={!!submitError} mountOnEnter unmountOnExit>
          <Alert severity="error">{submitError}</Alert>
        </Collapse>
        <Collapse in={saved} mountOnEnter unmountOnExit>
          <Alert severity="success">Изменения сохранены</Alert>
        </Collapse>
        <Box>
          <Button
            type="submit"
            variant="contained"
            disabled={saving || !changed}
            startIcon={saving ? <CircularProgress size={18} color="inherit" /> : undefined}
          >
            {saving ? "Сохранение…" : "Сохранить"}
          </Button>
        </Box>
      </Stack>
    </Box>
  );
}
