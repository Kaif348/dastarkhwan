// Admin promo management: list, create, activate/deactivate, delete.
import { useEffect, useState } from 'react';
import { Alert, Button, Chip, MenuItem, Paper, Stack, Switch, Table, TableBody, TableCell, TableHead, TableRow, TextField, Typography } from '@mui/material';
import api, { dateOnly, errorText, formatRs, nowPkt } from '../../api';

const EMPTY = { code: '', discount_type: 'percent', discount_value: '', max_discount: '', min_order: '', usage_limit: '', valid_from: '', valid_to: '' };

export default function AdminPromos() {
  const [rows, setRows] = useState([]);
  const [form, setForm] = useState(EMPTY);
  const [msg, setMsg] = useState(null);

  const load = () => api.get('/admin/promos').then((r) => setRows(r.data)).catch((e) => setMsg({ severity: 'error', text: errorText(e) }));
  useEffect(() => { load(); }, []);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  async function run(promise, ok) {
    try { await promise; setMsg({ severity: 'success', text: ok }); load(); return true; }
    catch (e) { setMsg({ severity: 'error', text: errorText(e) }); return false; }
  }

  async function create(e) {
    e.preventDefault();
    if (await run(api.post('/admin/promos', form), `Created ${form.code.toUpperCase()}`)) setForm(EMPTY);
  }

  const now = nowPkt();          // Pakistan time, same clock as the stored valid_from / valid_to
  return (
    <>
      <Typography variant="h4" gutterBottom>Promotions</Typography>
      {msg && <Alert severity={msg.severity} onClose={() => setMsg(null)} sx={{ mb: 2 }}>{msg.text}</Alert>}

      <Paper component="form" onSubmit={create} sx={{ p: 2, mb: 2 }}>
        <Typography variant="h6" gutterBottom>New promo</Typography>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} useFlexGap sx={{ flexWrap: 'wrap' }}>
          <TextField label="Code" value={form.code} onChange={set('code')} required size="small" sx={{ width: 150, flexShrink: 0 }} />
          <TextField select label="Type" value={form.discount_type} onChange={set('discount_type')} size="small" sx={{ minWidth: 110 }}>
            <MenuItem value="percent">percent</MenuItem><MenuItem value="flat">flat</MenuItem>
          </TextField>
          <TextField label={form.discount_type === 'percent' ? 'Value (%)' : 'Value (Rs)'} type="number" slotProps={{ htmlInput: { step: 1, min: 1 } }} value={form.discount_value} onChange={set('discount_value')} required size="small" sx={{ width: 130, flexShrink: 0 }} />
          <TextField label="Max discount (Rs)" type="number" slotProps={{ htmlInput: { step: 1, min: 1 } }} value={form.max_discount} onChange={set('max_discount')} size="small" sx={{ width: 170, flexShrink: 0 }} />
          <TextField label="Min order (Rs)" type="number" slotProps={{ htmlInput: { step: 1, min: 0 } }} value={form.min_order} onChange={set('min_order')} size="small" sx={{ width: 150, flexShrink: 0 }} />
          <TextField label="Usage limit" type="number" value={form.usage_limit} onChange={set('usage_limit')} size="small" sx={{ width: 130, flexShrink: 0 }} />
          <TextField label="Valid from" type="datetime-local" value={form.valid_from} onChange={set('valid_from')} required size="small" slotProps={{ inputLabel: { shrink: true } }} sx={{ width: 230, flexShrink: 0 }} />
          <TextField label="Valid to" type="datetime-local" value={form.valid_to} onChange={set('valid_to')} required size="small" slotProps={{ inputLabel: { shrink: true } }} sx={{ width: 230, flexShrink: 0 }} />
          <Button type="submit" variant="contained">Create</Button>
        </Stack>
      </Paper>

      <Paper sx={{ overflowX: 'auto' }}>
        <Table size="small">
          <TableHead>
            <TableRow>
              <TableCell>Code</TableCell><TableCell>Discount</TableCell><TableCell align="right">Min order</TableCell><TableCell>Valid</TableCell>
              <TableCell>Used</TableCell><TableCell>Scope</TableCell><TableCell>Active</TableCell><TableCell />
            </TableRow>
          </TableHead>
          <TableBody>
            {rows.map((p) => {
              const live = p.is_active && p.valid_from <= now && now < p.valid_to;
              return (
                <TableRow key={p.promo_id} hover>
                  <TableCell><b>{p.code}</b> {live && <Chip size="small" color="success" label="live" />}</TableCell>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>{p.discount_type === 'percent' ? `${p.discount_value}%${p.max_discount ? ` (max ${formatRs(p.max_discount)})` : ''}` : `−${formatRs(p.discount_value)}`}</TableCell>
                  <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{formatRs(p.min_order)}</TableCell>
                  <TableCell>{dateOnly(p.valid_from)} → {dateOnly(p.valid_to)}</TableCell>
                  <TableCell>{p.times_used}{p.usage_limit ? ` / ${p.usage_limit}` : ''}</TableCell>
                  <TableCell>{p.restaurant_id ? `restaurant ${p.restaurant_id}` : 'all'}</TableCell>
                  <TableCell>
                    <Switch checked={p.is_active} onChange={(e) => run(api.put(`/admin/promos/${p.promo_id}`, { is_active: e.target.checked }),
                      `${p.code} ${e.target.checked ? 'activated' : 'deactivated'}`)} />
                  </TableCell>
                  <TableCell>
                    <Button size="small" color="error" onClick={() => run(api.delete(`/admin/promos/${p.promo_id}`), `Deleted ${p.code}`)}>Delete</Button>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </Paper>
    </>
  );
}
