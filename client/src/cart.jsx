// Shopping cart (React context). A cart belongs to ONE restaurant, because
// place_order rejects items from another restaurant.
import { createContext, useContext, useEffect, useState } from 'react';

const CartContext = createContext(null);
const EMPTY = { restaurant: null, lines: [] };   // lines: [{ item_id, name, price, qty }]

export function CartProvider({ children }) {
  const [cart, setCart] = useState(() => {
    try { return JSON.parse(localStorage.getItem('cart')) || EMPTY; } catch { return EMPTY; }
  });
  useEffect(() => localStorage.setItem('cart', JSON.stringify(cart)), [cart]);

  function add(restaurant, item) {
    setCart((c) => {
      // Switching restaurant starts a new cart.
      const base = c.restaurant?.restaurant_id === restaurant.restaurant_id ? c : { restaurant, lines: [] };
      const found = base.lines.find((l) => l.item_id === item.item_id);
      const lines = found
        ? base.lines.map((l) => (l.item_id === item.item_id ? { ...l, qty: l.qty + 1 } : l))
        : [...base.lines, { item_id: item.item_id, name: item.name, price: Number(item.price), qty: 1 }];
      return { restaurant: { restaurant_id: restaurant.restaurant_id, name: restaurant.name, min_order: restaurant.min_order }, lines };
    });
  }

  function change(itemId, delta) {
    setCart((c) => {
      const lines = c.lines
        .map((l) => (l.item_id === itemId ? { ...l, qty: l.qty + delta } : l))
        .filter((l) => l.qty > 0);
      return lines.length ? { ...c, lines } : EMPTY;
    });
  }

  const subtotal = cart.lines.reduce((s, l) => s + l.qty * l.price, 0);
  const count = cart.lines.reduce((s, l) => s + l.qty, 0);
  const value = { cart, add, change, clear: () => setCart(EMPTY), subtotal, count };
  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

export const useCart = () => useContext(CartContext);
