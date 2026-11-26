import { useEffect, useState } from 'react';
import { Alert, Box, Button, MenuItem, Paper, Stack, TextField, Typography } from '@mui/material';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth';
import api, { errorText } from '../api';

export default function Register() {
  const { register } = useAuth();
  const navigate = useNavigate();
  const [areas, setAreas] = useState([]);
  const [form, setForm] = useState({ full_name: '', email: '', phone: '', password: '', line1: '', area: '' });
  const [error, setError] = useState('');

  useEffect(() => { api.get('/restaurants/filters').then((r) => setAreas(r.data.areas)); }, []);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  async function submit(e) {
    e.preventDefault();
    setError('');
    try {
      const { line1, area, ...rest } = form;
      await register({ ...rest, address: { line1, area } });
      navigate('/restaurants');
    } catch (err) {
      setError(errorText(err));
    }
  }

  return (
    <Box sx={{ maxWidth: 480, mx: 'auto', mt: 4 }}>
      <Paper sx={{ p: 4 }}>
        <Typography variant="h5" gutterBottom>Create a customer account</Typography>
        <Stack component="form" spacing={2} onSubmit={submit}>
          {error && <Alert severity="error">{error}</Alert>}
          <TextField label="Full name" value={form.full_name} onChange={set('full_name')} required />
          <TextField label="Email" type="email" value={form.email} onChange={set('email')} required />
          <TextField label="Mobile" placeholder="0321-4567890" helperText="Pakistani mobile, 03XX-XXXXXXX"
            value={form.phone} onChange={set('phone')} required />
          <TextField label="Password (min 6)" type="password" value={form.password} onChange={set('password')} required />
          <TextField label="Street address" value={form.line1} onChange={set('line1')} required />
          <TextField select label="Area" value={form.area} onChange={set('area')} required>
            {areas.map((a) => <MenuItem key={a} value={a}>{a}</MenuItem>)}
          </TextField>
          <Button type="submit" variant="contained" size="large">Register</Button>
          <Typography variant="body2">Already registered? <Link to="/login">Log in</Link></Typography>
        </Stack>
      </Paper>
    </Box>
  );
}
