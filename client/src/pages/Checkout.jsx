// Checkout: delivery address (pick or add), promo code, payment method on the
// left; order summary + "Place order" on the right -> POST /api/orders.
import { useEffect, useState } from 'react';
import { Alert, Box, Button, ButtonBase, Collapse, Divider, MenuItem, Paper, TextField, Typography } from '@mui/material';
import CheckCircleRounded from '@mui/icons-material/CheckCircleRounded';
import AddLocationAltOutlined from '@mui/icons-material/AddLocationAltOutlined';
import CreditCardRounded from '@mui/icons-material/CreditCardRounded';
import PhoneIphoneRounded from '@mui/icons-material/PhoneIphoneRounded';
import PaymentsRounded from '@mui/icons-material/PaymentsRounded';
import ShoppingBagOutlined from '@mui/icons-material/ShoppingBagOutlined';
import LocalOfferOutlined from '@mui/icons-material/LocalOfferOutlined';
import { Link, useNavigate } from 'react-router-dom';
import api, { errorText, formatRs } from '../api';
import PriceRow from '../components/PriceRow';
import { EmptyState, PageHeader } from '../components/ui';
import { useCart } from '../cart';

const PAYMENTS = [
  ['card', 'Card', 'Visa / Mastercard', CreditCardRounded],
  ['wallet', 'Wallet', 'JazzCash / Easypaisa', PhoneIphoneRounded],
  ['cash', 'Cash on delivery', 'Pay the rider', PaymentsRounded],
];

// A selectable card (used for addresses and payment methods)
function ChoiceCard({ selected, onClick, children }) {
  return (
    <ButtonBase onClick={onClick} aria-pressed={selected} sx={{
      width: '100%', textAlign: 'left', justifyContent: 'flex-start', alignItems: 'flex-start', p: 1.75, borderRadius: '15px', gap: 1.5,
      border: 2, borderColor: selected ? 'primary.main' : 'divider', bgcolor: selected ? 'rgba(194,73,29,.05)' : 'background.paper',
      transition: 'border-color .15s',
    }}>
      {children}
      <CheckCircleRounded sx={{ ml: 'auto', color: 'primary.main', visibility: selected ? 'visible' : 'hidden' }} />
    </ButtonBase>
  );
}

function Section({ step, title, children }) {
  return (
    <Paper sx={{ p: { xs: 2, sm: 3 } }}>
      <Typography variant="h6" sx={{ mb: 2, display: 'flex', alignItems: 'center', gap: 1.25 }}>
        <Box component="span" sx={{ width: 28, height: 28, borderRadius: '50%', bgcolor: 'primary.main', color: '#fff', display: 'grid', placeItems: 'center', fontSize: 14 }}>{step}</Box>
        {title}
      </Typography>
      {children}
    </Paper>
  );
}

export default function Checkout() {
  const { cart, subtotal, clear } = useCart();
  const navigate = useNavigate();
  const [addresses, setAddresses] = useState([]);
  const [addressId, setAddressId] = useState('');
  const [addrLoaded, setAddrLoaded] = useState(false);
  const [areas, setAreas] = useState([]);
  const [adding, setAdding] = useState(false);
  const [newAddr, setNewAddr] = useState({ label: 'Home', line1: '', area: '' });
  const [addrMsg, setAddrMsg] = useState('');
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
        else setAdding(true);
      })
      .catch((e) => setError(`Could not load your addresses: ${errorText(e)}`))
      .finally(() => setAddrLoaded(true));
    api.get('/restaurants/filters').then((r) => setAreas(r.data.areas)).catch(() => {});
  }, []);

  // A promo is checked for THIS subtotal; changing the cart means re-checking.
  useEffect(() => { setPromo(null); setPromoMsg(''); }, [subtotal]);

  if (!cart.lines.length) {
    return <EmptyState icon={ShoppingBagOutlined} title="Your cart is empty" text="Pick a restaurant and add a few dishes first." actionLabel="Browse restaurants" actionTo="/restaurants" />;
  }

  async function saveAddress(e) {
    e.preventDefault();
    setAddrMsg('');
    try {
      const r = await api.post('/addresses', newAddr);
      setAddresses((list) => [...list, r.data]);
      setAddressId(r.data.address_id);
      setAdding(false);
      setNewAddr({ label: 'Home', line1: '', area: '' });
    } catch (err) {
      setAddrMsg(errorText(err));
    }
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

  const itemCount = cart.lines.reduce((s, l) => s + l.qty, 0);
  return (
    <>
      <PageHeader title="Checkout" subtitle={`${itemCount} item${itemCount > 1 ? 's' : ''} from ${cart.restaurant.name}`} />
      <Box sx={{ display: 'grid', gap: 3, gridTemplateColumns: { xs: 'minmax(0, 1fr)', md: 'minmax(0, 1fr) 380px' }, alignItems: 'start' }}>
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2.5 }}>
          <Section step={1} title="Deliver to">
            {!addrLoaded && <Typography color="textSecondary">Loading your addresses…</Typography>}
            <Box sx={{ display: 'grid', gap: 1.5 }}>
              {addresses.map((a) => (
                <ChoiceCard key={a.address_id} selected={addressId === a.address_id} onClick={() => setAddressId(a.address_id)}>
                  <Box>
                    <Typography sx={{ fontWeight: 600 }}>{a.label}{a.is_default ? ' · default' : ''}</Typography>
                    <Typography variant="body2" color="textSecondary">{a.line1}, {a.area}</Typography>
                  </Box>
                </ChoiceCard>
              ))}
            </Box>
            {addrLoaded && !addresses.length && !error && (
              <Alert severity="warning" sx={{ mt: 1.5 }}>You have no saved delivery address yet. Add one below.</Alert>
            )}
            {!adding && (
              <Button startIcon={<AddLocationAltOutlined />} sx={{ mt: 1.5 }} onClick={() => setAdding(true)}>Add a new address</Button>
            )}
            <Collapse in={adding}>
              <Box component="form" onSubmit={saveAddress} sx={{ mt: 2, p: 2, borderRadius: '15px', bgcolor: 'background.default', display: 'grid', gap: 1.5,
                                                                gridTemplateColumns: { xs: 'minmax(0, 1fr)', sm: '1fr 2fr 1fr' } }}>
                <TextField size="small" label="Label" value={newAddr.label} onChange={(e) => setNewAddr({ ...newAddr, label: e.target.value })} />
                <TextField size="small" label="Street address" placeholder="House 12, Street 4, G-9/2" required
                  value={newAddr.line1} onChange={(e) => setNewAddr({ ...newAddr, line1: e.target.value })} />
                <TextField size="small" select label="Area" required value={newAddr.area} onChange={(e) => setNewAddr({ ...newAddr, area: e.target.value })}>
                  {areas.map((a) => <MenuItem key={a} value={a}>{a}</MenuItem>)}
                </TextField>
                {addrMsg && <Alert severity="error" sx={{ gridColumn: '1 / -1' }}>{addrMsg}</Alert>}
                <Box sx={{ gridColumn: '1 / -1', display: 'flex', gap: 1, justifyContent: 'flex-end' }}>
                  {addresses.length > 0 && <Button onClick={() => setAdding(false)}>Cancel</Button>}
                  <Button type="submit" variant="contained">Save address</Button>
                </Box>
              </Box>
            </Collapse>
          </Section>

          <Section step={2} title="Payment method">
            <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: 'minmax(0, 1fr)', sm: 'repeat(3, 1fr)' } }}>
              {PAYMENTS.map(([value, label, sub, Icon]) => (
                <ChoiceCard key={value} selected={payment === value} onClick={() => setPayment(value)}>
                  <Box>
                    <Icon color={payment === value ? 'primary' : 'action'} />
                    <Typography sx={{ fontWeight: 600, mt: 0.5 }}>{label}</Typography>
                    <Typography variant="body2" color="textSecondary">{sub}</Typography>
                  </Box>
                </ChoiceCard>
              ))}
            </Box>
          </Section>

          <Section step={3} title="Promo code">
            <Box sx={{ display: 'flex', gap: 1 }}>
              <TextField size="small" placeholder="e.g. WELCOME10" aria-label="Promo code" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())}
                error={Boolean(promoMsg)} sx={{ flex: 1, maxWidth: 320 }}
                slotProps={{ input: { startAdornment: <LocalOfferOutlined fontSize="small" sx={{ mr: 1, color: 'text.secondary' }} /> } }} />
              <Button variant="outlined" onClick={applyPromo} disabled={!code}>Apply</Button>
            </Box>
            {promo && <Alert severity="success" sx={{ mt: 1.5 }}>{promo.code} applied: you save {formatRs(promo.discount)}.</Alert>}
            {promoMsg && <Alert severity="error" sx={{ mt: 1.5 }}>{promoMsg}</Alert>}
          </Section>
        </Box>

        {/* order summary */}
        <Paper sx={{ p: 3, position: { md: 'sticky' }, top: 88 }}>
          <Typography variant="h6">Order summary</Typography>
          <Typography variant="body2" color="textSecondary" sx={{ mb: 2 }}>{cart.restaurant.name}</Typography>
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
            {cart.lines.map((l) => <PriceRow key={l.item_id} label={`${l.qty} × ${l.name}`} amount={l.qty * l.price} />)}
          </Box>
          <Divider sx={{ my: 2 }} />
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.75 }}>
            <PriceRow label="Subtotal" amount={subtotal} />
            {promo && <PriceRow label={`Discount (${promo.code})`} amount={promo.discount} minus sx={{ color: 'success.main' }} />}
            <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 2, color: 'text.secondary' }}>
              <span>Delivery fee</span>{' '}<span>Rs 50 + Rs 15/km</span>
            </Box>
          </Box>
          <Divider sx={{ my: 2 }} />
          <PriceRow label="To pay (before delivery)" amount={subtotal - (promo?.discount || 0)} bold sx={{ fontSize: '1.1rem' }} />
          <Typography variant="body2" color="textSecondary" sx={{ mt: 1 }}>
            Delivery fee: Rs 50 + Rs 15 per km, calculated from the distance when you place the order.
          </Typography>
          {error && <Alert severity="error" sx={{ mt: 2 }}>{error}</Alert>}
          <Button fullWidth size="large" variant="contained" sx={{ mt: 2.5 }} onClick={placeOrder} disabled={busy || !addressId}>
            {busy ? 'Placing…' : 'Place order'}
          </Button>
          <Button fullWidth component={Link} to={`/restaurants/${cart.restaurant.restaurant_id}`} sx={{ mt: 1 }}>Back to menu</Button>
        </Paper>
      </Box>
    </>
  );
}
