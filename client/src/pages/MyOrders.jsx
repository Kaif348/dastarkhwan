// The customer's order list: one card per order, newest first.
import { useEffect, useState } from 'react';
import { Alert, Box, Button, Card, Typography } from '@mui/material';
import ReceiptLongRounded from '@mui/icons-material/ReceiptLongRounded';
import { Link } from 'react-router-dom';
import api, { dateTime, errorText, formatRs } from '../api';
import { EmptyState, ListSkeleton, PageHeader, StatusChip } from '../components/ui';

export default function MyOrders() {
  const [rows, setRows] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => { api.get('/orders/mine').then((r) => setRows(r.data)).catch((e) => setError(errorText(e))); }, []);

  if (error) return <Alert severity="error">{error}</Alert>;
  if (!rows) return <><PageHeader title="My orders" /><ListSkeleton rows={6} height={72} /></>;
  if (rows.length === 0) {
    return (
      <>
        <PageHeader title="My orders" />
        <EmptyState icon={ReceiptLongRounded} title="No orders yet" text="When you order, you can follow it here live." actionLabel="Find something to eat" actionTo="/restaurants" />
      </>
    );
  }
  const active = rows.filter((o) => !['delivered', 'cancelled'].includes(o.status)).length;
  return (
    <>
      <PageHeader title="My orders" subtitle={`${rows.length} orders${active ? ` · ${active} on the way` : ''}`} />
      <Box sx={{ display: 'grid', gap: 1.5 }}>
        {rows.map((o) => {
          const live = !['delivered', 'cancelled'].includes(o.status);
          const time = o.actual_minutes != null ? `${o.actual_minutes} min` : `~${o.predicted_minutes ?? o.estimated_minutes} min`;
          return (
            <Card key={o.order_id} sx={{ p: 2, display: 'grid', alignItems: 'center', gap: { xs: 1, sm: 2 },
                                          gridTemplateColumns: { xs: '1fr auto', sm: '2fr 1.2fr 1fr auto' },
                                          borderLeft: live ? 4 : 0, borderLeftColor: 'primary.main' }}>
              <Box sx={{ minWidth: 0 }}>
                <Typography sx={{ fontWeight: 600 }} noWrap>{o.restaurant_name}</Typography>
                <Typography variant="body2" color="textSecondary">#{o.order_id} · {dateTime(o.placed_at)}</Typography>
              </Box>
              <Box sx={{ display: 'flex', gap: 1, alignItems: 'center' }}>
                <StatusChip status={o.status} />
                <Typography variant="body2" color="textSecondary">{time}</Typography>
              </Box>{' '}
              <Typography sx={{ fontWeight: 700, textAlign: { sm: 'right' }, whiteSpace: 'nowrap' }}>{formatRs(o.total)}</Typography>
              <Button size="small" variant={live || (o.status === 'delivered' && !o.reviewed) ? 'contained' : 'outlined'}
                component={Link} to={`/orders/${o.order_id}`} sx={{ justifySelf: 'end' }}>
                {live ? 'Track' : o.status === 'delivered' && !o.reviewed ? 'Review' : 'Details'}
              </Button>
            </Card>
          );
        })}
      </Box>
    </>
  );
}
