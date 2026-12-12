// Live order tracking: polls the order every 5 s until it is finished. Shows the
// status timeline, an ETA countdown, the rider, the receipt, and lets the
// customer review a delivered order.
import { useCallback, useEffect, useState } from 'react';
import { Alert, Avatar, Box, Button, CircularProgress, Divider, Paper, Rating, Stack, TextField, Typography } from '@mui/material';
import DeliveryDiningRounded from '@mui/icons-material/DeliveryDiningRounded';
import CheckCircleRounded from '@mui/icons-material/CheckCircleRounded';
import ReceiptLongRounded from '@mui/icons-material/ReceiptLongRounded';
import PhoneRounded from '@mui/icons-material/PhoneRounded';
import StorefrontRounded from '@mui/icons-material/StorefrontRounded';
import { Link, useParams } from 'react-router-dom';
import api, { dateTime, errorText, nowPkt } from '../api';
import PriceRow from '../components/PriceRow';
import StatusTimeline from '../components/StatusTimeline';
import { EmptyState, PageSkeleton, StatusChip } from '../components/ui';
import { useAuth } from '../auth';

const POLL_MS = 5000;
const FINAL = ['delivered', 'cancelled'];
const PAY_LABEL = { card: 'Card', wallet: 'JazzCash / Easypaisa', cash: 'Cash on delivery' };

// API times are 'YYYY-MM-DD HH:MM:SS' in Pakistan time; nowPkt() uses the same clock,
// so reading both "as UTC" gives a correct difference.
const ms = (s) => Date.parse(String(s).replace(' ', 'T') + 'Z');

function EtaCard({ o }) {
  const [now, setNow] = useState(nowPkt());
  useEffect(() => { const t = setInterval(() => setNow(nowPkt()), 15000); return () => clearInterval(t); }, []);
  const eta = o.predicted_minutes ?? o.estimated_minutes;

  if (o.status === 'delivered') {
    return (
      <Paper sx={{ p: 3, textAlign: 'center' }}>
        <CheckCircleRounded color="success" sx={{ fontSize: 48 }} aria-hidden />
        <Typography variant="h5">Delivered</Typography>
        <Typography color="textSecondary">in {o.actual_minutes} min (we predicted {eta})</Typography>
      </Paper>
    );
  }
  if (o.status === 'cancelled') return null;
  const left = Math.round((ms(o.placed_at) + eta * 60000 - ms(now)) / 60000);
  const pct = Math.min(100, Math.max(4, 100 * (1 - Math.max(left, 0) / eta)));
  return (
    <Paper sx={{ p: 3, display: 'flex', alignItems: 'center', gap: 2.5 }}>
      <Box sx={{ position: 'relative', display: 'inline-flex' }}>
        <CircularProgress variant="determinate" value={100} size={88} thickness={4} sx={{ color: 'divider', position: 'absolute' }} />
        <CircularProgress variant="determinate" value={pct} size={88} thickness={4} />
        <Box sx={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', textAlign: 'center' }}>
          <Box>
            <Typography sx={{ fontWeight: 700, fontSize: 24, lineHeight: 1 }}>{Math.max(left, 0)}</Typography>
            <Typography variant="caption" color="textSecondary">min</Typography>
          </Box>
        </Box>
      </Box>
      <Box>
        <Typography variant="overline" color="textSecondary">Estimated arrival</Typography>
        <Typography variant="h6">{left > 0 ? `About ${left} min` : 'Any minute now'}</Typography>
        <Typography variant="body2" color="textSecondary">~{eta} min total, predicted by our ML model</Typography>
      </Box>
    </Paper>
  );
}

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

  if (error && !o) return <EmptyState icon={ReceiptLongRounded} title="We couldn't load this order" text={error} actionLabel="My orders" actionTo="/orders" />;
  if (!o) return <PageSkeleton />;

  return (
    <Box sx={{ maxWidth: 1000, mx: 'auto' }}>
      <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 1.5, mb: 3 }}>
        <Typography variant="h4" component="h1">Order #{o.order_id}</Typography>
        <StatusChip status={o.status} size="medium" />
        <Box sx={{ flexGrow: 1 }} />
        <Typography variant="body2" color="textSecondary">
          Placed {dateTime(o.placed_at)}{!finished ? ' · updates every 5 s' : ''}
        </Typography>
      </Box>

      <Box sx={{ display: 'grid', gap: 3, gridTemplateColumns: { xs: 'minmax(0, 1fr)', md: 'minmax(0, 1.2fr) minmax(0, 1fr)' }, alignItems: 'start' }}>
        <Stack spacing={3}>
          <Paper sx={{ p: 3 }}>
            <Typography variant="h6" sx={{ mb: 2.5 }}>Order status</Typography>
            <StatusTimeline status={o.status} history={o.history} />
          </Paper>
          {o.status === 'delivered' && user?.role === 'customer' && (
            <Paper sx={{ p: 3 }}>
              <Typography variant="h6" sx={{ mb: 1 }}>Your review</Typography>
              {o.review_rating ? (
                <Stack direction="row" spacing={2} sx={{ alignItems: 'center' }}>
                  <Rating value={o.review_rating} readOnly /> <Typography>{o.review_comment}</Typography>
                </Stack>
              ) : (
                <Stack spacing={2}>
                  <Typography color="textSecondary">How was your food from {o.restaurant_name}?</Typography>
                  <Rating value={rating} onChange={(_, v) => setRating(v || 1)} size="large" />
                  <TextField label="Comment (optional)" value={comment} onChange={(e) => setComment(e.target.value)} multiline minRows={2} />
                  {reviewMsg && <Alert severity="error">{reviewMsg}</Alert>}
                  <Button variant="contained" onClick={sendReview} sx={{ alignSelf: 'flex-start' }}>Submit review</Button>
                </Stack>
              )}
            </Paper>
          )}
        </Stack>

        <Stack spacing={3}>
          <EtaCard o={o} />

          {/* rider + restaurant */}
          <Paper sx={{ p: 3 }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 2 }}>
              <Avatar sx={{ bgcolor: o.rider_name ? 'primary.main' : 'divider', width: 48, height: 48 }}><DeliveryDiningRounded /></Avatar>
              <Box sx={{ flex: 1 }}>
                <Typography variant="overline" color="textSecondary">Your rider</Typography>
                <Typography sx={{ fontWeight: 600 }}>{o.rider_name || 'Assigned when the restaurant accepts'}</Typography>
              </Box>
              {o.rider_phone && (
                <Button variant="outlined" startIcon={<PhoneRounded />} href={`tel:${o.rider_phone}`}>{o.rider_phone}</Button>
              )}
            </Box>
            <Divider sx={{ my: 2 }} />
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 2 }}>
              <Avatar sx={{ bgcolor: 'secondary.main', color: 'text.primary', width: 48, height: 48 }}><StorefrontRounded /></Avatar>
              <Box>
                <Typography variant="overline" color="textSecondary">From</Typography>
                <Typography sx={{ fontWeight: 600 }}>
                  <Link to={`/restaurants/${o.restaurant_id}`} style={{ color: 'inherit' }}>{o.restaurant_name}</Link>, {o.restaurant_area}
                </Typography>
                <Typography variant="body2" color="textSecondary">To {o.address_line1}, {o.address_area}</Typography>
              </Box>
            </Box>
          </Paper>

          {/* receipt */}
          <Paper sx={{ p: 3 }}>
            <Typography variant="h6" sx={{ mb: 1.5 }}>Receipt</Typography>
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.75 }}>
              {o.items.map((i) => <PriceRow key={i.item_id} label={`${i.quantity} × ${i.name}`} amount={i.line_total} />)}
            </Box>
            <Divider sx={{ my: 1.5 }} />
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.75 }}>
              <PriceRow label="Subtotal" amount={o.subtotal} />
              {o.discount > 0 && <PriceRow label={`Discount (${o.promo_code})`} amount={o.discount} minus sx={{ color: 'success.main' }} />}
              <PriceRow label={`Delivery fee (${o.distance_km} km)`} amount={o.delivery_fee} />
            </Box>
            <Divider sx={{ my: 1.5 }} />
            <PriceRow label="Total" amount={o.total} bold sx={{ fontSize: '1.15rem' }} />
            <Typography variant="body2" color="textSecondary" sx={{ mt: 1 }}>
              {PAY_LABEL[o.payment_method] || o.payment_method} · {o.payment_status}
            </Typography>
          </Paper>
        </Stack>
      </Box>
    </Box>
  );
}
