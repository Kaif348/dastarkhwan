// Restaurant list: search + area / cuisine filters on top, card grid below.
import { useEffect, useState } from 'react';
import { Alert, Avatar, Box, Card, CardActionArea, Chip, InputAdornment, MenuItem, Paper, TextField, Tooltip, Typography } from '@mui/material';
import SearchRounded from '@mui/icons-material/SearchRounded';
import ScheduleRounded from '@mui/icons-material/ScheduleRounded';
import PlaceOutlined from '@mui/icons-material/PlaceOutlined';
import { Link } from 'react-router-dom';
import api, { errorText, formatRs } from '../api';
import { useAuth } from '../auth';
import RestaurantCover from '../components/RestaurantCover';
import { cuisinePhoto, photoUrl } from '../photos';
import { CardGridSkeleton, EmptyState, PageHeader, RatingBadge } from '../components/ui';

// Card estimate without a customer address: prep time + a typical 10-25 min ride.
// The exact ETA (ML model, real distance) is shown on the restaurant page.
const deliveryRange = (prep) => `${prep + 10}–${prep + 25} min`;

function RestaurantCard({ r }) {
  const cuisines = String(r.cuisines || r.cuisine).split(', ');
  return (
    <Card sx={{ height: '100%', transition: 'transform .2s, box-shadow .2s',
                '&:hover': { transform: 'translateY(-3px)', boxShadow: 6 }, '&:hover img': { transform: 'scale(1.04)' } }}>
      <CardActionArea component={Link} to={`/restaurants/${r.restaurant_id}`} sx={{ height: '100%', display: 'flex', flexDirection: 'column', alignItems: 'stretch' }}>
        <RestaurantCover restaurant={r} height={176}>
          {/* closed restaurants: photo greyed out, text stays readable */}
          {!r.is_open && <Box sx={{ position: 'absolute', inset: 0, bgcolor: 'rgba(251,246,238,.55)' }} />}
          <Chip size="small" label={r.is_open ? 'Open' : `Opens ${r.opens_at.slice(0, 5)}`}
            sx={{ position: 'absolute', top: 12, left: 12, fontWeight: 700, bgcolor: r.is_open ? 'success.main' : 'text.primary', color: '#fff' }} />
          <Tooltip title="Prep time + typical ride. Exact ETA on the menu page.">
            <Chip size="small" icon={<ScheduleRounded />} label={deliveryRange(r.avg_prep_minutes)}
              sx={{ position: 'absolute', bottom: 12, right: 12, fontWeight: 600, bgcolor: '#fff', color: 'text.primary', boxShadow: '0 1px 4px rgba(42,36,32,.25)' }} />
          </Tooltip>
        </RestaurantCover>
        <Box sx={{ p: 2, flex: 1, display: 'flex', flexDirection: 'column', gap: 1 }}>
          <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 1, alignItems: 'flex-start' }}>
            <Typography variant="h6" sx={{ lineHeight: 1.25 }}>{r.name}</Typography>{' '}
            <RatingBadge value={r.rating_avg} count={r.rating_count} />
          </Box>
          <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75 }}>
            {cuisines.map((c) => <Chip key={c} size="small" label={c} sx={{ bgcolor: '#F3E9DA', color: 'text.primary' }} />)}
          </Box>
          <Box sx={{ mt: 'auto', pt: 1.25, display: 'flex', justifyContent: 'space-between', gap: 1, borderTop: 1, borderColor: 'divider', color: 'text.secondary' }}>
            <Typography variant="body2" sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
              <PlaceOutlined sx={{ fontSize: 16 }} /> {r.area}
            </Typography>{' '}
            <Typography variant="body2" sx={{ whiteSpace: 'nowrap' }}>Min {formatRs(r.min_order)}</Typography>
          </Box>
        </Box>
      </CardActionArea>
    </Card>
  );
}

export default function Restaurants() {
  const { user } = useAuth();
  const [filters, setFilters] = useState({ areas: [], cuisines: [] });
  const [area, setArea] = useState('');
  const [cuisine, setCuisine] = useState('');
  const [search, setSearch] = useState('');
  const [rows, setRows] = useState(null);       // null = loading
  const [error, setError] = useState('');

  useEffect(() => { api.get('/restaurants/filters').then((r) => setFilters(r.data)).catch(() => {}); }, []);

  // Re-query whenever a filter changes (small delay while typing in search).
  useEffect(() => {
    const t = setTimeout(() => {
      api.get('/restaurants', { params: { area: area || undefined, cuisine: cuisine || undefined, search: search || undefined } })
        .then((r) => { setRows(r.data); setError(''); })
        .catch((e) => setError(errorText(e)));
    }, 250);
    return () => clearTimeout(t);
  }, [area, cuisine, search]);

  const reset = () => { setArea(''); setCuisine(''); setSearch(''); };
  const openCount = rows ? rows.filter((r) => r.is_open).length : 0;

  return (
    <>
      <PageHeader title="Restaurants"
        subtitle={user?.role === 'customer' ? 'What would you like to eat today?' : 'Islamabad & Rawalpindi kitchens, delivered.'}
        actions={rows && <Typography color="textSecondary">{rows.length} restaurants · {openCount} open now</Typography>} />

      {/* filter bar */}
      <Paper sx={{ p: 1.5, mb: 2, display: 'grid', gap: 1.5, gridTemplateColumns: { xs: 'minmax(0, 1fr)', sm: '2fr 1fr 1fr' } }}>
        <TextField placeholder="Search restaurants" aria-label="Search restaurants" value={search} onChange={(e) => setSearch(e.target.value)}
          slotProps={{ input: { startAdornment: <InputAdornment position="start"><SearchRounded /></InputAdornment> } }} />
        <TextField select label="Area" value={area} onChange={(e) => setArea(e.target.value)}>
          <MenuItem value="">All areas</MenuItem>
          {filters.areas.map((a) => <MenuItem key={a} value={a}>{a}</MenuItem>)}
        </TextField>
        <TextField select label="Cuisine" value={cuisine} onChange={(e) => setCuisine(e.target.value)}>
          <MenuItem value="">All cuisines</MenuItem>
          {filters.cuisines.map((c) => <MenuItem key={c} value={c}>{c}</MenuItem>)}
        </TextField>
      </Paper>
      {/* quick cuisine chips */}
      <Box sx={{ display: 'flex', gap: 1, overflowX: 'auto', pb: 1, mb: 2 }}>
        {filters.cuisines.map((c) => (
          <Chip key={c} label={c} avatar={<Avatar alt="" src={photoUrl(cuisinePhoto(c), 'thumb')} />} clickable onClick={() => setCuisine(cuisine === c ? '' : c)}
            color={cuisine === c ? 'primary' : 'default'} variant={cuisine === c ? 'filled' : 'outlined'}
            sx={{ bgcolor: cuisine === c ? undefined : 'background.paper', borderColor: 'divider' }} />
        ))}
      </Box>

      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
      {!rows && !error && <CardGridSkeleton />}
      {rows && rows.length === 0 && (
        <EmptyState icon={SearchRounded} title="No restaurants match" text="Try another area or cuisine, or clear the search."
          actionLabel="Clear filters" onAction={reset} />
      )}
      {rows && rows.length > 0 && (
        <Box sx={{ display: 'grid', gap: 2.5, gridTemplateColumns: 'repeat(auto-fill, minmax(270px, 1fr))' }}>
          {rows.map((r) => <RestaurantCard key={r.restaurant_id} r={r} />)}
        </Box>
      )}
    </>
  );
}
