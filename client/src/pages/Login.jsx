import { useState } from 'react';
import { Alert, Box, Button, Paper, Stack, TextField, Typography } from '@mui/material';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth, HOME_FOR_ROLE } from '../auth';
import { errorText } from '../api';
import { APP_NAME, TAGLINE } from '../brand';

const DEMOS = ['customer@demo.test', 'owner@demo.test', 'rider@demo.test', 'admin@demo.test'];

export default function Login() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  // Set by the 401 handler in api.js: ?expired=1&next=/checkout
  const params = new URLSearchParams(location.search);
  const expired = params.get('expired') === '1';
  const rawNext = params.get('next') || '';
  // Only same-site paths: '/checkout' yes; '//evil.com' or 'https://…' no (open redirect).
  const next = rawNext.startsWith('/') && !rawNext.startsWith('//') ? rawNext : null;

  async function submit(e) {
    e.preventDefault();
    setError('');
    try {
      const user = await login(email, password);
      navigate(location.state?.from || next || HOME_FOR_ROLE[user.role], { replace: true });
    } catch (err) {
      setError(errorText(err));
    }
  }

  return (
    <Box sx={{ maxWidth: 420, mx: 'auto', mt: 4 }}>
      <Paper sx={{ p: 4 }}>
        <Box sx={{ textAlign: 'center', mb: 3 }}>
          <Typography variant="h4" component="div" sx={{ fontWeight: 700, color: 'primary.main' }}>{APP_NAME}</Typography>
          <Typography variant="subtitle1" color="text.secondary">{TAGLINE}</Typography>
        </Box>
        <Typography variant="h5" gutterBottom>Log in</Typography>
        <Stack component="form" spacing={2} onSubmit={submit}>
          {expired && !error && <Alert severity="info">Your session has expired. Please log in again.</Alert>}
          {error && <Alert severity="error">{error}</Alert>}
          <TextField label="Email" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus />
          <TextField label="Password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} required />
          <Button type="submit" variant="contained" size="large">Log in</Button>
          <Typography variant="body2">No account? <Link to="/register">Register</Link></Typography>
        </Stack>
        <Typography variant="caption" component="div" sx={{ mt: 3, color: 'text.secondary' }}>
          Demo logins (password Demo@123):
          {DEMOS.map((d) => (
            <Button key={d} size="small" onClick={() => { setEmail(d); setPassword('Demo@123'); }}>{d.split('@')[0]}</Button>
          ))}
        </Typography>
      </Paper>
    </Box>
  );
}
