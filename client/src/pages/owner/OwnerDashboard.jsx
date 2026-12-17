// Owner dashboard: kanban board (Placed / Accepted / Preparing / Ready) with an
// order card per order and the next action as a button. Polls every 5 s so new
// orders appear without a refresh. "Show finished" lists today's done orders.
import { useCallback, useEffect, useState } from 'react';
import { Alert, Box, Button, Card, Chip, FormControlLabel, Paper, Snackbar, Switch, Typography } from '@mui/material';
import DeliveryDiningRounded from '@mui/icons-material/DeliveryDiningRounded';
import { Link } from 'react-router-dom';
import api, { dateTime, errorText, formatRs, STATUS_LABEL } from '../../api';
import { ListSkeleton, PageHeader, StatusChip } from '../../components/ui';

// Which buttons each status offers: [label, status sent to the API, colour]
const ACTIONS = {
  placed: [['Accept', 'accepted', 'primary'], ['Reject', 'cancelled', 'error']],
  accepted: [['Preparing', 'preparing', 'primary'], ['Cancel', 'cancelled', 'error']],
  preparing: [['Ready', 'ready', 'success'], ['Cancel', 'cancelled', 'error']],
};
// Board columns; an order that is picked up stays visible in "Ready" until delivered.
const COLUMNS = [
  ['placed', 'New', ['placed']],
  ['accepted', 'Accepted', ['accepted']],
  ['preparing', 'Preparing', ['preparing']],
  ['ready', 'Ready / with rider', ['ready', 'picked_up']],
];
const COLUMN_TINT = { placed: '#F3E9DA', accepted: '#FDEBD3', preparing: '#FBE0C8', ready: '#E7EEDB' };

function OrderCard({ o, act }) {
  return (
    <Card sx={{ p: 1.75, display: 'flex', flexDirection: 'column', gap: 1 }}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 1 }}>
        <Typography component={Link} to={`/orders/${o.order_id}`} sx={{ fontWeight: 700, color: 'text.primary' }}>#{o.order_id}</Typography>{' '}
        <Typography variant="body2" color="textSecondary">{dateTime(o.placed_at).split(', ')[1]}</Typography>
      </Box>
      <Typography variant="body2">{o.items_summary}</Typography>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 1 }}>
        <Typography variant="body2" color="textSecondary">{o.customer_name} · <span style={{ whiteSpace: 'nowrap' }}>{o.address_area}</span></Typography>{' '}
        <Typography sx={{ fontWeight: 700, whiteSpace: 'nowrap' }}>{formatRs(o.total)}</Typography>
      </Box>
      {o.status !== 'placed' && (
        <Typography variant="caption" color="textSecondary" sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
          <DeliveryDiningRounded sx={{ fontSize: 16 }} aria-hidden /> {o.rider_name || 'waiting for a free rider'}{o.status === 'picked_up' ? ' · on the way' : ''}
        </Typography>
      )}
      {ACTIONS[o.status] ? (
        <Box sx={{ display: 'flex', gap: 1, mt: 0.5 }}>
          {ACTIONS[o.status].map(([label, status, color]) => (
            <Button key={label} size="small" color={color} variant={color === 'error' ? 'text' : 'contained'}
              sx={{ flex: color === 'error' ? 0 : 1 }} onClick={() => act(o.order_id, status)}>{label}</Button>
          ))}
        </Box>
      ) : (
        <Chip size="small" label={o.status === 'ready' ? 'Waiting for pickup' : STATUS_LABEL[o.status]} sx={{ alignSelf: 'flex-start' }} />
      )}
    </Card>
  );
}

export default function OwnerDashboard() {
  const [rows, setRows] = useState(null);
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

  const list = rows || [];
  const finished = list.filter((o) => ['delivered', 'cancelled'].includes(o.status));
  const activeCount = list.length - finished.length;
  return (
    <>
      <PageHeader title="Incoming orders" subtitle={`${activeCount} active · refreshes every 5 seconds`}
        actions={<FormControlLabel control={<Switch checked={showAll} onChange={(e) => setShowAll(e.target.checked)} />} label="Show finished" />} />
      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
      {!rows && !error && <ListSkeleton rows={4} height={90} />}
      {rows && activeCount === 0 && (
        <Alert severity="info" sx={{ mb: 2 }}>No active orders right now. New orders appear here automatically.</Alert>
      )}

      <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: 'minmax(0, 1fr)', sm: '1fr 1fr', lg: 'repeat(4, 1fr)' }, alignItems: 'start' }}>
        {COLUMNS.map(([key, title, statuses]) => {
          const items = list.filter((o) => statuses.includes(o.status));
          return (
            <Paper key={key} sx={{ p: 1.5, bgcolor: COLUMN_TINT[key], boxShadow: 'none', minHeight: 140 }}>
              <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', px: 0.5, mb: 1.5 }}>
                <Typography variant="subtitle2">{title}</Typography>{' '}
                <Chip size="small" label={items.length} sx={{ bgcolor: 'rgba(255,255,255,.7)', fontWeight: 700 }} />
              </Box>
              <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.25 }}>
                {items.map((o) => <OrderCard key={o.order_id} o={o} act={act} />)}
                {items.length === 0 && <Typography variant="body2" color="textSecondary" sx={{ px: 0.5, py: 2, textAlign: 'center' }}>Nothing here</Typography>}
              </Box>
            </Paper>
          );
        })}
      </Box>

      {showAll && finished.length > 0 && (
        <Paper sx={{ mt: 3, p: 2 }}>
          <Typography variant="h6" sx={{ mb: 1 }}>Finished</Typography>
          {finished.slice(0, 30).map((o) => (
            <Box key={o.order_id} sx={{ display: 'flex', gap: 2, alignItems: 'center', py: 1, borderTop: 1, borderColor: 'divider' }}>
              <Typography component={Link} to={`/orders/${o.order_id}`} sx={{ width: 80, fontWeight: 600, color: 'text.primary' }}>#{o.order_id}</Typography>
              <Typography variant="body2" color="textSecondary" sx={{ width: 140 }}>{dateTime(o.placed_at)}</Typography>
              <Typography variant="body2" sx={{ flex: 1, minWidth: 0 }} noWrap>{o.items_summary}</Typography>
              <StatusChip status={o.status} />
              <Typography sx={{ width: 100, textAlign: 'right', fontWeight: 600, whiteSpace: 'nowrap' }}>{formatRs(o.total)}</Typography>
            </Box>
          ))}
        </Paper>
      )}
      <Snackbar open={Boolean(toast)} autoHideDuration={4000} onClose={() => setToast('')} message={toast} />
    </>
  );
}
