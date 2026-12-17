// One food photo, loaded only when it scrolls into view. If the file cannot be
// loaded, a plain tile with the first letter of the name is shown instead.
import { useState } from 'react';
import { Box } from '@mui/material';
import { photoAlt, photoUrl } from '../photos';

export default function FoodPhoto({ photo, size = 'thumb', label = '', alt, eager = false, sx }) {
  const [failed, setFailed] = useState(false);
  if (failed) {
    return (
      <Box aria-hidden sx={{ display: 'grid', placeItems: 'center', bgcolor: 'primary.dark', color: '#fff', fontFamily: '"Poppins", sans-serif',
                             fontWeight: 600, fontSize: size === 'thumb' ? 22 : 64, width: '100%', height: '100%', flexShrink: 0, ...sx }}>
        {(label || photo).charAt(0).toUpperCase()}
      </Box>
    );
  }
  return (
    <Box component="img" src={photoUrl(photo, size)} alt={alt ?? photoAlt(photo)} loading={eager ? 'eager' : 'lazy'} decoding="async"
      onError={() => setFailed(true)}
      sx={{ display: 'block', width: '100%', height: '100%', objectFit: 'cover', bgcolor: '#F3E9DA', flexShrink: 0, ...sx }} />
  );
}
