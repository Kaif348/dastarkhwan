// Short menu descriptions and emojis, generated in the browser from the dish
// name (the database has no description column, and the brief keeps the schema
// as is). The first keyword found in the name wins.
const DESCRIPTIONS = [
  ['biryani', 'Fragrant basmati rice layered with spiced chicken'],
  ['pulao', 'Aromatic rice cooked in rich yakhni stock'],
  ['karahi', 'Wok-cooked in tomato, ginger and green chilli'],
  ['nihari', 'Slow-cooked overnight, with ginger and lemon'],
  ['haleem', 'Wheat, lentils and meat, slow-cooked until silky'],
  ['qorma', 'Mild, creamy curry with fried onion'],
  ['korma', 'Mild, creamy curry with fried onion'],
  ['daal', 'Black lentils simmered with butter and cream'],
  ['tikka', 'Charcoal-grilled, marinated in yoghurt and spice'],
  ['seekh', 'Minced meat skewers off the open grill'],
  ['kebab', 'Smoky, hand-shaped kebabs from the grill'],
  ['boti', 'Tender cubes, grilled over coals'],
  ['grill', 'A sharing platter straight off the grill'],
  ['shawarma', 'Wrapped with garlic sauce and pickles'],
  ['falafel', 'Crispy chickpea fritters with tahini'],
  ['hummus', 'Smooth chickpea dip with olive oil'],
  ['burger', 'Toasted bun, house sauce, fresh lettuce'],
  ['zinger', 'Crispy fried chicken fillet in a soft bun'],
  ['pizza', 'Hand-stretched base, baked hot'],
  ['pasta', 'Tossed in a rich, cheesy sauce'],
  ['fries', 'Golden, crispy and lightly salted'],
  ['wings', 'Tossed in a spicy glaze'],
  ['nuggets', 'Crispy bites, with dip'],
  ['naan', 'Fresh from the tandoor'],
  ['roti', 'Soft whole-wheat flatbread from the tandoor'],
  ['paratha', 'Flaky, layered and buttery'],
  ['raita', 'Cool yoghurt with cucumber and mint'],
  ['salad', 'Crunchy and fresh, with lemon'],
  ['chow mein', 'Wok-tossed noodles with vegetables'],
  ['manchurian', 'Indo-Chinese, in a tangy sauce'],
  ['fried rice', 'Egg fried rice with spring onion'],
  ['soup', 'Hot and comforting'],
  ['lassi', 'Chilled yoghurt drink, sweet or salted'],
  ['lemonade', 'Fresh lemon and mint, ice cold'],
  ['chai', 'Doodh patti, brewed strong'],
  ['coffee', 'Freshly brewed'],
  ['cola', 'Chilled soft drink'],
  ['water', 'Mineral water'],
  ['juice', 'Freshly squeezed'],
  ['shake', 'Thick and creamy'],
  ['gulab jamun', 'Warm milk dumplings in rose syrup'],
  ['kheer', 'Slow-cooked rice pudding with cardamom'],
  ['kulfi', 'Traditional frozen dessert with pistachio'],
  ['halwa', 'Rich, warm and sweet'],
  ['brownie', 'Fudgy chocolate brownie'],
  ['cake', 'Soft sponge, freshly baked'],
  ['croissant', 'Buttery, flaky and freshly baked'],
  ['muffin', 'Freshly baked every morning'],
  ['ice cream', 'Two scoops'],
];
const CATEGORY_FALLBACK = {
  main: 'A house favourite, cooked to order',
  side: 'Perfect on the side',
  drink: 'Refreshing and chilled',
  dessert: 'Something sweet to finish',
};
const CATEGORY_EMOJI = { main: '🍛', side: '🥗', drink: '🥤', dessert: '🍮' };

export function itemDescription(name, category) {
  const n = String(name).toLowerCase();
  const hit = DESCRIPTIONS.find(([k]) => n.includes(k));
  return hit ? hit[1] : CATEGORY_FALLBACK[category] || '';
}
export const categoryEmoji = (category) => CATEGORY_EMOJI[category] || '🍽️';
