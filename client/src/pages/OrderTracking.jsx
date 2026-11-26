// Live order tracking: polls the order every 5 s until it is finished,
// shows the status timeline, and lets the customer review a delivered order.
import { useCallback, useEffect, useState } from 'react';
import { Alert, Box, Button, Chip, Divider, Paper, Rating, Stack, TextField, Typography } from '@mui/material';
import { useParams } from 'react-router-dom';
import api, { dateTime, errorText, money, STATUS_COLOR, STATUS_LABEL } from '../api';
import { useAuth } from '../auth';
import StatusTimeline from '../components/StatusTimeline';

const POLL_MS = 5000;
const FINAL = ['delivered', 'cancelled'];

export default function OrderTracking() {
  const { id } = useParams();
  const { user } = useAuth();
  const [o, setO] = useState(null);
  const [error, setError] = useState('');
  const [rating, setRating] = useState(5);
  const [comment, setComment] = useState('');
  const [reviewMsg, setReviewMsg] = useState('');

  const load = useCallback(() => api.get(`/orders/${id}`).then((r) => { setO(r.data); setError(''); })
    .catch((e) => setError(errorText(e))), [id]);

  // Poll every 5 s; stop once the order is delivered or cancelled.
  const finished = o && FINAL.includes(o.status);
  useEffect(() => {
    load();
    if (finished) return undefined;
    const timer = setInterval(load, POLL_MS);
    return () => clearInterval(timer);
  }, [load, finished]);

  async function sendReview() {
    try {
      await api.post(`/orders/${id}/review`, { rating, comment });
      setReviewMsg('');
      load();
    } catch (e) {
      setReviewMsg(errorText(e));
    }
  }

  if (error) return <Alert severity="error">{error}</Alert>;
  if (!o) return <Typography>Loading…</Typography>;

  const eta = o.predicted_minutes ?? o.estimated_minutes;
  return (
    <Box sx={{ maxWidth: 860, mx: 'auto' }}>
      <Stack direction="row" alignItems="center" spacing={2} sx={{ mb: 2 }}>
        <Typography variant="h4">Order #{o.order_id}</Typography>
        <Chip label={STATUS_LABEL[o.status]} color={STATUS_COLOR[o.status]} />
        {!finished && <Typography variant="body2" color="text.secondary">updates every 5 s</Typography>}
      </Stack>

      <Paper sx={{ p: 3, mb: 2 }}>
        <StatusTimeline status={o.status} history={o.history} />
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={3} sx={{ mt: 3 }}>
          <span><b>Restaurant:</b> {o.restaurant_name}</span>
          <span><b>Rider:</b> {o.rider_name || 'not assigned yet'}</span>
          <span><b>Placed:</b> {dateTime(o.placed_at)}</span>
          {o.status === 'delivered'
            ? <span><b>Took:</b> {o.actual_minutes} min (predicted {eta})</span>
            : <span><b>Expected:</b> ~{eta} min</span>}
        </Stack>
      </Paper>

      <Paper sx={{ p: 3, mb: 2 }}>
        <Typography variant="h6">Items</Typography>
        {o.items.map((i) => (
          <Stack key={i.item_id} direction="row" justifyContent="space-between">
            <span>{i.quantity} × {i.name}</span><span>{money(i.line_total)}</span>
          </Stack>
        ))}
        <Divider sx={{ my: 1 }} />
        <Stack direction="row" justifyContent="space-between"><span>Subtotal</span><span>{money(o.subtotal)}</span></Stack>
        {o.discount > 0 && <Stack direction="row" justifyContent="space-between"><span>Discount ({o.promo_code})</span><span>−{money(o.discount)}</span></Stack>}
        <Stack direction="row" justifyContent="space-between"><span>Delivery ({o.distance_km} km)</span><span>{money(o.delivery_fee)}</span></Stack>
        <Stack direction="row" justifyContent="space-between"><b>Total</b><b>{money(o.total)}</b></Stack>
        <Typography variant="body2" color="text.secondary">Payment: {o.payment_method} ({o.payment_status}) · To: {o.address_line1}, {o.address_area}</Typography>
      </Paper>

      {o.status === 'delivered' && user?.role === 'customer' && (
        <Paper sx={{ p: 3 }}>
          <Typography variant="h6">Your review</Typography>
          {o.review_rating ? (
            <Stack direction="row" spacing={2} alignItems="center">
              <Rating value={o.review_rating} readOnly /> <span>{o.review_comment}</span>
            </Stack>
          ) : (
            <Stack spacing={2}>
              <Rating value={rating} onChange={(_, v) => setRating(v || 1)} size="large" />
              <TextField label="Comment (optional)" value={comment} onChange={(e) => setComment(e.target.value)} multiline />
              {reviewMsg && <Alert severity="error">{reviewMsg}</Alert>}
              <Button variant="contained" onClick={sendReview} sx={{ alignSelf: 'flex-start' }}>Submit review</Button>
            </Stack>
          )}
        </Paper>
      )}
    </Box>
  );
}
