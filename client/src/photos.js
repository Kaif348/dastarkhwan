// Which food photo goes with which dish and which restaurant.
// The files are in public/img (credits: docs/CREDITS.md). The database has no
// image column, so the photo is chosen here from the name.
import { PHOTO_ALT } from './photoAlts';

// Dish name contains the text on the left -> photo on the right. First match wins,
// so longer, more exact names come before short ones ("garlic naan" before "naan").
const DISH_PHOTOS = [
  ['biryani', 'biryani'], ['chicken karahi', 'chicken-karahi'], ['karahi', 'karahi'], ['daal', 'daal-makhani'],
  ['seekh', 'seekh-kebab'], ['tikka', 'chicken-tikka'], ['raita', 'raita'], ['garlic naan', 'garlic-naan'], ['naan', 'naan'],
  ['fresh salad', 'fresh-salad'], ['lassi', 'lassi'], ['mint lemonade', 'mint-lemonade'], ['gulab', 'gulab-jamun'], ['kheer', 'kheer'],
  ['chicken burger', 'chicken-burger'], ['veggie burger', 'veggie-burger'], ['cheeseburger', 'burger-board'], ['smash', 'smash-burger'], ['burger', 'burger'],
  ['sweet potato fries', 'sweet-potato-fries'], ['mayo fries', 'loaded-fries'], ['fries', 'fries'], ['onion rings', 'onion-rings'], ['coleslaw', 'coleslaw'],
  ['cola', 'cola'], ['lemonade', 'lemonade'], ['milkshake', 'milkshake'], ['brownie', 'brownie'],
  ['margherita', 'margherita'], ['pepperoni', 'pepperoni'], ['bbq chicken pizza', 'pizza-rustic'], ['veggie supreme', 'pizza-tomato'], ['cheese pizza', 'pizza-crisp'], ['pizza', 'pizza-slice'],
  ['garlic bread', 'garlic-bread'], ['wings', 'chicken-wings'], ['caesar', 'caesar-salad'], ['cheesy sticks', 'cheesy-sticks'], ['iced tea', 'iced-tea'], ['lava cake', 'lava-cake'],
  ['chow mein', 'chow-mein'], ['kung pao', 'kung-pao'], ['beef chilli', 'beef-chilli'], ['sweet and sour', 'sweet-sour'], ['manchurian', 'manchurian'],
  ['spring roll', 'spring-rolls'], ['fried rice', 'fried-rice'], ['soup', 'hot-sour-soup'], ['dumpling', 'dumplings'], ['mango pudding', 'mango-pudding'],
  ['sandwich', 'club-sandwich'], ['panini', 'panini'], ['avocado', 'avocado-toast'], ['wrap', 'breakfast-wrap'], ['pasta', 'pasta-alfredo'],
  ['wedges', 'potato-wedges'], ['side salad', 'side-salad'], ['fruit', 'fruit-cup'], ['hash brown', 'hash-browns'],
  ['cappuccino', 'cappuccino'], ['latte', 'iced-latte'], ['americano', 'americano'], ['coffee', 'americano'], ['muffin', 'blueberry-muffin'], ['cheesecake', 'cheesecake'],
  ['croissant', 'croissant'], ['grilled chicken', 'grilled-chicken'], ['steak', 'steak'], ['lamb', 'lamb-chops'], ['shawarma', 'shawarma'], ['mixed grill', 'mixed-grill'],
  ['mashed', 'mashed-potatoes'], ['grilled vegetables', 'grilled-vegetables'], ['hummus', 'hummus'], ['baklava', 'baklava'],
  ['kebab', 'kebab-grill'], ['salad', 'side-salad'], ['rice', 'fried-rice'], ['noodle', 'chow-mein'],
];
// A dish the owner adds later may match nothing: use a general photo of its category.
const CATEGORY_PHOTO = { main: 'skewers', side: 'side-salad', drink: 'iced-tea', dessert: 'cheesecake' };

export function dishPhoto(name, category) {
  const n = String(name).toLowerCase();
  const hit = DISH_PHOTOS.find(([text]) => n.includes(text));
  return hit ? hit[1] : CATEGORY_PHOTO[category] || 'skewers';
}

// Cover photos per main cuisine (the `cuisine` field of a restaurant).
const CUISINE_COVERS = {
  'South Asian': ['karahi', 'biryani', 'chicken-tikka', 'daal-makhani', 'seekh-kebab', 'chicken-karahi', 'tikka-boti'],
  Burgers: ['burger-board', 'smash-burger', 'burger-curly', 'veggie-burger', 'burger'],
  Pizza: ['margherita', 'pizza-slice', 'pepperoni', 'pizza-tomato', 'pizza-rustic', 'pizza-crisp'],
  Chinese: ['dumplings', 'chow-mein', 'kung-pao', 'steamed-dumplings', 'fried-rice', 'sweet-sour', 'spring-rolls'],
  Cafe: ['cappuccino', 'avocado-toast', 'croissant', 'club-sandwich', 'blueberry-muffin', 'cheesecake'],
  Grill: ['mixed-grill', 'kebab-grill', 'steak', 'skewers', 'lamb-chops', 'hummus'],
};
// The restaurant's name can say what it is known for: a "Biryani House" shows biryani.
const NAME_COVERS = [
  ['Biryani', ['biryani', 'biryani-plate', 'biryani-chicken']], ['Shawarma', ['shawarma', 'hummus', 'skewers']], ['Steakhouse', ['steak', 'lamb-chops', 'kebab-grill']],
  ['Noodle', ['chow-mein', 'kung-pao', 'spring-rolls']], ['Coffee', ['cappuccino', 'coffee-muffins']], ['Bakery', ['croissant', 'cheesecake', 'croissant-cup', 'blueberry-muffin']],
  ['Slice House', ['pizza-slice', 'pizza-crisp', 'pepperoni']], ['Smash', ['smash-burger', 'burger-curly', 'burger-board']],
  ['Tandoor', ['chicken-tikka', 'seekh-kebab', 'tikka-boti']], ['Dhaba', ['karahi', 'daal-makhani', 'chicken-karahi']],
];

// Same restaurant -> always the same photo (chosen by its id).
export function restaurantPhoto({ restaurant_id: id, name = '', cuisine }) {
  const list = NAME_COVERS.find(([text]) => name.includes(text))?.[1] || CUISINE_COVERS[cuisine] || CUISINE_COVERS['South Asian'];
  return list[Number(id) % list.length];
}

// Small round photo for the cuisine filters.
const CUISINE_PHOTO = {
  'South Asian': 'karahi', BBQ: 'seekh-kebab', Grill: 'mixed-grill', Burgers: 'burger-board', 'Fast Food': 'fries', Pizza: 'margherita',
  Italian: 'pasta-alfredo', Chinese: 'dumplings', 'Middle Eastern': 'shawarma', Bakery: 'croissant', Cafe: 'cappuccino',
};
export const cuisinePhoto = (cuisine) => CUISINE_PHOTO[cuisine] || 'skewers';

// size: 'thumb' (224 px square), 'card' (640x360) or 'cover' (1200x675)
export const photoUrl = (photo, size) => (size === 'cover' ? `/img/${photo}.webp` : `/img/${size}/${photo}.webp`);
export const photoAlt = (photo) => PHOTO_ALT[photo] || '';
