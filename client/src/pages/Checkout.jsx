// Checkout: delivery address, promo code, payment method -> POST /api/orders.
import { useEffect, useState } from 'react';
import { Alert, Box, Button, Divider, FormControlLabel, MenuItem, Paper, Radio, RadioGroup, Stack, TextField, Typography } from '@mui/material';
import { Link, useNavigate } from 'react-router-dom';
import api, { errorText, money } from '../api';
import { useCart } from '../cart';

export default function Checkout() {
  const { cart, subtotal, clear } = useCart();
  const navigate = useNavigate();
  const [addresses, setAddresses] = useState([]);
  const [addressId, setAddressId] = useState('');
  const [addrLoaded, setAddrLoaded] = useState(false);
  const [code, setCode] = useState('');
  const [promo, setPromo] = useState(null);        // { code, discount } once validated
  const [promoMsg, setPromoMsg] = useState('');
  const [payment, setPayment] = useState('card');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    // Default address comes first (the API orders by is_default DESC).
    api.get('/addresses')
      .then((r) => {
        setAddresses(r.data);
        if (r.data.length) setAddressId(r.data[0].address_id);
      })
      .catch((e) => setError(`Could not load your addresses: ${errorText(e)}`))
      .finally(() => setAddrLoaded(true));
  }, []);

  // A promo is checked for THIS subtotal; changing the cart means re-checking.
  useEffect(() => { setPromo(null); setPromoMsg(''); }, [subtotal]);

  if (!cart.lines.length) {
    return <Alert severity="info">Your cart is empty. <Link to="/restaurants">Browse restaurants</Link></Alert>;
  }

  async function applyPromo() {
    setPromo(null); setPromoMsg('');
    try {
      const r = await api.post('/promos/validate', { code, restaurant_id: cart.restaurant.restaurant_id, subtotal });
      setPromo(r.data);
    } catch (e) {
      setPromoMsg(errorText(e));
    }
  }

  async function placeOrder() {
    setError(''); setBusy(true);
    try {
      const r = await api.post('/orders', {
        restaurant_id: cart.restaurant.restaurant_id,
        address_id: addressId,
        items: cart.lines.map((l) => ({ item_id: l.item_id, qty: l.qty })),
        promo_code: promo?.code || null,
        payment_method: payment,
      });
      clear();
      navigate(`/orders/${r.data.order_id}`);
    } catch (e) {
      setError(errorText(e));       // e.g. "Restaurant is closed", "Item 12 is not available right now"
    } finally {
      setBusy(false);
    }
  }

  return (
    <Box sx={{ maxWidth: 720, mx: 'auto' }}>
      <Typography variant="h4" gutterBottom>Checkout</Typography>
      <Paper sx={{ p: 3 }}>
        <Typography variant="h6">{cart.restaurant.name}</Typography>
        {cart.lines.map((l) => (
          <Stack key={l.item_id} direction="row" justifyContent="space-between">
            <span>{l.qty} × {l.name}</span><span>{money(l.qty * l.price)}</span>
          </Stack>
        ))}
        <Divider sx={{ my: 2 }} />

        <TextField select fullWidth label="Deliver to" value={addressId} onChange={(e) => setAddressId(e.target.value)} sx={{ mb: 2 }}>
          {addresses.map((a) => <MenuItem key={a.address_id} value={a.address_id}>{a.label}: {a.line1}, {a.area}</MenuItem>)}
        </TextField>
        {addrLoaded && !addresses.length && !error && (
          <Alert severity="warning" sx={{ mb: 2 }}>You have no saved delivery address, so an order cannot be placed.</Alert>
        )}

        <Stack direction="row" spacing={1} alignItems="flex-start">
          <TextField label="Promo code" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} size="small" />
          <Button variant="outlined" onClick={applyPromo} disabled={!code}>Apply</Button>
        </Stack>
        {promo && <Alert severity="success" sx={{ mt: 1 }}>{promo.code}: −{money(promo.discount)}</Alert>}
        {promoMsg && <Alert severity="warning" sx={{ mt: 1 }}>{promoMsg}</Alert>}

        <Typography sx={{ mt: 2 }}>Payment method</Typography>
        <RadioGroup row value={payment} onChange={(e) => setPayment(e.target.value)}>
          <FormControlLabel value="card" control={<Radio />} label="Card" />
          <FormControlLabel value="wallet" control={<Radio />} label="Wallet (JazzCash / Easypaisa)" />
          <FormControlLabel value="cash" control={<Radio />} label="Cash on delivery" />
        </RadioGroup>

        <Divider sx={{ my: 2 }} />
        <Stack direction="row" justifyContent="space-between"><span>Subtotal</span><span>{money(subtotal)}</span></Stack>
        {promo && <Stack direction="row" justifyContent="space-between"><span>Discount</span><span>−{money(promo.discount)}</span></Stack>}
        <Typography variant="body2" color="text.secondary">Delivery fee: Rs 50 + Rs 15 per km, calculated from the distance when you place the order.</Typography>

        {error && <Alert severity="error" sx={{ mt: 2 }}>{error}</Alert>}
        <Button fullWidth size="large" variant="contained" sx={{ mt: 2 }} onClick={placeOrder} disabled={busy || !addressId}>
          {busy ? 'Placing…' : 'Place order'}
        </Button>
      </Paper>
    </Box>
  );
}
