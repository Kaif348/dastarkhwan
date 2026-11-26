// Restaurant page: hero banner, menu sections, sticky cart (desktop) or a
// bottom bar (mobile), "People also ordered" and the estimated delivery time.
import { useEffect, useState } from 'react';
import { Alert, Box, Button, Card, CardActionArea, Chip, Divider, Paper, Typography } from '@mui/material';
import ScheduleRounded from '@mui/icons-material/ScheduleRounded';
import PlaceOutlined from '@mui/icons-material/PlaceOutlined';
import AddRounded from '@mui/icons-material/AddRounded';
import { useNavigate, useParams } from 'react-router-dom';
import api, { errorText, formatRs } from '../api';
import PriceRow from '../components/PriceRow';
import RestaurantCover from '../components/RestaurantCover';
import { EmptyState, PageSkeleton, QtyStepper, RatingBadge } from '../components/ui';
import { categoryEmoji, itemDescription } from '../itemInfo';
import { useAuth } from '../auth';
import { useCart } from '../cart';

const slug = (s) => `cat-${String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;

export default function RestaurantMenu() {
  const { id } = useParams();
  const { user } = useAuth();
  const { cart, add, change, subtotal, count } = useCart();
  const navigate = useNavigate();
  const [r, setR] = useState(null);
  const [error, setError] = useState('');
  const [recs, setRecs] = useState([]);
  const [eta, setEta] = useState(null);

  useEffect(() => {
    api.get(`/restaurants/${id}`).then((res) => setR(res.data)).catch((e) => setError(errorText(e)));
  }, [id]);

  // Only show this restaurant's cart lines here.
  const lines = cart.restaurant?.restaurant_id === Number(id) ? cart.lines : [];
  const cartIds = lines.map((l) => l.item_id).join(',');
  const cartCount = lines.reduce((s, l) => s + l.qty, 0);
  const qtyOf = (itemId) => lines.find((l) => l.item_id === itemId)?.qty || 0;

  // "People also ordered" for whatever is in the cart.
  useEffect(() => {
    if (!cartIds) { setRecs([]); return; }
    api.get('/recommendations', { params: { items: cartIds } }).then((res) => setRecs(res.data)).catch(() => setRecs([]));
  }, [cartIds]);

  // Delivery estimate (needs a customer login for the address).
  useEffect(() => {
    if (user?.role !== 'customer') return;
    api.post('/delivery-estimate', { restaurant_id: Number(id), items_count: Math.max(cartCount, 1) })
      .then((res) => setEta(res.data)).catch(() => setEta(null));
  }, [id, user, cartCount]);

  if (error) return <EmptyState emoji="😕" title="We couldn't open this restaurant" text={error} actionLabel="Back to restaurants" actionTo="/restaurants" />;
  if (!r) return <PageSkeleton />;

  const canOrder = r.is_open && r.is_active;
  // The API sorts the menu by menu_category.sort_order, so groups appear in that order.
  const byCat = r.menu.reduce((acc, m) => ({ ...acc, [m.category_label]: [...(acc[m.category_label] || []), m] }), {});
  const cartSubtotal = lines.length ? subtotal : 0;
  const belowMin = cartSubtotal < r.min_order;
  const goCheckout = () => navigate(user ? '/checkout' : '/login', { state: { from: '/checkout' } });
  const otherCart = cart.restaurant && cart.restaurant.restaurant_id !== Number(id) && count > 0;

  const cartPanel = (
    <Paper sx={{ p: 2.5 }}>
      <Typography variant="h6">Your cart</Typography>
      {otherCart && <Alert severity="info" sx={{ my: 1 }}>Your cart has items from {cart.restaurant.name}. Adding here starts a new cart.</Alert>}
      {lines.length === 0 ? (
        <Box sx={{ textAlign: 'center', py: 3, color: 'text.secondary' }}>
          <Box sx={{ fontSize: 36 }} aria-hidden>🛍️</Box>
          <Typography>Your cart is empty. Add something tasty!</Typography>
        </Box>
      ) : (
        <Box sx={{ my: 1.5, display: 'flex', flexDirection: 'column', gap: 1.5 }}>
          {lines.map((l) => (
            <Box key={l.item_id} sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
              <QtyStepper qty={l.qty} onMinus={() => change(l.item_id, -1)} onPlus={() => change(l.item_id, 1)} />
              <PriceRow label={l.name} amount={l.qty * l.price} sx={{ flex: 1, fontSize: '.95rem' }} />
            </Box>
          ))}
        </Box>
      )}
      <Divider sx={{ my: 1.5 }} />
      <PriceRow label="Subtotal" amount={cartSubtotal} bold />
      {lines.length > 0 && belowMin && (
        <Alert severity="warning" sx={{ mt: 1.5 }}>Add {formatRs(r.min_order - cartSubtotal)} more to reach the minimum order.</Alert>
      )}
      <Button fullWidth size="large" variant="contained" sx={{ mt: 2 }} disabled={!lines.length || belowMin || !canOrder} onClick={goCheckout}>
        {user ? 'Checkout' : 'Log in to order'}
      </Button>
    </Paper>
  );

  return (
    <>
      {/* hero */}
      <Card sx={{ mb: 3 }}>
        <RestaurantCover id={r.restaurant_id} cuisine={r.cuisine} height={{ xs: 150, sm: 190 }} emojiSize={96} sx={{ pr: { xs: 3, sm: 6 } }} />
        <Box sx={{ p: { xs: 2.5, sm: 3 }, display: 'flex', flexWrap: 'wrap', gap: 2, justifyContent: 'space-between', alignItems: 'flex-end' }}>
          <Box>
            <Typography variant="h3" component="h1">{r.name}</Typography>
            <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 2, mt: 1, color: 'text.secondary', alignItems: 'center' }}>
              <RatingBadge value={r.rating_avg} count={r.rating_count} size="medium" />
              <Typography sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}><PlaceOutlined fontSize="small" /> {r.area}</Typography>
              <Typography>{r.cuisines}</Typography>
            </Box>
          </Box>
          <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
            <Chip label={r.is_open ? 'Open now' : `Closed · opens ${r.opens_at.slice(0, 5)}`} color={r.is_open ? 'success' : 'default'} />
            <Chip variant="outlined" label={`Minimum order ${formatRs(r.min_order)}`} />
            {eta && (
              <Chip color="secondary" icon={<ScheduleRounded />}
                label={`Delivery ~${eta.minutes} min (${eta.source === 'ml' ? 'ML model' : 'estimate'}, ${eta.distance_km} km)`} />
            )}
          </Box>
        </Box>
      </Card>
      {!canOrder && <Alert severity="warning" sx={{ mb: 2 }}>This restaurant is not taking orders right now. You can still browse the menu.</Alert>}

      <Box sx={{ display: 'grid', gap: 3, gridTemplateColumns: { xs: 'minmax(0, 1fr)', md: 'minmax(0, 1fr) 340px' }, alignItems: 'start' }}>
        <Box>
          {/* section shortcuts */}
          <Box sx={{ display: 'flex', gap: 1, mb: 2, overflowX: 'auto' }}>
            {Object.keys(byCat).map((cat) => (
              <Chip key={cat} label={cat} clickable component="a" href={`#${slug(cat)}`} sx={{ bgcolor: 'background.paper', border: 1, borderColor: 'divider' }} />
            ))}
          </Box>
          {Object.entries(byCat).map(([cat, items]) => (
            <Paper key={cat} id={slug(cat)} sx={{ mb: 2.5, overflow: 'hidden', scrollMarginTop: 90 }}>
              <Typography variant="h5" sx={{ px: 2.5, pt: 2.5, pb: 1 }}>{cat}</Typography>
              {items.map((m, i) => {
                const q = qtyOf(m.item_id);
                return (
                  <Box key={m.item_id} sx={{ display: 'flex', alignItems: 'center', gap: { xs: 1.5, sm: 2 }, px: { xs: 2, sm: 2.5 }, py: 1.75,
                                             borderTop: i ? 1 : 0, borderColor: 'divider', opacity: m.is_available ? 1 : 0.5 }}>
                    {/* emoji tile: hidden on phones to leave room for the name */}
                    <Box sx={{ width: 52, height: 52, borderRadius: '15px', bgcolor: 'background.default', display: { xs: 'none', sm: 'grid' }, placeItems: 'center',
                               fontSize: 26, flexShrink: 0 }} aria-hidden>{categoryEmoji(m.category)}</Box>
                    <Box sx={{ flex: 1, minWidth: 0 }}>
                      <PriceRow label={<Typography component="span" sx={{ fontWeight: 600 }}>{m.name}</Typography>} amount={m.price} />
                      <Typography variant="body2" color="text.secondary" sx={{ mt: 0.25 }}>
                        {m.is_available ? itemDescription(m.name, m.category) : 'Sold out today'}
                      </Typography>
                    </Box>
                    <Box sx={{ width: { xs: 'auto', sm: 110 }, display: 'flex', justifyContent: 'flex-end', flexShrink: 0 }}>
                      {q > 0 ? (
                        <QtyStepper qty={q} onMinus={() => change(m.item_id, -1)} onPlus={() => add(r, m)} disabled={!canOrder} />
                      ) : (
                        <Button variant="outlined" size="small" startIcon={<AddRounded />} disabled={!m.is_available || !canOrder}
                          onClick={() => add(r, m)} sx={{ borderRadius: 999 }}>
                          {m.is_available ? 'Add' : 'Sold out'}
                        </Button>
                      )}
                    </Box>
                  </Box>
                );
              })}
            </Paper>
          ))}
        </Box>

        {/* sidebar: sticky on desktop, below the menu on mobile */}
        <Box sx={{ position: { md: 'sticky' }, top: 88, display: 'flex', flexDirection: 'column', gap: 2.5, pb: { xs: 10, md: 0 } }}>
          {cartPanel}
          {recs.length > 0 && (
            <Box>
              <Typography variant="h6" sx={{ mb: 1 }}>People also ordered</Typography>
              <Box sx={{ display: 'grid', gap: 1.5 }}>
                {recs.map((m) => (
                  <Card key={m.item_id}>
                    <CardActionArea disabled={!canOrder} onClick={() => add(r, m)} sx={{ p: 1.5, display: 'flex', gap: 1.5, alignItems: 'center', justifyContent: 'flex-start' }}>
                      <Box sx={{ width: 44, height: 44, borderRadius: '12px', bgcolor: 'rgba(233,162,59,.18)', display: 'grid', placeItems: 'center', fontSize: 22 }} aria-hidden>
                        {categoryEmoji(m.category)}
                      </Box>
                      <Box sx={{ flex: 1, minWidth: 0 }}>
                        <PriceRow label={<Typography component="span" sx={{ fontWeight: 600 }}>{m.name}</Typography>} amount={m.price} />
                        <Typography variant="caption" color="text.secondary">{Math.round(m.confidence * 100)}% of carts with your items</Typography>
                      </Box>
                      <Box sx={{ width: 32, height: 32, borderRadius: '50%', bgcolor: 'primary.main', color: '#fff', display: 'grid', placeItems: 'center', flexShrink: 0 }}>
                        <AddRounded fontSize="small" />
                      </Box>
                    </CardActionArea>
                  </Card>
                ))}
              </Box>
            </Box>
          )}
        </Box>
      </Box>

      {/* mobile bottom bar */}
      {lines.length > 0 && (
        <Paper elevation={8} sx={{ display: { xs: 'flex', md: 'none' }, position: 'fixed', left: 12, right: 12, bottom: 12, zIndex: 1100,
                                   p: 1.5, alignItems: 'center', gap: 2, borderRadius: '20px' }}>
          <Box sx={{ flex: 1 }}>
            <Typography variant="body2" color="text.secondary">{cartCount} item{cartCount > 1 ? 's' : ''}</Typography>{' '}
            <Typography sx={{ fontWeight: 700 }}>{formatRs(cartSubtotal)}</Typography>
          </Box>
          <Button variant="contained" size="large" disabled={belowMin || !canOrder} onClick={goCheckout}>
            {belowMin ? `Min ${formatRs(r.min_order)}` : 'Checkout'}
          </Button>
        </Paper>
      )}
    </>
  );
}
