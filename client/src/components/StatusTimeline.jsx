// Order status timeline: one step per lifecycle stage with an icon and the
// time it happened (from order_status_history). Vertical, so it reads the
// same on a phone and a laptop.
import { Alert, Box, Typography } from '@mui/material';
import ReceiptLongRounded from '@mui/icons-material/ReceiptLongRounded';
import ThumbUpAltRounded from '@mui/icons-material/ThumbUpAltRounded';
import SoupKitchenRounded from '@mui/icons-material/SoupKitchenRounded';
import ShoppingBagRounded from '@mui/icons-material/ShoppingBagRounded';
import DeliveryDiningRounded from '@mui/icons-material/DeliveryDiningRounded';
import HomeRounded from '@mui/icons-material/HomeRounded';
import { STATUS_LABEL } from '../api';

const STEPS = [
  ['placed', ReceiptLongRounded, 'We sent your order to the restaurant'],
  ['accepted', ThumbUpAltRounded, 'The restaurant accepted it and a rider was assigned'],
  ['preparing', SoupKitchenRounded, 'Your food is being cooked'],
  ['ready', ShoppingBagRounded, 'Packed and waiting for the rider'],
  ['picked_up', DeliveryDiningRounded, 'Your rider is on the way'],
  ['delivered', HomeRounded, 'Enjoy your meal!'],
];

export default function StatusTimeline({ status, history = [] }) {
  const timeOf = {};
  for (const h of history) timeOf[h.new_status] = h.changed_at;

  if (status === 'cancelled') {
    return <Alert severity="error">This order was cancelled{timeOf.cancelled ? ` at ${timeOf.cancelled.slice(11, 16)}` : ''}.</Alert>;
  }
  const current = STEPS.findIndex(([s]) => s === status);
  return (
    <Box component="ol" sx={{ listStyle: 'none', m: 0, p: 0 }}>
      {STEPS.map(([s, Icon, text], i) => {
        const done = i <= current;
        const isNow = i === current && status !== 'delivered';
        return (
          <Box component="li" key={s} sx={{ display: 'flex', gap: 2, position: 'relative', pb: i < STEPS.length - 1 ? 2.5 : 0 }}>
            {/* connector line to the next step */}
            {i < STEPS.length - 1 && (
              <Box sx={{ position: 'absolute', left: 19, top: 40, bottom: 0, width: 2,
                         bgcolor: i < current ? 'primary.main' : 'divider' }} />
            )}
            <Box sx={{
              width: 40, height: 40, borderRadius: '50%', flexShrink: 0, display: 'grid', placeItems: 'center', zIndex: 1,
              bgcolor: done ? 'primary.main' : 'background.paper', color: done ? '#fff' : 'text.disabled',
              border: done ? 'none' : 2, borderColor: 'divider',
              boxShadow: isNow ? '0 0 0 6px rgba(194,73,29,.18)' : 'none',
            }}>
              <Icon fontSize="small" />
            </Box>
            <Box sx={{ flex: 1, display: 'flex', justifyContent: 'space-between', gap: 2, pt: 0.4, minWidth: 0 }}>
              <Box>
                <Typography sx={{ fontWeight: done ? 600 : 500, color: done ? 'text.primary' : 'text.disabled' }}>
                  {STATUS_LABEL[s]}{isNow ? ' · now' : ''}
                </Typography>
                {(done || isNow) && <Typography variant="body2" color="text.secondary">{text}</Typography>}
              </Box>{' '}
              <Typography variant="body2" color="text.secondary" sx={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
                {timeOf[s] ? timeOf[s].slice(11, 16) : ''}
              </Typography>
            </Box>
          </Box>
        );
      })}
    </Box>
  );
}
