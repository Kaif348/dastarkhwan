-- =============================================================================
-- Realism checks for the generated data. One query per rule R1..R8
-- (see the docstring in generate_data.py).
-- Run: node scripts/run_sql.js data/realism_checks.sql
-- =============================================================================

SELECT '== R1: orders by hour of day (expect lunch 12-13 and dinner 19-21 peaks) ==' AS "check";
SELECT EXTRACT(HOUR FROM placed_at AT TIME ZONE 'Asia/Karachi')::int AS hour,
       COUNT(*)                                          AS orders,
       ROUND(100 * COUNT(*) / SUM(COUNT(*)) OVER (), 1)  AS pct,
       REPEAT('#', ROUND(200 * COUNT(*) / SUM(COUNT(*)) OVER ())::int) AS bar
FROM orders GROUP BY hour ORDER BY hour;

SELECT '== R2: weekend vs weekday (average orders per day) ==' AS "check";
WITH per_day AS (
  SELECT (placed_at AT TIME ZONE 'Asia/Karachi')::date AS d, COUNT(*) AS n FROM orders GROUP BY 1
)
SELECT CASE WHEN EXTRACT(ISODOW FROM d) >= 6 THEN 'weekend' ELSE 'weekday' END AS day_type,
       COUNT(*)                                          AS days,
       SUM(n)                                            AS orders,
       ROUND(SUM(n) / COUNT(*))                          AS avg_orders_per_day
FROM per_day GROUP BY 1 ORDER BY 1;

SELECT '== R3: top-10 restaurants share of all orders (200 restaurants => 5% of them) ==' AS "check";
WITH per_rest AS (
  SELECT restaurant_id, COUNT(*) AS n,
         ROW_NUMBER() OVER (ORDER BY COUNT(*) DESC) AS rnk
  FROM orders GROUP BY restaurant_id
)
SELECT SUM(n) FILTER (WHERE rnk <= 10)                          AS top10_orders,
       SUM(n)                                                   AS all_orders,
       ROUND(100 * SUM(n) FILTER (WHERE rnk <= 10) / SUM(n), 1) AS top10_pct
FROM per_rest;

SELECT '== R4: cancellation rate, overall and peak vs off-peak ==' AS "check";
SELECT period, COUNT(*)                                  AS orders,
       SUM((status = 'cancelled')::int)                  AS cancelled,
       ROUND(100 * AVG((status = 'cancelled')::int), 2)  AS cancel_pct
FROM (SELECT status, CASE WHEN EXTRACT(HOUR FROM placed_at AT TIME ZONE 'Asia/Karachi') IN (12, 13, 19, 20, 21)
                          THEN 'peak' ELSE 'off-peak' END AS period FROM orders) o
GROUP BY ROLLUP (period) ORDER BY period NULLS LAST;

SELECT '== R5: share of orders that used a promo code ==' AS "check";
-- An order used a promo when it has a promo_redemption row (LEFT JOIN: 0 or 1).
SELECT COUNT(*)                                                     AS orders,
       COUNT(pr.order_id)                                           AS with_promo,
       ROUND(100.0 * COUNT(pr.order_id) / COUNT(*), 1)              AS promo_pct,
       ROUND(AVG(o.discount) FILTER (WHERE pr.order_id IS NOT NULL), 2) AS avg_discount
FROM orders o LEFT JOIN promo_redemption pr ON pr.order_id = o.order_id;

SELECT '== R6: top 10 co-purchased item pairs (same order) ==' AS "check";
SELECT a.name AS item_a, b.name AS item_b, COUNT(*) AS together
FROM order_items x
JOIN order_items y ON y.order_id = x.order_id AND y.item_id > x.item_id
JOIN menu_items a  ON a.item_id = x.item_id
JOIN menu_items b  ON b.item_id = y.item_id
GROUP BY a.name, b.name
ORDER BY together DESC
LIMIT 10;

SELECT '== R7: average actual delivery minutes by distance bucket (delivered only) ==' AS "check";
SELECT CASE WHEN distance_km < 2 THEN '0-2 km'
            WHEN distance_km < 4 THEN '2-4 km'
            WHEN distance_km < 6 THEN '4-6 km'
            WHEN distance_km < 8 THEN '6-8 km'
            ELSE '8+ km' END            AS distance_bucket,
       COUNT(*)                         AS orders,
       ROUND(AVG(actual_minutes), 1)    AS avg_actual_min,
       ROUND(AVG(estimated_minutes), 1) AS avg_estimated_min
FROM orders WHERE status = 'delivered'
GROUP BY distance_bucket ORDER BY distance_bucket;

SELECT '== R8: average rating, fast vs slow deliveries (lateness = actual - estimated) ==' AS "check";
SELECT CASE WHEN o.actual_minutes - o.estimated_minutes <= 0  THEN '1 on time / early'
            WHEN o.actual_minutes - o.estimated_minutes <= 10 THEN '2 late 1-10 min'
            WHEN o.actual_minutes - o.estimated_minutes <= 20 THEN '3 late 11-20 min'
            ELSE '4 late 20+ min' END AS lateness,
       COUNT(*)                       AS reviews,
       ROUND(AVG(v.rating), 2)        AS avg_rating,
       ROUND(100 * AVG((v.rating <= 2)::int), 1) AS pct_1_or_2_stars
FROM reviews v JOIN orders o ON o.order_id = v.order_id
GROUP BY lateness ORDER BY lateness;

SELECT '== Integrity: totals add up, promo limits respected (bad_* and promos_over_limit must be 0) ==' AS "check";
WITH item_sums AS (
  SELECT order_id, SUM(quantity * unit_price) AS s FROM order_items GROUP BY order_id
)
SELECT COUNT(*) FILTER (WHERE o.total <> o.subtotal - o.discount + o.delivery_fee) AS bad_totals,
       COUNT(*) FILTER (WHERE o.subtotal IS DISTINCT FROM i.s)                     AS bad_subtotals,
       (SELECT COUNT(*) FROM promotions WHERE usage_limit IS NOT NULL AND times_used > usage_limit) AS promos_over_limit,
       (SELECT COUNT(*) FROM promotions WHERE usage_limit IS NOT NULL AND times_used = usage_limit) AS promos_at_limit,
       -- times_used is a counter cache: it must equal the number of redemptions
       (SELECT COUNT(*) FROM promotions p
         WHERE p.times_used <> (SELECT COUNT(*) FROM promo_redemption r WHERE r.promo_id = p.promo_id)) AS bad_times_used,
       -- a discount without a redemption (or the reverse) would be inconsistent
       COUNT(*) FILTER (WHERE (o.discount > 0) <> (pr.order_id IS NOT NULL))       AS bad_discounts
FROM orders o
LEFT JOIN item_sums i         ON i.order_id = o.order_id
LEFT JOIN promo_redemption pr ON pr.order_id = o.order_id;

SELECT '== Money (PKR): realistic whole-rupee prices, fees and order values ==' AS "check";
-- Price range of a few reference items across all restaurants that sell them.
SELECT m.name AS item, COUNT(*) AS restaurants, MIN(m.price) AS min_rs, MAX(m.price) AS max_rs
FROM menu_items m
WHERE m.name IN ('Chicken Biryani', 'Raita', 'Cola', 'Classic Beef Burger', 'Double Smash Burger',
                 'Fries', 'Margherita Pizza', 'Four Cheese Pizza', 'Mutton Karahi')
GROUP BY m.name ORDER BY MIN(m.price);
SELECT MIN(min_order) AS min_order_low_rs, MAX(min_order) AS min_order_high_rs FROM restaurants;
SELECT discount_type, MIN(discount_value) AS low, MAX(discount_value) AS high, COUNT(*) AS promos
FROM promotions GROUP BY discount_type ORDER BY discount_type;
SELECT ROUND(AVG(subtotal)) AS avg_subtotal_rs, ROUND(AVG(delivery_fee)) AS avg_fee_rs,
       MIN(delivery_fee) AS min_fee_rs, MAX(delivery_fee) AS max_fee_rs, ROUND(AVG(total)) AS avg_total_rs,
       COUNT(*) FILTER (WHERE delivery_fee <> ROUND(50 + 15 * distance_km)) AS bad_fees,
       COUNT(*) FILTER (WHERE subtotal <> ROUND(subtotal) OR discount <> ROUND(discount) OR total <> ROUND(total)) AS non_whole_rupee_orders,
       MAX(total) AS max_total_rs   -- DECIMAL(10,2) holds up to Rs 99,999,999.99
FROM orders;
