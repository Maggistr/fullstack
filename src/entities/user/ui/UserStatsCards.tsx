import { Box, Paper, Typography } from "@mui/material";
import { formatDate } from "@/shared/lib/date";
import type { UserStats } from "../model/types";

interface StatProps {
  label: string;
  value: string | number;
  /** Подсветить значение красным (например, просроченные задачи). */
  danger?: boolean;
}

function Stat({ label, value, danger }: StatProps) {
  return (
    <Paper variant="outlined" sx={{ p: 2 }}>
      <Typography variant="h4" component="div" color={danger ? "error" : "text.primary"} data-testid={`stat-${label}`}>
        {value}
      </Typography>
      <Typography color="text.secondary" variant="body2">
        {label}
      </Typography>
    </Paper>
  );
}

/** Сводка по собраниям и задачам пользователя. */
export default function UserStatsCards({ stats }: { stats: UserStats }) {
  return (
    <Box sx={{ display: "grid", gap: 1.5, gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))" }}>
      <Stat label="Собрания" value={stats.meetings} />
      <Stat label="Задач всего" value={stats.tasksTotal} />
      <Stat label="В работе" value={stats.tasksByStatus.inProgress} />
      <Stat label="Готово" value={stats.tasksByStatus.done} />
      <Stat label="Отложено" value={stats.tasksByStatus.postponed} />
      <Stat label="Просрочено" value={stats.tasksOverdue} danger={stats.tasksOverdue > 0} />
      <Stat label="Ближайший дедлайн" value={stats.nextDeadline ? formatDate(stats.nextDeadline) : "нет"} />
    </Box>
  );
}
