// Restaurant menu + cart, "People also ordered" and estimated delivery time.
import { useEffect, useState } from 'react';
import { Alert, Box, Button, Chip, Divider, IconButton, List, ListItem, Paper, Stack, Typography } from '@mui/material';
import { useNavigate, useParams } from 'react-router-dom';
import api, { errorText, formatRs } from '../api';
import PriceRow from '../components/PriceRow';
import { useAuth } from '../auth';
import { useCart } from '../cart';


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

  if (error) return <Alert severity="error">{error}</Alert>;
  if (!r) return <Typography>Loading…</Typography>;

  const canOrder = r.is_open && r.is_active;
  // The API sorts the menu by menu_category.sort_order, so groups appear in that order.
  const byCat = r.menu.reduce((acc, m) => ({ ...acc, [m.category_label]: [...(acc[m.category_label] || []), m] }), {});
  const belowMin = subtotal < r.min_order;

  return (
    <Box sx={{ display: 'grid', gap: 3, gridTemplateColumns: { xs: '1fr', md: '2fr 1fr' }, alignItems: 'start' }}>
      <Box>
        <Typography variant="h4">{r.name}</Typography>
        <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap', my: 1 }} useFlexGap>
          <Chip label={`${r.cuisines} · ${r.area}`} />
          <Chip label={r.is_open ? 'Open now' : `Closed (opens ${r.opens_at.slice(0, 5)})`} color={r.is_open ? 'success' : 'default'} />
          {r.rating_avg && <Chip label={`★ ${r.rating_avg} (${r.rating_count} reviews)`} />}
          {r.min_order > 0 && <Chip variant="outlined" label={`Minimum order ${formatRs(r.min_order)}`} />}
          {eta && <Chip color="secondary" label={`Delivery ~${eta.minutes} min (${eta.source === 'ml' ? 'ML model' : 'estimate'}, ${eta.distance_km} km)`} />}
        </Stack>
        {!canOrder && <Alert severity="warning" sx={{ mb: 2 }}>This restaurant is not taking orders right now.</Alert>}
        {Object.entries(byCat).map(([cat, items]) => (
          <Paper key={cat} sx={{ p: 2, mb: 2 }}>
            <Typography variant="h6">{cat}</Typography>
            <List dense>
              {items.map((m) => (
                // name left, price right-aligned, then the Add button
                <ListItem key={m.item_id} divider sx={{ gap: 2 }}>
                  <PriceRow label={m.name} amount={m.price} sx={{ flex: 1, opacity: m.is_available ? 1 : 0.5 }} />
                  <Button size="small" variant="outlined" sx={{ minWidth: 84 }} disabled={!m.is_available || !canOrder} onClick={() => add(r, m)}>
                    {m.is_available ? 'Add' : 'Sold out'}
                  </Button>
                </ListItem>
              ))}
            </List>
          </Paper>
        ))}
      </Box>

      <Box sx={{ position: { md: 'sticky' }, top: 80 }}>
        <Paper sx={{ p: 2 }}>
          <Typography variant="h6">Your cart</Typography>
          {cart.restaurant && cart.restaurant.restaurant_id !== Number(id) && count > 0 && (
            <Alert severity="info" sx={{ my: 1 }}>Your cart has items from {cart.restaurant.name}. Adding here starts a new cart.</Alert>
          )}
          {lines.length === 0 ? (
            <Typography color="text.secondary" sx={{ my: 2 }}>Empty. Add something tasty!</Typography>
          ) : (
            <List dense>
              {lines.map((l) => (
                // [−] qty [+]  name ........ line total
                <ListItem key={l.item_id} disableGutters>
                  <IconButton size="small" onClick={() => change(l.item_id, -1)}>−</IconButton>
                  <Typography sx={{ mx: 1 }}>{l.qty}</Typography>
                  <IconButton size="small" onClick={() => change(l.item_id, 1)}>+</IconButton>
                  <PriceRow label={l.name} amount={l.qty * l.price} sx={{ flex: 1, ml: 1 }} />
                </ListItem>
              ))}
            </List>
          )}
          <Divider sx={{ my: 1 }} />
          <PriceRow label="Subtotal" amount={lines.length ? subtotal : 0} bold />
          {lines.length > 0 && belowMin && (
            <Alert severity="warning" sx={{ mt: 1 }}>Add {formatRs(r.min_order - subtotal)} more to reach the minimum order.</Alert>
          )}
          <Button fullWidth variant="contained" sx={{ mt: 2 }} disabled={!lines.length || belowMin || !canOrder}
            onClick={() => navigate(user ? '/checkout' : '/login', { state: { from: '/checkout' } })}>
            {user ? 'Checkout' : 'Log in to order'}
          </Button>
        </Paper>

        {recs.length > 0 && (
          <Paper sx={{ p: 2, mt: 2 }}>
            <Typography variant="h6">People also ordered</Typography>
            <List dense>
              {recs.map((m) => (
                <ListItem key={m.item_id} disableGutters sx={{ gap: 1, alignItems: 'flex-start' }}>
                  <Box sx={{ flex: 1 }}>
                    <PriceRow label={m.name} amount={m.price} />
                    <Typography variant="caption" color="text.secondary">
                      {Math.round(m.confidence * 100)}% of carts with your items
                    </Typography>
                  </Box>
                  <Button size="small" disabled={!canOrder} onClick={() => add(r, m)}>Add</Button>
                </ListItem>
              ))}
            </List>
          </Paper>
        )}
      </Box>
    </Box>
  );
}
