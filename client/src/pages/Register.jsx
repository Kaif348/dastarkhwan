// Customer registration (same split layout as the login page).
import { useEffect, useState } from 'react';
import { Alert, Box, Button, MenuItem, Paper, Stack, TextField, Typography } from '@mui/material';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth';
import api, { errorText } from '../api';
import { BrandPanel } from './Login';

export default function Register() {
  const { register } = useAuth();
  const navigate = useNavigate();
  const [areas, setAreas] = useState([]);
  const [form, setForm] = useState({ full_name: '', email: '', phone: '', password: '', line1: '', area: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => { api.get('/restaurants/filters').then((r) => setAreas(r.data.areas)).catch(() => {}); }, []);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  async function submit(e) {
    e.preventDefault();
    setError(''); setBusy(true);
    try {
      const { line1, area, ...rest } = form;
      await register({ ...rest, address: { line1, area } });
      navigate('/restaurants');
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Paper sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0, 1fr)', md: '1fr 1.1fr' }, overflow: 'hidden', maxWidth: 1040, mx: 'auto' }}>
      <BrandPanel />
      <Box sx={{ p: { xs: 3, sm: 5 } }}>
        <Typography variant="h4" component="h1">Create your account</Typography>
        <Typography color="text.secondary" sx={{ mb: 3 }}>Order from the best kitchens near you.</Typography>
        <Stack component="form" spacing={2} onSubmit={submit}>
          {error && <Alert severity="error">{error}</Alert>}
          <TextField label="Full name" value={form.full_name} onChange={set('full_name')} required />
          <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: 'minmax(0, 1fr)', sm: '1fr 1fr' } }}>
            <TextField label="Email" type="email" value={form.email} onChange={set('email')} required />
            <TextField label="Mobile" placeholder="0321-4567890" helperText="Pakistani mobile, 03XX-XXXXXXX"
              value={form.phone} onChange={set('phone')} required />
          </Box>
          <TextField label="Password (min 6)" type="password" value={form.password} onChange={set('password')} required />
          <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: 'minmax(0, 1fr)', sm: '2fr 1fr' } }}>
            <TextField label="Street address" placeholder="House 12, Street 4, G-9/2" value={form.line1} onChange={set('line1')} required />
            <TextField select label="Area" value={form.area} onChange={set('area')} required>
              {areas.map((a) => <MenuItem key={a} value={a}>{a}</MenuItem>)}
            </TextField>
          </Box>
          <Button type="submit" variant="contained" size="large" disabled={busy}>{busy ? 'Creating…' : 'Register'}</Button>
          <Typography variant="body2">Already registered? <Link to="/login">Log in</Link></Typography>
        </Stack>
      </Box>
    </Paper>
  );
}
