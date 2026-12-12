import { NavLink, Outlet, useLocation } from "react-router-dom";
import AccountCircleOutlinedIcon from "@mui/icons-material/AccountCircleOutlined";
import { AppBar, Box, Button, Container, Fade, Toolbar, Typography } from "@mui/material";
import { LogoutButton } from "@/features/logout";
import { useAuth } from "@/entities/user";

const NAV_ITEMS = [
  { to: "/", label: "Собрания", end: true },
  { to: "/new", label: "Новое собрание", end: false },
  { to: "/tasks", label: "Задачи", end: false },
];

export default function AppLayout() {
  const { pathname } = useLocation();
  const { user } = useAuth();

  return (
    <Box>
      <AppBar position="static">
        <Toolbar sx={{ flexWrap: "wrap", gap: 1 }}>
          <Typography variant="h6" sx={{ flexGrow: 1 }}>
            Протоколы собраний
          </Typography>
          {NAV_ITEMS.map((item) => (
            <Button
              key={item.to}
              color="inherit"
              component={NavLink}
              to={item.to}
              end={item.end}
              sx={{
                borderBottom: "2px solid transparent",
                borderRadius: 0,
                transition: "border-color .2s",
                "&.active": { borderBottomColor: "currentColor" },
              }}
            >
              {item.label}
            </Button>
          ))}
          <Button
            color="inherit"
            component={NavLink}
            to="/profile"
            startIcon={<AccountCircleOutlinedIcon />}
            title="Личный кабинет"
            data-testid="current-user"
            sx={{
              ml: 1,
              borderBottom: "2px solid transparent",
              borderRadius: 0,
              transition: "border-color .2s",
              "&.active": { borderBottomColor: "currentColor" },
            }}
          >
            {user?.name}
          </Button>
          <LogoutButton />
        </Toolbar>
      </AppBar>
      <Container sx={{ py: 3 }} maxWidth="md">
        {/* Плавное появление содержимого при переходе между экранами */}
        <Fade key={pathname} in appear timeout={300}>
          <div>
            <Outlet />
          </div>
        </Fade>
      </Container>
    </Box>
  );
}
