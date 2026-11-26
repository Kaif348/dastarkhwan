// Layout (top bar) + all routes. Each role sees its own menu links.
import { AppBar, Badge, Box, Button, Container, Toolbar, Typography } from '@mui/material';
import { useEffect } from 'react';
import { Link, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { APP_NAME, TAGLINE } from './brand';
import { useAuth, HOME_FOR_ROLE } from './auth';
import { useCart } from './cart';
import ProtectedRoute from './components/ProtectedRoute';
import Login from './pages/Login';
import Register from './pages/Register';
import Restaurants from './pages/Restaurants';
import RestaurantMenu from './pages/RestaurantMenu';
import Checkout from './pages/Checkout';
import MyOrders from './pages/MyOrders';
import OrderTracking from './pages/OrderTracking';
import OwnerDashboard from './pages/owner/OwnerDashboard';
import OwnerMenu from './pages/owner/OwnerMenu';
import RiderJobs from './pages/rider/RiderJobs';
import AdminDashboard from './pages/admin/AdminDashboard';
import AdminPromos from './pages/admin/AdminPromos';

const LINKS = {
  guest: [['Restaurants', '/restaurants']],
  customer: [['Restaurants', '/restaurants'], ['My orders', '/orders']],
  owner: [['Orders', '/owner'], ['Menu', '/owner/menu']],
  rider: [['My jobs', '/rider']],
  admin: [['Dashboard', '/admin'], ['Promos', '/admin/promos']],
};

function TopBar() {
  const { user, logout } = useAuth();
  const { count } = useCart();
  const navigate = useNavigate();
  return (
    <AppBar position="sticky" elevation={1}>
      <Toolbar sx={{ gap: 1 }}>
        <Typography variant="h6" component={Link} to="/" sx={{ color: 'inherit', textDecoration: 'none', mr: 2, fontWeight: 700 }}>
          {APP_NAME}
        </Typography>
        {LINKS[user?.role || 'guest'].map(([label, to]) => (
          <Button key={to} color="inherit" component={Link} to={to}>{label}</Button>
        ))}
        <Box sx={{ flexGrow: 1 }} />
        {user?.role === 'customer' && (
          <Button color="inherit" component={Link} to="/checkout">
            <Badge badgeContent={count} color="secondary">Cart</Badge>
          </Button>
        )}
        {user ? (
          <>
            <Typography variant="body2" sx={{ opacity: 0.85 }}>{user.email} ({user.role})</Typography>
            <Button color="inherit" onClick={() => { logout(); navigate('/login'); }}>Logout</Button>
          </>
        ) : (
          <>
            <Button color="inherit" component={Link} to="/login">Login</Button>
            <Button color="inherit" component={Link} to="/register">Register</Button>
          </>
        )}
      </Toolbar>
    </AppBar>
  );
}

// Browser tab title per page: "Checkout · Dastarkhwan". First matching prefix wins.
const PAGE_TITLES = [
  ['/login', 'Log in'], ['/register', 'Register'], ['/restaurants/', 'Menu'], ['/restaurants', 'Restaurants'],
  ['/checkout', 'Checkout'], ['/orders/', 'Order tracking'], ['/orders', 'My orders'],
  ['/owner/menu', 'Menu management'], ['/owner', 'Incoming orders'], ['/rider', 'My jobs'],
  ['/admin/promos', 'Promotions'], ['/admin', 'Admin dashboard'],
];

function usePageTitle() {
  const { pathname } = useLocation();
  useEffect(() => {
    const hit = PAGE_TITLES.find(([prefix]) => pathname.startsWith(prefix));
    document.title = hit ? `${hit[1]} · ${APP_NAME}` : `${APP_NAME}: ${TAGLINE}`;
  }, [pathname]);
}

function Home() {
  const { user } = useAuth();
  return <Navigate to={user ? HOME_FOR_ROLE[user.role] : '/restaurants'} replace />;
}

export default function App() {
  const only = (roles, el) => <ProtectedRoute roles={roles}>{el}</ProtectedRoute>;
  usePageTitle();
  return (
    <>
      <TopBar />
      <Container maxWidth="lg" sx={{ py: 3 }}>
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/login" element={<Login />} />
          <Route path="/register" element={<Register />} />
          <Route path="/restaurants" element={<Restaurants />} />
          <Route path="/restaurants/:id" element={<RestaurantMenu />} />
          <Route path="/checkout" element={only(['customer'], <Checkout />)} />
          <Route path="/orders" element={only(['customer'], <MyOrders />)} />
          <Route path="/orders/:id" element={only(['customer', 'owner', 'rider', 'admin'], <OrderTracking />)} />
          <Route path="/owner" element={only(['owner'], <OwnerDashboard />)} />
          <Route path="/owner/menu" element={only(['owner'], <OwnerMenu />)} />
          <Route path="/rider" element={only(['rider'], <RiderJobs />)} />
          <Route path="/admin" element={only(['admin'], <AdminDashboard />)} />
          <Route path="/admin/promos" element={only(['admin'], <AdminPromos />)} />
          <Route path="*" element={<Typography>Page not found.</Typography>} />
        </Routes>
      </Container>
    </>
  );
}
