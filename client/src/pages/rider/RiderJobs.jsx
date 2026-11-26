// Rider jobs: active deliveries with Picked up / Delivered buttons.
import { useCallback, useEffect, useState } from 'react';
import { Alert, Box, Button, Card, CardActions, CardContent, Chip, Paper, Snackbar, Stack, Table, TableBody, TableCell, TableRow, Typography } from '@mui/material';
import api, { dateTime, errorText, formatRs, STATUS_COLOR, STATUS_LABEL } from '../../api';
import PriceRow from '../../components/PriceRow';

export default function RiderJobs() {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');

  const load = useCallback(() => api.get('/rider/jobs').then((r) => { setData(r.data); setError(''); })
    .catch((e) => setError(errorText(e))), []);
  useEffect(() => {
    load();
    const t = setInterval(load, 5000);
    return () => clearInterval(t);
  }, [load]);

  async function setStatus(orderId, status) {
    try {
      await api.patch(`/rider/orders/${orderId}/status`, { status });
      setToast(`Order ${orderId}: ${STATUS_LABEL[status]}`);
      load();
    } catch (e) {
      setToast(errorText(e));      // e.g. "Illegal status change: preparing -> picked_up"
    }
  }

  if (error) return <Alert severity="error">{error}</Alert>;
  if (!data) return <Typography>Loading…</Typography>;
  return (
    <>
      <Stack direction="row" spacing={2} sx={{ alignItems: 'center', mb: 2 }}>
        <Typography variant="h4">My jobs</Typography>
        <Chip label={`${data.rider.full_name} · ${data.rider.status}`} color={data.rider.status === 'busy' ? 'warning' : 'success'} />
      </Stack>
      {data.active.length === 0 && <Alert severity="info" sx={{ mb: 2 }}>No active jobs. New jobs appear here automatically.</Alert>}
      <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))', mb: 3 }}>
        {data.active.map((j) => (
          <Card key={j.order_id}>
            <CardContent>
              <Stack direction="row" sx={{ justifyContent: 'space-between' }}>
                <Typography variant="h6">Order #{j.order_id}</Typography>
                <Chip size="small" label={STATUS_LABEL[j.status]} color={STATUS_COLOR[j.status]} />
              </Stack>
              <Typography><b>Pick up:</b> {j.restaurant_name} ({j.restaurant_area})</Typography>
              <Typography><b>Deliver to:</b> {j.customer_name}, {j.address_line1}, {j.address_area}</Typography>
              <Typography variant="body2" color="text.secondary">{j.distance_km} km</Typography>
              <PriceRow sx={{ mt: 1 }} bold={j.payment_method === 'cash'} amount={j.total}
                label={j.payment_method === 'cash' ? 'Collect cash' : `Order total (prepaid, ${j.payment_method})`} />
            </CardContent>
            <CardActions>
              <Button variant="contained" disabled={j.status !== 'ready'} onClick={() => setStatus(j.order_id, 'picked_up')}>Picked up</Button>
              <Button variant="contained" color="success" disabled={j.status !== 'picked_up'} onClick={() => setStatus(j.order_id, 'delivered')}>Delivered</Button>
              {['accepted', 'preparing'].includes(j.status) && <Typography variant="body2" color="text.secondary">food not ready yet</Typography>}
            </CardActions>
          </Card>
        ))}
      </Box>
      <Typography variant="h6">Recent</Typography>
      <Paper>
        <Table size="small">
          <TableBody>
            {data.recent.map((j) => (
              <TableRow key={j.order_id}>
                <TableCell>#{j.order_id}</TableCell><TableCell>{j.restaurant_name}</TableCell>
                <TableCell>{dateTime(j.placed_at)}</TableCell>
                <TableCell><Chip size="small" label={STATUS_LABEL[j.status]} color={STATUS_COLOR[j.status]} /></TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Paper>
      <Snackbar open={Boolean(toast)} autoHideDuration={4000} onClose={() => setToast('')} message={toast} />
    </>
  );
}
