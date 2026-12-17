// Rider jobs: one big card per active delivery with large Picked up / Delivered
// buttons (easy to hit on a phone), plus recent deliveries.
import { useCallback, useEffect, useState } from 'react';
import { Alert, Box, Button, Card, Chip, Paper, Snackbar, Typography } from '@mui/material';
import StorefrontRounded from '@mui/icons-material/StorefrontRounded';
import DeliveryDiningRounded from '@mui/icons-material/DeliveryDiningRounded';
import HomeRounded from '@mui/icons-material/HomeRounded';
import api, { dateTime, errorText, STATUS_LABEL } from '../../api';
import PriceRow from '../../components/PriceRow';
import { EmptyState, ListSkeleton, PageHeader, StatusChip } from '../../components/ui';

function Stop({ icon, label, title, sub }) {
  return (
    <Box sx={{ display: 'flex', gap: 1.5, alignItems: 'flex-start' }}>
      <Box sx={{ width: 36, height: 36, borderRadius: '10px', bgcolor: 'background.default', display: 'grid', placeItems: 'center', color: 'primary.main', flexShrink: 0 }}>{icon}</Box>
      <Box>
        <Typography variant="overline" color="textSecondary" sx={{ lineHeight: 1.2 }}>{label}</Typography>
        <Typography sx={{ fontWeight: 600 }}>{title}</Typography>
        <Typography variant="body2" color="textSecondary">{sub}</Typography>
      </Box>
    </Box>
  );
}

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

  if (error && !data) return <Alert severity="error">{error}</Alert>;
  if (!data) return <><PageHeader title="My jobs" /><ListSkeleton rows={3} height={120} /></>;
  const busy = data.rider.status === 'busy';
  return (
    <>
      <PageHeader title="My jobs" subtitle={`Hi ${data.rider.full_name.split(' ')[0]}, jobs appear here automatically.`}
        actions={<Chip label={busy ? 'On a delivery' : 'Available'} color={busy ? 'warning' : 'success'} sx={{ fontWeight: 700 }} />} />

      {data.active.length === 0 ? (
        <EmptyState icon={DeliveryDiningRounded} title="No active jobs" text="Stay nearby. A new delivery will show up here as soon as a restaurant accepts an order." sx={{ mb: 3 }} />
      ) : (
        <Box sx={{ display: 'grid', gap: 2.5, gridTemplateColumns: { xs: 'minmax(0, 1fr)', md: 'repeat(2, 1fr)' }, mb: 4 }}>
          {data.active.map((j) => (
            <Card key={j.order_id} sx={{ p: { xs: 2, sm: 3 }, display: 'flex', flexDirection: 'column', gap: 2 }}>
              <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 1 }}>
                <Typography variant="h5">Order #{j.order_id}</Typography>{' '}
                <StatusChip status={j.status} size="medium" />
              </Box>
              <Stop icon={<StorefrontRounded fontSize="small" />} label="Pick up" title={j.restaurant_name} sub={j.restaurant_area} />
              <Stop icon={<HomeRounded fontSize="small" />} label="Deliver to" title={j.customer_name} sub={`${j.address_line1}, ${j.address_area} · ${j.distance_km} km`} />
              <Paper sx={{ p: 1.5, bgcolor: j.payment_method === 'cash' ? 'rgba(233,162,59,.15)' : 'background.default', boxShadow: 'none', border: 0 }}>
                <PriceRow bold={j.payment_method === 'cash'} amount={j.total} sx={{ fontSize: '1.05rem' }}
                  label={j.payment_method === 'cash' ? 'Collect cash' : `Order total (prepaid, ${j.payment_method})`} />
              </Paper>
              <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1.5 }}>
                <Button size="large" variant="contained" disabled={j.status !== 'ready'} onClick={() => setStatus(j.order_id, 'picked_up')}
                  sx={{ py: 1.75, fontSize: '1.05rem' }}>Picked up</Button>
                <Button size="large" variant="contained" color="success" disabled={j.status !== 'picked_up'} onClick={() => setStatus(j.order_id, 'delivered')}
                  sx={{ py: 1.75, fontSize: '1.05rem' }}>Delivered</Button>
              </Box>
              {['accepted', 'preparing'].includes(j.status) && (
                <Typography variant="body2" color="textSecondary" sx={{ textAlign: 'center' }}>The food is not ready yet. Head to the restaurant.</Typography>
              )}
            </Card>
          ))}
        </Box>
      )}

      <Typography variant="h6" sx={{ mb: 1.5 }}>Recent</Typography>
      <Paper>
        {data.recent.length === 0 && <Typography color="textSecondary" sx={{ p: 2 }}>No deliveries yet.</Typography>}
        {data.recent.map((j, i) => (
          <Box key={j.order_id} sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr auto', sm: '90px 1fr 170px auto' }, gap: 1.5, alignItems: 'center',
                                      px: 2, py: 1.25, borderTop: i ? 1 : 0, borderColor: 'divider' }}>
            <Typography sx={{ fontWeight: 600, display: { xs: 'none', sm: 'block' } }}>#{j.order_id}</Typography>
            <Typography noWrap>{j.restaurant_name}</Typography>
            <Typography variant="body2" color="textSecondary" sx={{ display: { xs: 'none', sm: 'block' } }}>{dateTime(j.placed_at)}</Typography>
            <StatusChip status={j.status} />
          </Box>
        ))}
      </Paper>
      <Snackbar open={Boolean(toast)} autoHideDuration={4000} onClose={() => setToast('')} message={toast} />
    </>
  );
}
