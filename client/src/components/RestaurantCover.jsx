// The photo on top of a restaurant card or page. Children (e.g. the "Open" chip)
// are placed on top of the photo.
import { Box } from '@mui/material';
import FoodPhoto from './FoodPhoto';
import { restaurantPhoto } from '../photos';

export default function RestaurantCover({ restaurant, height, size = 'card', children }) {
  return (
    <Box sx={{ position: 'relative', height, overflow: 'hidden' }}>
      <FoodPhoto photo={restaurantPhoto(restaurant)} size={size} label={restaurant.name} eager={size === 'cover'} sx={{ transition: 'transform .4s' }} />
      {children}
    </Box>
  );
}
