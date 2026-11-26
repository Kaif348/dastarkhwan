// Owner dashboard: incoming orders with Accept / Preparing / Ready buttons.
// Polls every 5 s so new orders appear without a refresh.
import { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Chip, FormControlLabel, Paper, Snackbar, Stack, Switch, Table, TableBody, TableCell, TableHead, TableRow, Typography } from '@mui/material';
import { Link } from 'react-router-dom';
import api, { dateTime, errorText, formatRs, STATUS_COLOR, STATUS_LABEL } from '../../api';

// Which buttons each status offers: [label, status sent to the API, colour]
const ACTIONS = {
  placed: [['Accept', 'accepted', 'primary'], ['Reject', 'cancelled', 'error']],
  accepted: [['Preparing', 'preparing', 'primary'], ['Cancel', 'cancelled', 'error']],
  preparing: [['Ready', 'ready', 'secondary'], ['Cancel', 'cancelled', 'error']],
};

export default function OwnerDashboard() {
  const [rows, setRows] = useState([]);
  const [showAll, setShowAll] = useState(false);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');

  const load = useCallback(() => api.get('/owner/orders', { params: { scope: showAll ? 'all' : 'active' } })
    .then((r) => { setRows(r.data); setError(''); })
    .catch((e) => setError(errorText(e))), [showAll]);

  useEffect(() => {
    load();
    const t = setInterval(load, 5000);
    return () => clearInterval(t);
  }, [load]);

  async function act(orderId, status) {
    try {
      const r = await api.patch(`/owner/orders/${orderId}/status`, { status });
      setToast(`Order ${orderId}: ${STATUS_LABEL[r.data.order.status]}${r.data.note ? ' · ' + r.data.note : ''}`);
      load();
    } catch (e) {
      setToast(errorText(e));
    }
  }

  return (
    <>
      <Stack direction="row" sx={{ justifyContent: 'space-between', alignItems: 'center', mb: 2 }}>
        <Typography variant="h4">Incoming orders</Typography>
        <FormControlLabel control={<Switch checked={showAll} onChange={(e) => setShowAll(e.target.checked)} />} label="Show finished" />
      </Stack>
      {error && <Alert severity="error">{error}</Alert>}
      {!error && rows.length === 0 && <Alert severity="info">No active orders right now. This page refreshes every 5 seconds.</Alert>}
      <Paper sx={{ overflowX: 'auto' }}>
        <Table size="small">
          <TableHead>
            <TableRow>
              <TableCell>#</TableCell><TableCell>Placed</TableCell><TableCell>Customer</TableCell><TableCell>Items</TableCell>
              <TableCell align="right">Total</TableCell><TableCell>Status</TableCell><TableCell>Rider</TableCell><TableCell>Actions</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {rows.map((o) => (
              <TableRow key={o.order_id} hover>
                <TableCell><Link to={`/orders/${o.order_id}`}>{o.order_id}</Link></TableCell>
                <TableCell>{dateTime(o.placed_at)}</TableCell>
                <TableCell>{o.customer_name}<br /><small>{o.address_area}</small></TableCell>
                <TableCell sx={{ maxWidth: 260 }}>{o.items_summary}</TableCell>
                <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{formatRs(o.total)}</TableCell>
                <TableCell><Chip size="small" label={STATUS_LABEL[o.status]} color={STATUS_COLOR[o.status]} /></TableCell>
                <TableCell>{o.rider_name || (o.status === 'placed' ? '—' : <Chip size="small" label="waiting for rider" />)}</TableCell>
                <TableCell>
                  <Stack direction="row" spacing={1}>
                    {(ACTIONS[o.status] || []).map(([label, status, color]) => (
                      <Button key={label} size="small" variant={color === 'error' ? 'text' : 'contained'} color={color}
                        onClick={() => act(o.order_id, status)}>{label}</Button>
                    ))}
                    {o.status === 'ready' && <Typography variant="body2" color="text.secondary">waiting for pickup</Typography>}
                  </Stack>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Paper>
      <Snackbar open={Boolean(toast)} autoHideDuration={4000} onClose={() => setToast('')} message={toast} />
    </>
  );
}
