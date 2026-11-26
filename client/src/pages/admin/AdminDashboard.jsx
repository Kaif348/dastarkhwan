// Admin dashboard: KPI cards + charts, all fed by the reporting views.
// Chart colours come from the theme palette (CHART in theme.js).
import { useEffect, useState } from 'react';
import { Alert, Box, Card, Paper, Skeleton, Table, TableBody, TableCell, TableHead, TableRow, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import PaymentsRounded from '@mui/icons-material/PaymentsRounded';
import ReceiptLongRounded from '@mui/icons-material/ReceiptLongRounded';
import ShoppingBasketRounded from '@mui/icons-material/ShoppingBasketRounded';
import CancelRounded from '@mui/icons-material/CancelRounded';
import TimerRounded from '@mui/icons-material/TimerRounded';
import StorefrontRounded from '@mui/icons-material/StorefrontRounded';
import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import api, { dateOnly, dayMonth, errorText, formatRs, moneyShort } from '../../api';
import { COLORS, CHART } from '../../theme';
import { PageHeader } from '../../components/ui';

const AXIS = { fontSize: 12, fill: COLORS.muted };
const GRID = { strokeDasharray: '3 3', stroke: COLORS.line };
const TIP = { contentStyle: { borderRadius: '50px', border: `1px solid ${COLORS.line}` } };

function Kpi({ icon: Icon, color, label, value, hint }) {
  return (
    <Card sx={{ p: 2.25, display: 'flex', flexDirection: 'column', gap: 1.5, height: '100%' }}>
      <Box sx={{ width: 42, height: 42, borderRadius: '12px', display: 'grid', placeItems: 'center', bgcolor: `${color}1F`, color, flexShrink: 0 }}>
        <Icon />
      </Box>
      <Box sx={{ minWidth: 0 }}>
        {/* the {' '} only keeps copied text readable ("Avg order value Rs 2,663") */}
        <Typography variant="body2" color="text.secondary">{label}</Typography>{' '}
        <Typography variant="h5" sx={{ fontWeight: 700, whiteSpace: 'nowrap' }}>{value}</Typography>{' '}
        {hint && <Typography variant="caption" color="text.secondary">{hint}</Typography>}
      </Box>
    </Card>
  );
}

function ChartBox({ title, subtitle, height = 260, children }) {
  return (
    <Paper sx={{ p: 2.5 }}>
      <Typography variant="h6">{title}</Typography>
      {subtitle && <Typography variant="body2" color="text.secondary">{subtitle}</Typography>}
      <Box sx={{ height, mt: 1.5 }}><ResponsiveContainer width="100%" height="100%">{children}</ResponsiveContainer></Box>
    </Paper>
  );
}

export default function AdminDashboard() {
  const [days, setDays] = useState(30);
  const [kpi, setKpi] = useState(null);
  const [daily, setDaily] = useState([]);
  const [hourly, setHourly] = useState([]);
  const [top, setTop] = useState([]);
  const [items, setItems] = useState([]);
  const [acc, setAcc] = useState({ overall: {}, daily: [] });
  const [error, setError] = useState('');

  useEffect(() => {
    Promise.all([
      api.get('/admin/kpis'), api.get('/admin/sales-daily', { params: { days } }), api.get('/admin/orders-hourly'),
      api.get('/admin/top-restaurants', { params: { limit: 8 } }), api.get('/admin/top-items', { params: { limit: 8 } }),
      api.get('/admin/delivery-accuracy', { params: { days } }),
    ]).then(([k, d, h, t, i, a]) => {
      setKpi(k.data); setDaily(d.data); setHourly(h.data); setTop(t.data); setItems(i.data); setAcc(a.data);
    }).catch((e) => setError(errorText(e)));
  }, [days]);

  if (error) return <Alert severity="error">{error}</Alert>;
  const rsTip = (v) => formatRs(v);            // tooltip: 'Rs 1,234,567'

  return (
    <>
      <PageHeader title="Admin dashboard" subtitle="Platform performance across Islamabad and Rawalpindi"
        actions={
          <ToggleButtonGroup size="small" exclusive value={days} onChange={(_, v) => v && setDays(v)} sx={{ bgcolor: 'background.paper' }}>
            {[14, 30, 90].map((d) => <ToggleButton key={d} value={d}>{d} days</ToggleButton>)}
          </ToggleButtonGroup>
        } />

      {!kpi ? (
        <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: 'repeat(2, minmax(0, 1fr))', md: 'repeat(3, minmax(0, 1fr))', lg: 'repeat(6, minmax(0, 1fr))' }, mb: 3 }}>
          {Array.from({ length: 6 }, (_, i) => <Skeleton key={i} variant="rounded" height={96} sx={{ borderRadius: '20px' }} />)}
        </Box>
      ) : (
        <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: 'repeat(2, minmax(0, 1fr))', md: 'repeat(3, minmax(0, 1fr))', lg: 'repeat(6, minmax(0, 1fr))' }, mb: 3 }}>
          {/* the full revenue (Rs 250,882,692) is too wide for a card: short value, exact one below */}
          <Kpi icon={PaymentsRounded} color={COLORS.terracotta} label="Revenue (delivered)" value={moneyShort(kpi.revenue)} hint={`${formatRs(kpi.revenue)}, all time`} />
          <Kpi icon={ReceiptLongRounded} color={COLORS.charcoal} label="Orders" value={kpi.order_count.toLocaleString('en-PK')} hint={`${kpi.delivered_orders.toLocaleString('en-PK')} delivered`} />
          <Kpi icon={ShoppingBasketRounded} color={COLORS.saffron} label="Avg order value" value={formatRs(kpi.avg_order_value)} />
          <Kpi icon={CancelRounded} color={COLORS.red} label="Cancellation rate" value={`${kpi.cancellation_rate_pct}%`} />
          <Kpi icon={TimerRounded} color={COLORS.green} label="Avg delivery time" value={`${kpi.avg_delivery_minutes} min`} />
          <Kpi icon={StorefrontRounded} color="#1F6F78" label="Active restaurants" value={kpi.active_restaurants} hint={`${kpi.ordering_customers.toLocaleString('en-PK')} customers`} />
        </Box>
      )}

      <Box sx={{ display: 'grid', gap: 3 }}>
        <ChartBox title="Revenue per day" subtitle={`Delivered orders, last ${days} days`}>
          <LineChart data={daily}>
            <CartesianGrid {...GRID} />
            <XAxis dataKey="sales_date" tickFormatter={dayMonth} tick={AXIS} />
            <YAxis tickFormatter={moneyShort} width={70} tick={AXIS} />
            <Tooltip formatter={rsTip} labelFormatter={dateOnly} {...TIP} />
            <Line type="monotone" dataKey="revenue" name="Revenue" stroke={CHART[0]} dot={false} strokeWidth={2.5} isAnimationActive={false} />
          </LineChart>
        </ChartBox>

        <Box sx={{ display: 'grid', gap: 3, gridTemplateColumns: { xs: 'minmax(0, 1fr)', md: '1fr 1fr' } }}>
          <ChartBox title="Orders by hour of day" subtitle="Lunch and dinner peaks (PKT)">
            <BarChart data={hourly}>
              <CartesianGrid {...GRID} vertical={false} />
              <XAxis dataKey="hour_of_day" tick={AXIS} />
              <YAxis tick={AXIS} tickFormatter={(v) => v.toLocaleString('en-PK')} width={56} />
              <Tooltip {...TIP} formatter={(v) => v.toLocaleString('en-PK')} labelFormatter={(h) => `${h}:00`} />
              <Bar dataKey="orders" name="Orders" fill={CHART[1]} radius={[4, 4, 0, 0]} isAnimationActive={false} />
            </BarChart>
          </ChartBox>
          <ChartBox title="Cancellation rate per day" subtitle="% of orders cancelled">
            <LineChart data={daily}>
              <CartesianGrid {...GRID} />
              <XAxis dataKey="sales_date" tickFormatter={dayMonth} tick={AXIS} />
              <YAxis tick={AXIS} unit="%" width={48} />
              <Tooltip labelFormatter={dateOnly} {...TIP} />
              <Line type="monotone" dataKey="cancel_rate_pct" name="Cancelled %" stroke={COLORS.red} dot={false} strokeWidth={2} isAnimationActive={false} />
            </LineChart>
          </ChartBox>
        </Box>

        <ChartBox title="Predicted vs actual delivery minutes"
          subtitle={`Daily average · overall MAE: ML model ${acc.overall.mae_model ?? '–'} min, formula ${acc.overall.mae_formula ?? '–'} min`}>
          <LineChart data={acc.daily}>
            <CartesianGrid {...GRID} />
            <XAxis dataKey="sales_date" tickFormatter={dayMonth} tick={AXIS} />
            <YAxis tick={AXIS} width={40} />
            <Tooltip labelFormatter={dateOnly} {...TIP} />
            <Legend />
            <Line type="monotone" dataKey="avg_actual" name="Actual" stroke={CHART[3]} dot={false} strokeWidth={2.5} isAnimationActive={false} />
            <Line type="monotone" dataKey="avg_model" name="ML model" stroke={CHART[0]} dot={false} strokeWidth={2} connectNulls isAnimationActive={false} />
            <Line type="monotone" dataKey="avg_formula" name="Formula (18 + 2.6·km)" stroke={CHART[4]} dot={false} strokeDasharray="5 4" isAnimationActive={false} />
          </LineChart>
        </ChartBox>

        <Box sx={{ display: 'grid', gap: 3, gridTemplateColumns: { xs: 'minmax(0, 1fr)', md: '3fr 2fr' } }}>
          <ChartBox title="Top restaurants by revenue" height={320}>
            <BarChart data={top} layout="vertical" margin={{ left: 10 }}>
              <CartesianGrid {...GRID} horizontal={false} />
              <XAxis type="number" tickFormatter={moneyShort} tick={AXIS} />
              <YAxis type="category" dataKey="name" width={160} tick={AXIS} />
              <Tooltip formatter={rsTip} {...TIP} />
              <Bar dataKey="revenue" name="Revenue" fill={CHART[0]} radius={[0, 4, 4, 0]} isAnimationActive={false} />
            </BarChart>
          </ChartBox>
          <Paper sx={{ p: 2.5 }}>
            <Typography variant="h6" sx={{ mb: 1 }}>Top items</Typography>
            <Table size="small">
              <TableHead><TableRow><TableCell>#</TableCell><TableCell>Item</TableCell><TableCell align="right">Units</TableCell></TableRow></TableHead>
              <TableBody>
                {items.map((i) => (
                  <TableRow key={i.item_id}>
                    <TableCell sx={{ fontWeight: 700, color: 'primary.main' }}>{i.sales_rank}</TableCell>
                    <TableCell>
                      <Typography variant="body2" sx={{ fontWeight: 600 }}>{i.item_name}</Typography>
                      <Typography variant="caption" color="text.secondary">{i.restaurant_name}</Typography>
                    </TableCell>
                    <TableCell align="right">{i.units_sold.toLocaleString('en-PK')}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Paper>
        </Box>
      </Box>
    </>
  );
}
