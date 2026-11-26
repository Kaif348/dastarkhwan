// Admin promo management: list, create, activate/deactivate, delete.
import { useEffect, useState } from 'react';
import { Alert, Box, Button, Chip, IconButton, MenuItem, Paper, Switch, Table, TableBody, TableCell, TableContainer, TableHead,
         TableRow, TextField, Tooltip, Typography } from '@mui/material';
import AddRounded from '@mui/icons-material/AddRounded';
import DeleteOutlineRounded from '@mui/icons-material/DeleteOutlineRounded';
import api, { dateOnly, errorText, formatRs, nowPkt } from '../../api';
import { ListSkeleton, PageHeader } from '../../components/ui';

const EMPTY = { code: '', discount_type: 'percent', discount_value: '', max_discount: '', min_order: '', usage_limit: '', valid_from: '', valid_to: '' };

export default function AdminPromos() {
  const [rows, setRows] = useState(null);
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
  const isLive = (p) => p.is_active && p.valid_from <= now && now < p.valid_to;
  const liveCount = rows ? rows.filter(isLive).length : 0;
  const pct = form.discount_type === 'percent';
  return (
    <>
      <PageHeader title="Promotions" subtitle={rows ? `${rows.length} promo codes · ${liveCount} live now` : 'Loading…'} />
      {msg && <Alert severity={msg.severity} onClose={() => setMsg(null)} sx={{ mb: 2 }}>{msg.text}</Alert>}

      <Paper component="form" onSubmit={create} sx={{ p: 2.5, mb: 3 }}>
        <Typography variant="h6" sx={{ mb: 2 }}>New promo</Typography>
        <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(4, 1fr)' } }}>
          <TextField label="Code" value={form.code} onChange={set('code')} required size="small" placeholder="EID25" />
          <TextField select label="Type" value={form.discount_type} onChange={set('discount_type')} size="small">
            <MenuItem value="percent">Percent off</MenuItem><MenuItem value="flat">Flat Rs off</MenuItem>
          </TextField>
          <TextField label={pct ? 'Value (%)' : 'Value (Rs)'} type="number" slotProps={{ htmlInput: { step: 1, min: 1 } }} value={form.discount_value} onChange={set('discount_value')} required size="small" />
          <TextField label="Max discount (Rs)" type="number" slotProps={{ htmlInput: { step: 1, min: 1 } }} value={form.max_discount} onChange={set('max_discount')} size="small" disabled={!pct} />
          <TextField label="Min order (Rs)" type="number" slotProps={{ htmlInput: { step: 1, min: 0 } }} value={form.min_order} onChange={set('min_order')} size="small" />
          <TextField label="Usage limit" type="number" value={form.usage_limit} onChange={set('usage_limit')} size="small" />
          <TextField label="Valid from" type="datetime-local" value={form.valid_from} onChange={set('valid_from')} required size="small" slotProps={{ inputLabel: { shrink: true } }} />
          <TextField label="Valid to" type="datetime-local" value={form.valid_to} onChange={set('valid_to')} required size="small" slotProps={{ inputLabel: { shrink: true } }} />
        </Box>
        <Box sx={{ display: 'flex', justifyContent: 'flex-end', mt: 2 }}>
          <Button type="submit" variant="contained" startIcon={<AddRounded />}>Create promo</Button>
        </Box>
      </Paper>

      {!rows ? <ListSkeleton rows={8} /> : (
        <TableContainer component={Paper}>
          <Table>
            <TableHead>
              <TableRow>
                <TableCell>Code</TableCell><TableCell>Discount</TableCell><TableCell align="right">Min order</TableCell><TableCell>Valid</TableCell>
                <TableCell align="right">Used</TableCell><TableCell>Scope</TableCell><TableCell align="center">Active</TableCell><TableCell />
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map((p) => {
                const live = isLive(p);
                return (
                  <TableRow key={p.promo_id} hover>
                    <TableCell>
                      <Box sx={{ display: 'flex', gap: 1, alignItems: 'center' }}>
                        <Typography sx={{ fontWeight: 700, fontFamily: 'ui-monospace, monospace' }}>{p.code}</Typography>
                        {live && <Chip size="small" color="success" label="live" />}
                      </Box>
                    </TableCell>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>
                      {p.discount_type === 'percent'
                        ? `${p.discount_value}% off${p.max_discount ? ` (max ${formatRs(p.max_discount)})` : ''}`
                        : `${formatRs(p.discount_value)} off`}
                    </TableCell>
                    <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{formatRs(p.min_order)}</TableCell>
                    <TableCell sx={{ whiteSpace: 'nowrap', color: 'text.secondary' }}>{dateOnly(p.valid_from)} → {dateOnly(p.valid_to)}</TableCell>
                    <TableCell align="right">{p.times_used.toLocaleString('en-PK')}{p.usage_limit ? ` / ${p.usage_limit.toLocaleString('en-PK')}` : ''}</TableCell>
                    <TableCell>{p.restaurant_id ? `Restaurant ${p.restaurant_id}` : 'All restaurants'}</TableCell>
                    <TableCell align="center">
                      <Switch checked={p.is_active} color="success" slotProps={{ input: { 'aria-label': `${p.code} active` } }}
                        onChange={(e) => run(api.put(`/admin/promos/${p.promo_id}`, { is_active: e.target.checked }),
                          `${p.code} ${e.target.checked ? 'activated' : 'deactivated'}`)} />
                    </TableCell>
                    <TableCell align="right">
                      <Tooltip title={`Delete ${p.code}`}>
                        <IconButton color="error" onClick={() => run(api.delete(`/admin/promos/${p.promo_id}`), `Deleted ${p.code}`)}>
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
    </>
  );
}
