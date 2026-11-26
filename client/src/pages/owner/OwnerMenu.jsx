// Owner menu management: add, edit price, toggle availability, delete.
import { useEffect, useState } from 'react';
import { Alert, Button, InputAdornment, MenuItem, Paper, Stack, Switch, Table, TableBody, TableCell, TableHead, TableRow, TextField, Typography } from '@mui/material';
import api, { errorText } from '../../api';

export default function OwnerMenu() {
  const [items, setItems] = useState([]);
  const [categories, setCategories] = useState([]);  // from the menu_category table
  const [prices, setPrices] = useState({});          // edited prices, by item_id
  const [form, setForm] = useState({ name: '', category: 'main', price: '' });
  const [msg, setMsg] = useState(null);              // { severity, text }

  const load = () => api.get('/owner/menu-items').then((r) => setItems(r.data)).catch((e) => setMsg({ severity: 'error', text: errorText(e) }));
  useEffect(() => { load(); }, []);
  useEffect(() => { api.get('/menu-categories').then((r) => setCategories(r.data)); }, []);

  async function run(promise, okText) {
    try { await promise; setMsg({ severity: 'success', text: okText }); load(); }
    catch (e) { setMsg({ severity: 'error', text: errorText(e) }); }
  }

  const create = (e) => {
    e.preventDefault();
    run(api.post('/owner/menu-items', { ...form, price: Number(form.price) }), `Added ${form.name}`)
      .then(() => setForm({ name: '', category: 'main', price: '' }));
  };

  return (
    <>
      <Typography variant="h4" gutterBottom>Menu</Typography>
      {msg && <Alert severity={msg.severity} onClose={() => setMsg(null)} sx={{ mb: 2 }}>{msg.text}</Alert>}

      <Paper sx={{ p: 2, mb: 2 }}>
        <Stack component="form" direction={{ xs: 'column', sm: 'row' }} spacing={2} onSubmit={create}>
          <TextField label="New item name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required sx={{ flex: 2 }} />
          <TextField select label="Category" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} sx={{ flex: 1 }}>
            {categories.map((c) => <MenuItem key={c.name} value={c.name}>{c.label}</MenuItem>)}
          </TextField>
          <TextField label="Price (Rs)" type="number" slotProps={{ htmlInput: { step: '1', min: '1' } }} value={form.price}
            onChange={(e) => setForm({ ...form, price: e.target.value })} required sx={{ flex: 1 }} />
          <Button type="submit" variant="contained">Add item</Button>
        </Stack>
      </Paper>

      <Paper sx={{ overflowX: 'auto' }}>
        <Table size="small">
          <TableHead>
            <TableRow><TableCell>Name</TableCell><TableCell>Category</TableCell><TableCell align="right">Price (Rs)</TableCell><TableCell>Available</TableCell><TableCell /></TableRow>
          </TableHead>
          <TableBody>
            {items.map((m) => (
              <TableRow key={m.item_id} hover>
                <TableCell>{m.name}</TableCell>
                <TableCell>{m.category}</TableCell>
                <TableCell align="right">
                  <Stack direction="row" spacing={1} sx={{ justifyContent: 'flex-end' }}>
                    <TextField size="small" type="number" sx={{ width: 110 }} slotProps={{ htmlInput: { step: '1', min: '1' },
                                  input: { startAdornment: <InputAdornment position="start">Rs</InputAdornment> } }}
                      value={prices[m.item_id] ?? m.price} onChange={(e) => setPrices({ ...prices, [m.item_id]: e.target.value })} />
                    {prices[m.item_id] !== undefined && Number(prices[m.item_id]) !== m.price && (
                      <Button size="small" onClick={() => run(api.put(`/owner/menu-items/${m.item_id}`, { price: Number(prices[m.item_id]) }), `Price of ${m.name} updated`)
                        .then(() => setPrices({ ...prices, [m.item_id]: undefined }))}>Save</Button>
                    )}
                  </Stack>
                </TableCell>
                <TableCell>
                  <Switch checked={m.is_available}
                    onChange={(e) => run(api.put(`/owner/menu-items/${m.item_id}`, { is_available: e.target.checked }),
                      `${m.name} is now ${e.target.checked ? 'available' : 'unavailable'}`)} />
                </TableCell>
                <TableCell>
                  <Button size="small" color="error" onClick={() => run(api.delete(`/owner/menu-items/${m.item_id}`), `Deleted ${m.name}`)}>Delete</Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Paper>
    </>
  );
}
