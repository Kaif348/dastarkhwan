// Small shared UI pieces used on many pages: page header, empty state,
// loading skeletons, rating, quantity stepper and the order status chip.
import { Box, Button, Chip, IconButton, Paper, Skeleton, Stack, Typography } from '@mui/material';
import AddRounded from '@mui/icons-material/AddRounded';
import RemoveRounded from '@mui/icons-material/RemoveRounded';
import StarRounded from '@mui/icons-material/StarRounded';
import RestaurantRounded from '@mui/icons-material/RestaurantRounded';
import { Link } from 'react-router-dom';
import { STATUS_LABEL } from '../api';

// Title (+ optional subtitle) on the left, actions on the right; stacks on mobile.
export function PageHeader({ title, subtitle, actions, sx }) {
  return (
    <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', justifyContent: 'space-between', gap: 2, mb: 3, ...sx }}>
      <Box sx={{ minWidth: 0 }}>
        <Typography variant="h4" component="h1">{title}</Typography>
        {subtitle && <Typography color="textSecondary" sx={{ mt: 0.5 }}>{subtitle}</Typography>}
      </Box>
      {actions && <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', flexWrap: 'wrap' }}>{actions}</Box>}
    </Box>
  );
}

// Friendly "nothing here" panel. icon = a MUI icon component.
export function EmptyState({ icon: Icon = RestaurantRounded, title, text, actionLabel, actionTo, onAction, sx }) {
  return (
    <Paper sx={{ p: { xs: 4, sm: 6 }, textAlign: 'center', ...sx }}>
      <Box aria-hidden sx={{ width: 64, height: 64, borderRadius: '50%', mx: 'auto', mb: 2, display: 'grid', placeItems: 'center', bgcolor: 'rgba(194,73,29,.1)', color: 'primary.main' }}>
        <Icon sx={{ fontSize: 32 }} />
      </Box>
      <Typography variant="h6">{title}</Typography>
      {text && <Typography color="textSecondary" sx={{ mt: 0.5, maxWidth: 420, mx: 'auto' }}>{text}</Typography>}
      {actionLabel && (
        <Button variant="contained" sx={{ mt: 2.5 }} {...(actionTo ? { component: Link, to: actionTo } : { onClick: onAction })}>
          {actionLabel}
        </Button>
      )}
    </Paper>
  );
}

// Loading placeholders
export function CardGridSkeleton({ count = 8, height = 330, min = 260 }) {
  return (
    <Box sx={{ display: 'grid', gap: 2.5, gridTemplateColumns: `repeat(auto-fill, minmax(${min}px, 1fr))` }}>
      {Array.from({ length: count }, (_, i) => <Skeleton key={i} variant="rounded" height={height} sx={{ borderRadius: '20px' }} />)}
    </Box>
  );
}
export function ListSkeleton({ rows = 5, height = 56 }) {
  return (
    <Paper sx={{ p: 2 }}>
      {Array.from({ length: rows }, (_, i) => <Skeleton key={i} height={height} />)}
    </Paper>
  );
}
export function PageSkeleton() {
  return (
    <Stack spacing={2}>
      <Skeleton variant="rounded" height={44} width="40%" />
      <Skeleton variant="rounded" height={160} sx={{ borderRadius: '20px' }} />
      <Skeleton variant="rounded" height={260} sx={{ borderRadius: '20px' }} />
    </Stack>
  );
}

// star 4.5 (1,234)
export function RatingBadge({ value, count, size = 'small' }) {
  if (!value) return <Typography variant="body2" color="textSecondary">New</Typography>;
  return (
    <Box sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.4 }}>
      <StarRounded sx={{ color: 'secondary.main', fontSize: size === 'small' ? 18 : 22 }} />
      <Typography variant="body2" sx={{ fontWeight: 600 }}>{Number(value).toFixed(1)}</Typography>
      {count != null && <Typography variant="body2" color="textSecondary">({Number(count).toLocaleString('en-PK')})</Typography>}
    </Box>
  );
}

// − 2 +  pill
export function QtyStepper({ qty, onMinus, onPlus, disabled, size = 'small' }) {
  return (
    <Box sx={{ display: 'inline-flex', alignItems: 'center', border: 1, borderColor: 'primary.main', borderRadius: 999,
               bgcolor: 'background.paper', height: size === 'small' ? 32 : 40 }}>
      <IconButton size="small" color="primary" onClick={onMinus} disabled={disabled} aria-label="remove one"><RemoveRounded fontSize="small" /></IconButton>
      <Typography sx={{ minWidth: 22, textAlign: 'center', fontWeight: 700 }}>{qty}</Typography>
      <IconButton size="small" color="primary" onClick={onPlus} disabled={disabled} aria-label="add one"><AddRounded fontSize="small" /></IconButton>
    </Box>
  );
}

// Order status chip with the app's colours
const STATUS_STYLE = {
  placed: { bg: '#F3E9DA', fg: '#6E6259' },
  accepted: { bg: '#FDEBD3', fg: '#9A5B0B' },
  preparing: { bg: '#FBE0C8', fg: '#963511' },
  ready: { bg: '#E7EEDB', fg: '#3F6B1F' },
  picked_up: { bg: '#DCEBF2', fg: '#1F5D78' },
  delivered: { bg: '#DDEFE3', fg: '#2E7D4F' },
  cancelled: { bg: '#F8DEDE', fg: '#C62828' },
};
export function StatusChip({ status, size = 'small', sx }) {
  const s = STATUS_STYLE[status] || STATUS_STYLE.placed;
  return <Chip size={size} label={STATUS_LABEL[status] || status} sx={{ bgcolor: s.bg, color: s.fg, fontWeight: 600, ...sx }} />;
}
