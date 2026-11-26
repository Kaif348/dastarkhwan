// The customer's order list.
import { useEffect, useState } from 'react';
import { Alert, Button, Chip, Paper, Table, TableBody, TableCell, TableHead, TableRow, Typography } from '@mui/material';
import { Link } from 'react-router-dom';
import api, { dateTime, errorText, formatRs, STATUS_COLOR, STATUS_LABEL } from '../api';

export default function MyOrders() {
  const [rows, setRows] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => { api.get('/orders/mine').then((r) => setRows(r.data)).catch((e) => setError(errorText(e))); }, []);

  if (error) return <Alert severity="error">{error}</Alert>;
  if (!rows) return <Typography>Loading…</Typography>;
  return (
    <>
      <Typography variant="h4" gutterBottom>My orders</Typography>
      {rows.length === 0 && <Alert severity="info">No orders yet.</Alert>}
      <Paper sx={{ overflowX: 'auto' }}>
        <Table size="small">
          <TableHead>
            <TableRow>
              <TableCell>#</TableCell><TableCell>Placed</TableCell><TableCell>Restaurant</TableCell>
              <TableCell>Status</TableCell><TableCell align="right">Total</TableCell><TableCell>Delivery</TableCell><TableCell />
            </TableRow>
          </TableHead>
          <TableBody>
            {rows.map((o) => (
              <TableRow key={o.order_id} hover>
                <TableCell>{o.order_id}</TableCell>
                <TableCell>{dateTime(o.placed_at)}</TableCell>
                <TableCell>{o.restaurant_name}</TableCell>
                <TableCell><Chip size="small" label={STATUS_LABEL[o.status]} color={STATUS_COLOR[o.status]} /></TableCell>
                <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{formatRs(o.total)}</TableCell>
                <TableCell>{o.actual_minutes != null ? `${o.actual_minutes} min` : `~${o.predicted_minutes ?? o.estimated_minutes} min`}</TableCell>
                <TableCell>
                  <Button size="small" component={Link} to={`/orders/${o.order_id}`}>
                    {o.status === 'delivered' && !o.reviewed ? 'Review' : 'Track'}
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Paper>
    </>
  );
}
