// Owner menu management: add, edit price, toggle availability, delete.
import { useEffect, useState } from 'react';
import { Alert, Box, Button, Chip, IconButton, InputAdornment, MenuItem, Paper, Switch, Table, TableBody, TableCell,
         TableContainer, TableHead, TableRow, TextField, Tooltip, Typography } from '@mui/material';
import AddRounded from '@mui/icons-material/AddRounded';
import DeleteOutlineRounded from '@mui/icons-material/DeleteOutlineRounded';
import api, { errorText } from '../../api';
import { ListSkeleton, PageHeader } from '../../components/ui';
import FoodPhoto from '../../components/FoodPhoto';
import { dishPhoto } from '../../photos';

export default function OwnerMenu() {
  const [items, setItems] = useState(null);
  const [categories, setCategories] = useState([]);  // from the menu_category table
  const [prices, setPrices] = useState({});          // edited prices, by item_id
  const [form, setForm] = useState({ name: '', category: 'main', price: '' });
  const [msg, setMsg] = useState(null);              // { severity, text }

  const load = () => api.get('/owner/menu-items').then((r) => setItems(r.data)).catch((e) => setMsg({ severity: 'error', text: errorText(e) }));
  useEffect(() => { load(); }, []);
  useEffect(() => { api.get('/menu-categories').then((r) => setCategories(r.data)).catch(() => {}); }, []);

  async function run(promise, okText) {
    try { await promise; setMsg({ severity: 'success', text: okText }); load(); }
    catch (e) { setMsg({ severity: 'error', text: errorText(e) }); }
  }

  const create = (e) => {
    e.preventDefault();
    run(api.post('/owner/menu-items', { ...form, price: Number(form.price) }), `Added ${form.name}`)
      .then(() => setForm({ name: '', category: 'main', price: '' }));
  };
  const labelOf = (name) => categories.find((c) => c.name === name)?.label || name;
  const available = items ? items.filter((m) => m.is_available).length : 0;

  return (
    <>
      <PageHeader title="Menu" subtitle={items ? `${items.length} dishes · ${available} available` : 'Loading…'} />
      {msg && <Alert severity={msg.severity} onClose={() => setMsg(null)} sx={{ mb: 2 }}>{msg.text}</Alert>}

      <Paper component="form" onSubmit={create} sx={{ p: 2, mb: 3, display: 'grid', gap: 1.5, alignItems: 'center',
                                                     gridTemplateColumns: { xs: 'minmax(0, 1fr)', sm: '2fr 1fr 1fr auto' } }}>
        <TextField label="New dish name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
        <TextField select label="Category" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
          {categories.map((c) => <MenuItem key={c.name} value={c.name}>{c.label}</MenuItem>)}
        </TextField>
        <TextField label="Price (Rs)" type="number" value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} required
          slotProps={{ htmlInput: { step: '1', min: '1' }, input: { startAdornment: <InputAdornment position="start">Rs</InputAdornment> } }} />
        <Button type="submit" variant="contained" size="large" startIcon={<AddRounded />}>Add item</Button>
      </Paper>

      {!items ? <ListSkeleton rows={8} /> : (
        <TableContainer component={Paper}>
          <Table>
            <TableHead>
              <TableRow>
                <TableCell>Dish</TableCell><TableCell>Category</TableCell>
                <TableCell align="right">Price (Rs)</TableCell><TableCell align="center">Available</TableCell><TableCell />
              </TableRow>
            </TableHead>
            <TableBody>
              {items.map((m) => {
                const edited = prices[m.item_id] !== undefined && Number(prices[m.item_id]) !== m.price;
                return (
                  <TableRow key={m.item_id} hover sx={{ opacity: m.is_available ? 1 : 0.6 }}>
                    <TableCell sx={{ fontWeight: 600 }}>
                      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
                        <FoodPhoto photo={dishPhoto(m.name, m.category)} label={m.name} sx={{ width: 44, height: 44, borderRadius: '10px' }} />
                        {m.name}
                      </Box>
                    </TableCell>
                    <TableCell><Chip size="small" variant="outlined" label={labelOf(m.category)} sx={{ borderColor: 'divider' }} /></TableCell>
                    <TableCell align="right">
                      <Box sx={{ display: 'flex', gap: 1, justifyContent: 'flex-end', alignItems: 'center' }}>
                        {edited && (
                          <Button size="small" variant="contained" onClick={() => run(api.put(`/owner/menu-items/${m.item_id}`, { price: Number(prices[m.item_id]) }), `Price of ${m.name} updated`)
                            .then(() => setPrices({ ...prices, [m.item_id]: undefined }))}>Save</Button>
                        )}
                        <TextField size="small" type="number" sx={{ width: 130 }} value={prices[m.item_id] ?? m.price}
                          onChange={(e) => setPrices({ ...prices, [m.item_id]: e.target.value })}
                          slotProps={{ htmlInput: { step: '1', min: '1', 'aria-label': `Price of ${m.name}` },
                                       input: { startAdornment: <InputAdornment position="start">Rs</InputAdornment> } }} />
                      </Box>
                    </TableCell>
                    <TableCell align="center">
                      <Switch checked={m.is_available} color="success" slotProps={{ input: { 'aria-label': `${m.name} available` } }}
                        onChange={(e) => run(api.put(`/owner/menu-items/${m.item_id}`, { is_available: e.target.checked }),
                          `${m.name} is now ${e.target.checked ? 'available' : 'unavailable'}`)} />
                    </TableCell>
                    <TableCell align="right">
                      <Tooltip title={`Delete ${m.name}`}>
                        <IconButton color="error" onClick={() => run(api.delete(`/owner/menu-items/${m.item_id}`), `Deleted ${m.name}`)}>
                          <DeleteOutlineRounded />
                        </IconButton>
                      </Tooltip>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </TableContainer>
      )}
      {items && items.length === 0 && <Typography color="textSecondary" sx={{ mt: 2 }}>No dishes yet. Add your first one above.</Typography>}
    </>
  );
}
