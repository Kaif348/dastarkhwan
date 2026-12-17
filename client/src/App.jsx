// Layout (top bar, mobile drawer, footer) + all routes. Each role sees its own menu links.
import { useEffect, useState } from 'react';
import { AppBar, Avatar, Badge, Box, Button, Container, Divider, Drawer, IconButton, List, ListItemButton,
         ListItemText, Menu, MenuItem, Toolbar, Typography } from '@mui/material';
import MenuRounded from '@mui/icons-material/MenuRounded';
import ShoppingBagOutlined from '@mui/icons-material/ShoppingBagOutlined';
import ExploreOffRounded from '@mui/icons-material/ExploreOffRounded';
import { Link, NavLink, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { APP_NAME, TAGLINE } from './brand';
import { useAuth, HOME_FOR_ROLE } from './auth';
import { useCart } from './cart';
import Logo from './components/Logo';
import { EmptyState } from './components/ui';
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
const ROLE_LABEL = { customer: 'Customer', owner: 'Restaurant owner', rider: 'Rider', admin: 'Admin' };

function TopBar() {
  const { user, logout } = useAuth();
  const { count } = useCart();
  const navigate = useNavigate();
  const [drawer, setDrawer] = useState(false);
  const [menuEl, setMenuEl] = useState(null);
  const links = LINKS[user?.role || 'guest'];
  const doLogout = () => { setMenuEl(null); setDrawer(false); logout(); navigate('/login'); };

  return (
    <AppBar position="sticky">
      <Container maxWidth="lg" disableGutters>
        <Toolbar sx={{ gap: 1, minHeight: { xs: 60, sm: 68 } }}>
          <IconButton edge="start" sx={{ display: { md: 'none' } }} onClick={() => setDrawer(true)} aria-label="open menu">
            <MenuRounded />
          </IconButton>
          <Logo to={user ? HOME_FOR_ROLE[user.role] : '/restaurants'} />

          {/* desktop links */}
          <Box sx={{ display: { xs: 'none', md: 'flex' }, gap: 0.5, ml: 4 }}>
            {links.map(([label, to]) => (
              <Button key={to} component={NavLink} to={to} end color="inherit"
                sx={{ color: 'text.secondary', '&.active': { color: 'primary.main', bgcolor: 'rgba(194,73,29,.08)' } }}>
                {label}
              </Button>
            ))}
          </Box>
          <Box sx={{ flexGrow: 1 }} />

          {user?.role === 'customer' && (
            <IconButton component={Link} to="/checkout" aria-label={`Cart, ${count} items`} color="primary">
              <Badge badgeContent={count} color="primary"><ShoppingBagOutlined /></Badge>
            </IconButton>
          )}
          {user ? (
            <>
              <Button onClick={(e) => setMenuEl(e.currentTarget)} color="inherit" sx={{ gap: 1, pl: 1 }}>
                <Avatar sx={{ width: 32, height: 32, bgcolor: 'secondary.main', color: 'text.primary', fontSize: 15, fontWeight: 700 }}>
                  {user.email[0].toUpperCase()}
                </Avatar>
                <Box sx={{ display: { xs: 'none', sm: 'block' }, textAlign: 'left', lineHeight: 1.1 }}>
                  <Typography variant="body2" sx={{ fontWeight: 600 }}>{user.email}</Typography>
                  <Typography variant="caption" color="textSecondary">{ROLE_LABEL[user.role]}</Typography>
                </Box>
              </Button>
              <Menu anchorEl={menuEl} open={Boolean(menuEl)} onClose={() => setMenuEl(null)}>
                <MenuItem onClick={doLogout}>Logout</MenuItem>
              </Menu>
            </>
          ) : (
            <Box sx={{ display: 'flex', gap: 1 }}>
              <Button component={Link} to="/login" color="inherit">Login</Button>
              <Button component={Link} to="/register" variant="contained" sx={{ display: { xs: 'none', sm: 'inline-flex' } }}>Register</Button>
            </Box>
          )}
        </Toolbar>
      </Container>

      {/* mobile drawer */}
      <Drawer open={drawer} onClose={() => setDrawer(false)}>
        <Box sx={{ width: 270, p: 2 }}>
          <Logo />
          <Typography variant="body2" color="textSecondary" sx={{ mt: 1 }}>{TAGLINE}</Typography>
          <Divider sx={{ my: 2 }} />
          <List>
            {links.map(([label, to]) => (
              <ListItemButton key={to} component={NavLink} to={to} end onClick={() => setDrawer(false)}
                sx={{ borderRadius: '10px', '&.active': { bgcolor: 'rgba(194,73,29,.1)', color: 'primary.main' } }}>
                <ListItemText primary={label} />
              </ListItemButton>
            ))}
            {user && <ListItemButton onClick={doLogout} sx={{ borderRadius: '10px' }}><ListItemText primary="Logout" /></ListItemButton>}
            {!user && [['Log in', '/login'], ['Register', '/register']].map(([label, to]) => (
              <ListItemButton key={to} component={NavLink} to={to} onClick={() => setDrawer(false)} sx={{ borderRadius: '10px' }}>
                <ListItemText primary={label} />
              </ListItemButton>
            ))}
          </List>
        </Box>
      </Drawer>
    </AppBar>
  );
}

function Footer() {
  return (
    <Box component="footer" sx={{ borderTop: 1, borderColor: 'divider', mt: 6, py: 3 }}>
      <Container maxWidth="lg" sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, justifyContent: 'space-between' }}>
        <Typography variant="body2" color="textSecondary">
          <b>{APP_NAME}</b> · {TAGLINE}
        </Typography>{' '}
        <Typography variant="body2" color="textSecondary">Islamabad &amp; Rawalpindi · demo with synthetic data</Typography>
        <Typography variant="caption" color="textSecondary" sx={{ width: '100%' }}>
          Food photos by Wikimedia Commons contributors (CC0 and CC BY). <a href="/photo-credits.html">Photo credits</a>
        </Typography>
      </Container>
    </Box>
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
    window.scrollTo(0, 0);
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
    <Box sx={{ minHeight: '100vh', display: 'flex', flexDirection: 'column' }}>
      <TopBar />
      <Container maxWidth="lg" sx={{ py: { xs: 2.5, sm: 4 }, flex: 1 }}>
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
          <Route path="*" element={<EmptyState icon={ExploreOffRounded} title="Page not found" text="That page doesn't exist." actionLabel="Browse restaurants" actionTo="/restaurants" />} />
        </Routes>
      </Container>
      <Footer />
    </Box>
  );
}
