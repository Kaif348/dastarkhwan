// Admin dashboard: KPI cards + charts, all fed by the reporting views.
import { useEffect, useState } from 'react';
import { Alert, Box, Card, CardContent, Paper, Stack, Table, TableBody, TableCell, TableHead, TableRow, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import api, { dateOnly, dayMonth, errorText, formatRs, moneyShort } from '../../api';

function Kpi({ label, value, hint }) {
  return (
    <Card>
      <CardContent>
        {/* label above the value; the {' '} only keeps copied text readable ("Avg order value Rs 2,663") */}
        <Typography variant="body2" color="text.secondary">{label}</Typography>{' '}
        <Typography variant="h5" sx={{ fontWeight: 700 }}>{value}</Typography>{' '}
        {hint && <Typography variant="caption" color="text.secondary">{hint}</Typography>}
      </CardContent>
    </Card>
  );
}

function ChartBox({ title, children, height = 260 }) {
  return (
    <Paper sx={{ p: 2 }}>
      <Typography variant="h6" gutterBottom>{title}</Typography>
      <Box sx={{ height }}><ResponsiveContainer width="100%" height="100%">{children}</ResponsiveContainer></Box>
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
  if (!kpi) return <Typography>Loading…</Typography>;
  const short = dayMonth;                  // '2026-11-24' -> '24 Nov'
  const rsTip = (v) => formatRs(v);            // tooltip: 'Rs 1,234,567'

  return (
    <Stack spacing={3}>
      <Stack direction="row" sx={{ justifyContent: 'space-between', alignItems: 'center' }}>
        <Typography variant="h4">Admin dashboard</Typography>
        <ToggleButtonGroup size="small" exclusive value={days} onChange={(_, v) => v && setDays(v)}>
          {[14, 30, 90].map((d) => <ToggleButton key={d} value={d}>{d} days</ToggleButton>)}
        </ToggleButtonGroup>
      </Stack>

      <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))' }}>
        {/* the full amount (Rs 250,882,692) is too wide for a card: short value, exact one below */}
        <Kpi label="Revenue (delivered)" value={moneyShort(kpi.revenue)} hint={`${formatRs(kpi.revenue)}, all time`} />
        <Kpi label="Orders" value={kpi.order_count.toLocaleString('en-PK')} hint={`${kpi.delivered_orders.toLocaleString('en-PK')} delivered`} />
        <Kpi label="Avg order value" value={formatRs(kpi.avg_order_value)} />
        <Kpi label="Cancellation rate" value={`${kpi.cancellation_rate_pct}%`} />
        <Kpi label="Avg delivery time" value={`${kpi.avg_delivery_minutes} min`} />
        <Kpi label="Active restaurants" value={kpi.active_restaurants} hint={`${kpi.ordering_customers.toLocaleString('en-PK')} customers`} />
      </Box>

      <ChartBox title={`Revenue per day (last ${days} days)`}>
        <LineChart data={daily}>
          <CartesianGrid strokeDasharray="3 3" />
          <XAxis dataKey="sales_date" tickFormatter={short} />
          <YAxis tickFormatter={moneyShort} width={70} />
          <Tooltip formatter={rsTip} labelFormatter={dateOnly} />
          <Line type="monotone" dataKey="revenue" name="Revenue (Rs)" stroke="#e65100" dot={false} strokeWidth={2} isAnimationActive={false} />
        </LineChart>
      </ChartBox>

      <Box sx={{ display: 'grid', gap: 3, gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' } }}>
        <ChartBox title="Orders by hour of day">
          <BarChart data={hourly}>
            <CartesianGrid strokeDasharray="3 3" />
            <XAxis dataKey="hour_of_day" />
            <YAxis />
            <Tooltip />
            <Bar dataKey="orders" name="Orders" fill="#00796b" isAnimationActive={false} />
          </BarChart>
        </ChartBox>
        <ChartBox title="Cancellation rate per day (%)">
          <LineChart data={daily}>
            <CartesianGrid strokeDasharray="3 3" />
            <XAxis dataKey="sales_date" tickFormatter={short} />
            <YAxis />
            <Tooltip labelFormatter={dateOnly} />
            <Line type="monotone" dataKey="cancel_rate_pct" name="Cancelled %" stroke="#c62828" dot={false} isAnimationActive={false} />
          </LineChart>
        </ChartBox>
      </Box>

      <ChartBox title={`Predicted vs actual delivery minutes (daily average) · overall MAE: model ${acc.overall.mae_model ?? '–'} min, formula ${acc.overall.mae_formula ?? '–'} min`}>
        <LineChart data={acc.daily}>
          <CartesianGrid strokeDasharray="3 3" />
          <XAxis dataKey="sales_date" tickFormatter={short} />
          <YAxis />
          <Tooltip labelFormatter={dateOnly} />
          <Legend />
          <Line type="monotone" dataKey="avg_actual" name="Actual" stroke="#212121" dot={false} strokeWidth={2} isAnimationActive={false} />
          <Line type="monotone" dataKey="avg_model" name="ML model" stroke="#e65100" dot={false} connectNulls isAnimationActive={false} />
          <Line type="monotone" dataKey="avg_formula" name="Formula (18 + 2.6·km)" stroke="#9e9e9e" dot={false} strokeDasharray="4 4" isAnimationActive={false} />
        </LineChart>
      </ChartBox>

      <Box sx={{ display: 'grid', gap: 3, gridTemplateColumns: { xs: '1fr', md: '3fr 2fr' } }}>
        <ChartBox title="Top restaurants by revenue (Rs)" height={300}>
          <BarChart data={top} layout="vertical" margin={{ left: 40 }}>
            <CartesianGrid strokeDasharray="3 3" />
            <XAxis type="number" tickFormatter={moneyShort} />
            <YAxis type="category" dataKey="name" width={150} />
            <Tooltip formatter={rsTip} />
            <Bar dataKey="revenue" name="Revenue" fill="#e65100" isAnimationActive={false} />
          </BarChart>
        </ChartBox>
        <Paper sx={{ p: 2 }}>
          <Typography variant="h6" gutterBottom>Top items</Typography>
          <Table size="small">
            <TableHead><TableRow><TableCell>#</TableCell><TableCell>Item</TableCell><TableCell align="right">Units</TableCell></TableRow></TableHead>
            <TableBody>
              {items.map((i) => (
                <TableRow key={i.item_id}>
                  <TableCell>{i.sales_rank}</TableCell>
                  <TableCell>{i.item_name}<br /><small>{i.restaurant_name}</small></TableCell>
                  <TableCell align="right">{i.units_sold.toLocaleString('en-PK')}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Paper>
      </Box>
    </Stack>
  );
}
