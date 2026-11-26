// Restaurant list with area / cuisine / name filters.
import { useEffect, useState } from 'react';
import { Alert, Box, Card, CardActionArea, CardContent, Chip, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { Link } from 'react-router-dom';
import api, { errorText, formatRs } from '../api';

export default function Restaurants() {
  const [filters, setFilters] = useState({ areas: [], cuisines: [] });
  const [area, setArea] = useState('');
  const [cuisine, setCuisine] = useState('');
  const [search, setSearch] = useState('');
  const [rows, setRows] = useState([]);
  const [error, setError] = useState('');

  useEffect(() => { api.get('/restaurants/filters').then((r) => setFilters(r.data)); }, []);

  // Re-query whenever a filter changes (small delay while typing in search).
  useEffect(() => {
    const t = setTimeout(() => {
      api.get('/restaurants', { params: { area: area || undefined, cuisine: cuisine || undefined, search: search || undefined } })
        .then((r) => { setRows(r.data); setError(''); })
        .catch((e) => setError(errorText(e)));
    }, 250);
    return () => clearTimeout(t);
  }, [area, cuisine, search]);

  return (
    <>
      <Typography variant="h4" gutterBottom>Restaurants</Typography>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} sx={{ mb: 3 }}>
        <TextField label="Search by name" value={search} onChange={(e) => setSearch(e.target.value)} sx={{ flex: 2 }} />
        <TextField select label="Area" value={area} onChange={(e) => setArea(e.target.value)} sx={{ flex: 1 }}>
          <MenuItem value="">All areas</MenuItem>
          {filters.areas.map((a) => <MenuItem key={a} value={a}>{a}</MenuItem>)}
        </TextField>
        <TextField select label="Cuisine" value={cuisine} onChange={(e) => setCuisine(e.target.value)} sx={{ flex: 1 }}>
          <MenuItem value="">All cuisines</MenuItem>
          {filters.cuisines.map((c) => <MenuItem key={c} value={c}>{c}</MenuItem>)}
        </TextField>
      </Stack>
      {error && <Alert severity="error">{error}</Alert>}
      {!error && rows.length === 0 && <Alert severity="info">No restaurants match these filters.</Alert>}
      <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))' }}>
        {rows.map((r) => (
          <Card key={r.restaurant_id} sx={{ opacity: r.is_open ? 1 : 0.6 }}>
            <CardActionArea component={Link} to={`/restaurants/${r.restaurant_id}`} sx={{ height: '100%' }}>
              <CardContent>
                <Typography variant="h6" noWrap>{r.name}</Typography>
                <Typography variant="body2" color="text.secondary">{r.cuisines} · {r.area}</Typography>
                <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap', mt: 1.5 }} useFlexGap>
                  <Chip size="small" label={r.is_open ? 'Open' : `Closed (${r.opens_at.slice(0, 5)}–${r.closes_at.slice(0, 5)})`}
                        color={r.is_open ? 'success' : 'default'} />
                  <Chip size="small" label={r.rating_avg ? `★ ${r.rating_avg} (${r.rating_count})` : 'No ratings'} />
                  <Chip size="small" label={`~${r.avg_prep_minutes} min prep`} variant="outlined" />
                  {r.min_order > 0 && <Chip size="small" label={`min ${formatRs(r.min_order)}`} variant="outlined" />}
                </Stack>
              </CardContent>
            </CardActionArea>
          </Card>
        ))}
      </Box>
    </>
  );
}
