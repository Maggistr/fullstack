import { Avatar, Box, Paper, Skeleton, Stack, Typography } from "@mui/material";
import { ChangePasswordForm } from "@/features/change-password";
import { EditProfileForm } from "@/features/edit-profile";
import { SessionsCard } from "@/features/manage-sessions";
import { UserStats, UserStatsCards, getStats, useAuth } from "@/entities/user";
import AsyncBoundary from "@/shared/ui/AsyncBoundary";
import { formatDateFromDateTime } from "@/shared/lib/date";
import { useAsync } from "@/shared/lib/useAsync";

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Paper sx={{ p: { xs: 2, sm: 3 } }} component="section" aria-label={title}>
      <Typography variant="h6" component="h2" gutterBottom>
        {title}
      </Typography>
      {children}
    </Paper>
  );
}

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0].toUpperCase())
    .join("");

export default function ProfilePage() {
  const { user, updateUser } = useAuth();
  const stats = useAsync<UserStats>(getStats, []);

  if (!user) return null; // маршрут закрыт RequireAuth, сюда без пользователя не попасть

  return (
    <Stack spacing={3}>
      <Typography variant="h4" component="h1">
        Личный кабинет
      </Typography>

      <Paper sx={{ p: { xs: 2, sm: 3 } }}>
        <Stack direction="row" spacing={2} alignItems="center">
          <Avatar sx={{ width: 64, height: 64, bgcolor: "primary.main", fontSize: 24 }} aria-hidden>
            {initials(user.name)}
          </Avatar>
          <Box>
            <Typography variant="h5" component="p" data-testid="profile-name">
              {user.name}
            </Typography>
            <Typography color="text.secondary" data-testid="profile-email">
              {user.email}
            </Typography>
            <Typography color="text.secondary" variant="body2">
              В системе с {formatDateFromDateTime(user.createdAt)}
            </Typography>
          </Box>
        </Stack>
      </Paper>

      <Section title="Моя статистика">
        <AsyncBoundary state={stats.state} onRetry={stats.reload} skeleton={<Skeleton variant="rounded" height={110} />}>
          {(data) => <UserStatsCards stats={data} />}
        </AsyncBoundary>
      </Section>

      <Section title="Личные данные">
        <EditProfileForm user={user} onSaved={updateUser} />
      </Section>

      <Section title="Смена пароля">
        <ChangePasswordForm />
      </Section>

      <Section title="Активные сессии">
        <SessionsCard />
      </Section>
    </Stack>
  );
}
