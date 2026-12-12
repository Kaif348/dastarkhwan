// Login: split screen. Left = brand panel with the tagline, right = the form
// and one-click demo logins (one per role).
import { useState } from 'react';
import { Alert, Box, Button, Divider, Paper, Stack, TextField, Typography } from '@mui/material';
import ShoppingBagOutlined from '@mui/icons-material/ShoppingBagOutlined';
import StorefrontRounded from '@mui/icons-material/StorefrontRounded';
import DeliveryDiningRounded from '@mui/icons-material/DeliveryDiningRounded';
import InsightsRounded from '@mui/icons-material/InsightsRounded';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth, HOME_FOR_ROLE } from '../auth';
import { errorText } from '../api';
import { APP_NAME, TAGLINE } from '../brand';
import { LogoMark } from '../components/Logo';
import FoodPhoto from '../components/FoodPhoto';

const DEMOS = [
  ['customer@demo.test', 'Customer', ShoppingBagOutlined],
  ['owner@demo.test', 'Owner', StorefrontRounded],
  ['rider@demo.test', 'Rider', DeliveryDiningRounded],
  ['admin@demo.test', 'Admin', InsightsRounded],
];

export function BrandPanel() {
  return (
    <Box sx={{
      position: 'relative', overflow: 'hidden', color: '#fff', p: { xs: 3, md: 6 }, minHeight: { md: 560 },
      display: 'flex', flexDirection: 'column', justifyContent: 'space-between',
      bgcolor: 'primary.dark',
    }}>
      {/* photo, darkened so the white text stays readable */}
      <FoodPhoto photo="karahi" size="cover" alt="" eager sx={{ position: 'absolute', inset: 0 }} />
      <Box sx={{ position: 'absolute', inset: 0, bgcolor: 'rgba(58,22,8,.68)' }} />
      <Box sx={{ position: 'relative', display: 'flex', alignItems: 'center', gap: 1.5 }}>
        <Box sx={{ bgcolor: '#fff', borderRadius: '15px', p: 0.5, display: 'flex' }}><LogoMark size={40} /></Box>
        <Typography sx={{ fontFamily: '"Poppins", sans-serif', fontWeight: 700, fontSize: 24 }}>{APP_NAME}</Typography>
      </Box>
      {/* on phones only the name + tagline, so the form is visible without scrolling far */}
      <Box sx={{ position: 'relative', mt: { xs: 2.5, md: 0 } }}>
        <Typography variant="h1" sx={{ fontSize: { xs: '1.7rem', md: '2.6rem' } }}>{TAGLINE}</Typography>
        <Typography sx={{ mt: 2, opacity: 0.9, maxWidth: 380, display: { xs: 'none', md: 'block' } }}>
          Biryani, karahi and everything in between from 200 kitchens across Islamabad and Rawalpindi,
          with delivery times predicted by machine learning.
        </Typography>
      </Box>
      <Box sx={{ position: 'relative', display: { xs: 'none', md: 'flex' }, gap: 1.25 }}>
        {['biryani', 'seekh-kebab', 'margherita', 'shawarma', 'cappuccino'].map((p) => (
          <FoodPhoto key={p} photo={p} eager sx={{ width: 60, height: 60, borderRadius: '50%', border: '2px solid rgba(255,255,255,.85)' }} />
        ))}
      </Box>
    </Box>
  );
}

export default function Login() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  // Set by the 401 handler in api.js: ?expired=1&next=/checkout
  const params = new URLSearchParams(location.search);
  const expired = params.get('expired') === '1';
  const rawNext = params.get('next') || '';
  // Only same-site paths: '/checkout' yes; '//evil.com' or 'https://…' no (open redirect).
  const next = rawNext.startsWith('/') && !rawNext.startsWith('//') ? rawNext : null;

  async function doLogin(em, pw) {
    setError(''); setBusy(true);
    try {
      const user = await login(em, pw);
      navigate(location.state?.from || next || HOME_FOR_ROLE[user.role], { replace: true });
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }
  const submit = (e) => { e.preventDefault(); doLogin(email, password); };

  return (
    <Paper sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0, 1fr)', md: '1.05fr 1fr' }, overflow: 'hidden', maxWidth: 1040, mx: 'auto' }}>
      <BrandPanel />
      <Box sx={{ p: { xs: 3, sm: 6 }, display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
        <Typography variant="h4" component="h1">Log in</Typography>
        <Typography color="textSecondary" sx={{ mb: 3 }}>Welcome back. Hungry?</Typography>
        <Stack component="form" spacing={2} onSubmit={submit}>
          {expired && !error && <Alert severity="info">Your session has expired. Please log in again.</Alert>}
          {error && <Alert severity="error">{error}</Alert>}
          <TextField label="Email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus />
          <TextField label="Password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} required />
          <Button type="submit" variant="contained" size="large" disabled={busy}>{busy ? 'Logging in…' : 'Log in'}</Button>
        </Stack>
        <Typography variant="body2" sx={{ mt: 2 }}>No account? <Link to="/register">Create one</Link></Typography>

        <Divider sx={{ my: 3 }}><Typography variant="caption" color="textSecondary">Demo logins · one click (password Demo@123)</Typography></Divider>
        <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 1.5 }}>
          {DEMOS.map(([em, label, Icon]) => (
            <Button key={em} variant="outlined" disabled={busy} onClick={() => doLogin(em, 'Demo@123')}
              sx={{ justifyContent: 'flex-start', gap: 1, py: 1.2, borderColor: 'divider', color: 'text.primary' }}>
              <Icon fontSize="small" color="primary" aria-hidden /> {label}
            </Button>
          ))}
        </Box>
      </Box>
    </Paper>
  );
}
