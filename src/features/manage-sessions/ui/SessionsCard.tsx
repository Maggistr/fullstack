import { useState } from "react";
import { Alert, Box, Button, Chip, CircularProgress, Divider, List, ListItem, ListItemText, Skeleton, Stack } from "@mui/material";
import LogoutIcon from "@mui/icons-material/Logout";
import { UserSession, listSessions, revokeOtherSessions, revokeSession } from "@/entities/user";
import AsyncBoundary from "@/shared/ui/AsyncBoundary";
import ConfirmDialog from "@/shared/ui/ConfirmDialog";
import { formatDateTime } from "@/shared/lib/date";
import { useAsync } from "@/shared/lib/useAsync";

/** Список активных сессий: можно завершить любую, кроме текущей, или сразу все остальные. */
export default function SessionsCard() {
  const { state, reload } = useAsync<UserSession[]>(listSessions, []);
  const [pendingId, setPendingId] = useState<number | null>(null);
  const [confirmAll, setConfirmAll] = useState(false);
  const [bulkPending, setBulkPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const revokeOne = async (id: number) => {
    setPendingId(id);
    setError(null);
    try {
      await revokeSession(id);
      reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось завершить сессию");
    } finally {
      setPendingId(null);
    }
  };

  const revokeAll = async () => {
    setBulkPending(true);
    setError(null);
    try {
      await revokeOtherSessions();
      setConfirmAll(false);
      reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось завершить сессии");
    } finally {
      setBulkPending(false);
    }
  };

  return (
    <AsyncBoundary
      state={state}
      onRetry={reload}
      skeleton={<Skeleton variant="rounded" height={90} />}
    >
      {(sessions) => {
        const others = sessions.filter((s) => !s.current);
        return (
          <Stack spacing={1.5}>
            {error && <Alert severity="error">{error}</Alert>}
            <List disablePadding aria-label="Активные сессии">
              {sessions.map((s, index) => (
                <Box key={s.id}>
                  {index > 0 && <Divider component="li" />}
                  {/* на узком экране кнопка переносится под даты, а не наезжает на них */}
                  <ListItem disableGutters sx={{ flexWrap: "wrap", justifyContent: "space-between", columnGap: 2 }}>
                    <ListItemText
                      sx={{ flex: "1 1 220px" }}
                      primary={`Вход: ${formatDateTime(s.createdAt)}`}
                      secondary={`Действует до ${formatDateTime(s.expiresAt)}`}
                    />
                    {s.current ? (
                      <Chip label="Эта сессия" color="primary" size="small" />
                    ) : (
                      <Button
                        size="small"
                        color="error"
                        onClick={() => revokeOne(s.id)}
                        disabled={pendingId === s.id}
                        startIcon={pendingId === s.id ? <CircularProgress size={14} color="inherit" /> : <LogoutIcon fontSize="small" />}
                        aria-label={`Завершить сессию от ${formatDateTime(s.createdAt)}`}
                      >
                        Завершить
                      </Button>
                    )}
                  </ListItem>
                </Box>
              ))}
            </List>
            <Box>
              <Button
                variant="outlined"
                color="error"
                disabled={others.length === 0}
                onClick={() => setConfirmAll(true)}
                startIcon={<LogoutIcon />}
              >
                Выйти на всех других устройствах
              </Button>
            </Box>
            <ConfirmDialog
              open={confirmAll}
              title="Выйти на других устройствах?"
              text={`Будет завершено сессий: ${others.length}. На этом устройстве вы останетесь в системе.`}
              confirmLabel="Выйти"
              pending={bulkPending}
              onConfirm={revokeAll}
              onCancel={() => setConfirmAll(false)}
            />
          </Stack>
        );
      }}
    </AsyncBoundary>
  );
}
