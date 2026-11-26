// One row of a price list: label on the left, amount right-aligned on the
// same line (flex + space-between). Used for menu items, cart lines, subtotals
// and totals so every page lays prices out the same way.
//
//   <PriceRow label="Chicken Biryani" amount={590} />          Chicken Biryani        Rs 590
//   <PriceRow label="Discount" amount={110} minus />           Discount              −Rs 110
//   <PriceRow label="Total" amount={3371} bold />              Total                Rs 3,371
//
// The {' '} between the two parts is not shown (flex ignores whitespace-only
// text), but it keeps copied text and screen readers saying "Subtotal Rs 1,760"
// instead of "SubtotalRs 1,760".
import { Box } from '@mui/material';
import { formatRs } from '../api';

export default function PriceRow({ label, amount, minus = false, bold = false, sx, children }) {
  return (
    <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 2,
               fontWeight: bold ? 700 : undefined, ...sx }}>
      <Box component="span" sx={{ minWidth: 0 }}>{label}</Box>{' '}
      <Box component="span" sx={{ whiteSpace: 'nowrap', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
        {minus ? '−' : ''}{formatRs(amount)}{children}
      </Box>
    </Box>
  );
}
