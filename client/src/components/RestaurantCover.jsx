// A colourful "cover image" for a restaurant without using any photo:
// a gradient (picked from the restaurant id, so it never changes) with a
// faint dot pattern and a large emoji for the main cuisine.
import { Box } from '@mui/material';

export const CUISINE_EMOJI = {
  'South Asian': '🍛', BBQ: '🍢', Grill: '🔥', Burgers: '🍔', 'Fast Food': '🍟', Pizza: '🍕',
  Italian: '🍝', Chinese: '🥡', 'Middle Eastern': '🥙', Bakery: '🥐', Cafe: '☕',
};
export const cuisineEmoji = (c) => CUISINE_EMOJI[c] || '🍽️';

// Warm gradient pairs (all readable under white text)
const GRADIENTS = [
  ['#C2491D', '#E9A23B'], ['#8E2F0F', '#D2691E'], ['#2E7D4F', '#9BC26B'], ['#7A3B69', '#D67A5C'],
  ['#B5541B', '#F2C14E'], ['#1F6F78', '#7FC4A4'], ['#9C2F2F', '#E07A3F'], ['#5B4636', '#C79A63'],
];

export function coverGradient(id) {
  const [a, b] = GRADIENTS[Number(id) % GRADIENTS.length];
  return `linear-gradient(135deg, ${a} 0%, ${b} 100%)`;
}

export default function RestaurantCover({ id, cuisine, height = 120, emojiSize = 56, children, sx }) {
  return (
    <Box sx={{
      position: 'relative', height, background: coverGradient(id), overflow: 'hidden',
      display: 'flex', alignItems: 'center', justifyContent: 'flex-end', pr: 3, ...sx,
    }}>
      {/* dot pattern */}
      <Box sx={{ position: 'absolute', inset: 0, opacity: 0.18,
        backgroundImage: 'radial-gradient(#fff 1.2px, transparent 1.3px)', backgroundSize: '16px 16px' }} />
      <Box component="span" aria-hidden sx={{ fontSize: emojiSize, lineHeight: 1, filter: 'drop-shadow(0 6px 10px rgba(0,0,0,.25))', zIndex: 1 }}>
        {cuisineEmoji(cuisine)}
      </Box>
      {children}
    </Box>
  );
}
