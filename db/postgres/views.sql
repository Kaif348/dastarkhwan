-- =============================================================================
-- Dastarkhwan - views (reporting layer used by the admin API and the roles)
-- Run after schema.sql + functions.sql (views use fn_is_open).
--
-- Definitions used everywhere:
--   revenue      = SUM(total) of DELIVERED orders (cancelled orders earn nothing)
--   AOV          = average order value = revenue / delivered orders
--   cancel rate  = cancelled orders / all orders
--
-- "Day" and "hour" always mean Pakistan time: placed_at AT TIME ZONE 'Asia/Karachi'.
-- MySQL's SUM(condition) becomes SUM((condition)::int).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- v_restaurant_cuisines: one row per restaurant, flattening the M:N
-- restaurant_cuisine table: its primary cuisine, and all cuisines as one string
-- ("South Asian, BBQ"; primary first). Used by the views below and by the API.
-- -----------------------------------------------------------------------------
CREATE VIEW v_restaurant_cuisines AS
SELECT rc.restaurant_id,
       MAX(c.name) FILTER (WHERE rc.is_primary)                     AS primary_cuisine,
       STRING_AGG(c.name, ', ' ORDER BY rc.is_primary DESC, c.name) AS cuisines
  FROM restaurant_cuisine rc
  JOIN cuisine c ON c.cuisine_id = rc.cuisine_id
 GROUP BY rc.restaurant_id;

-- -----------------------------------------------------------------------------
-- v_restaurant_menu: what a customer browses. One row per menu item, with the
-- restaurant's details and whether it is open right now.
-- -----------------------------------------------------------------------------
CREATE VIEW v_restaurant_menu AS
SELECT r.restaurant_id, r.name AS restaurant_name, rcs.cuisines, r.area,
       r.rating_avg, r.min_order,
       fn_is_open(r.opens_at, r.closes_at, (now() AT TIME ZONE 'Asia/Karachi')::time) AS is_open_now,
       m.item_id, m.name AS item_name, mc.name AS category, mc.label AS category_label,
       m.price, m.is_available
  FROM restaurants r
  JOIN v_restaurant_cuisines rcs ON rcs.restaurant_id = r.restaurant_id
  JOIN menu_items m     ON m.restaurant_id = r.restaurant_id
  JOIN menu_category mc ON mc.category_id = m.category_id
 WHERE r.is_active;

-- -----------------------------------------------------------------------------
-- v_active_orders: live board of unfinished orders (for owners, riders, admin).
-- -----------------------------------------------------------------------------
CREATE VIEW v_active_orders AS
SELECT o.order_id, o.status, o.placed_at,
       TRUNC(EXTRACT(EPOCH FROM now() - o.placed_at) / 60)::int AS minutes_since_placed,
       o.restaurant_id, r.name AS restaurant_name,
       o.rider_id, rd.full_name AS rider_name,
       c.full_name AS customer_name, a.area AS delivery_area,
       o.total, o.distance_km, o.predicted_minutes, o.estimated_minutes
  FROM orders o
  JOIN restaurants r  ON r.restaurant_id = o.restaurant_id
  JOIN users c        ON c.user_id = o.customer_id          -- the customer (role 'customer')
  JOIN addresses a    ON a.address_id = o.address_id
  LEFT JOIN riders rd ON rd.rider_id = o.rider_id
 WHERE o.status IN ('placed', 'accepted', 'preparing', 'ready', 'picked_up');

-- -----------------------------------------------------------------------------
-- v_daily_sales: one row per calendar day.
-- -----------------------------------------------------------------------------
CREATE VIEW v_daily_sales AS
SELECT (placed_at AT TIME ZONE 'Asia/Karachi')::date                    AS sales_date,
       COUNT(*)                                                         AS orders,
       SUM((status = 'delivered')::int)                                 AS delivered_orders,
       SUM((status = 'cancelled')::int)                                 AS cancelled_orders,
       ROUND(100 * AVG((status = 'cancelled')::int), 2)                 AS cancel_rate_pct,
       ROUND(SUM(CASE WHEN status = 'delivered' THEN total ELSE 0 END)) AS revenue,
       ROUND(AVG(total) FILTER (WHERE status = 'delivered'))            AS avg_order_value
  FROM orders
 GROUP BY 1;

-- -----------------------------------------------------------------------------
-- v_hourly_orders: demand by hour of day over all history (peak planning).
-- -----------------------------------------------------------------------------
CREATE VIEW v_hourly_orders AS
SELECT EXTRACT(HOUR FROM placed_at AT TIME ZONE 'Asia/Karachi')::int AS hour_of_day,
       COUNT(*)                                         AS orders,
       ROUND(100 * COUNT(*) / SUM(COUNT(*)) OVER (), 2) AS pct_of_orders,
       ROUND(AVG(total))                                AS avg_total
  FROM orders
 GROUP BY 1;

-- -----------------------------------------------------------------------------
-- v_top_items: best-selling items (delivered orders), ranked by units sold.
-- -----------------------------------------------------------------------------
CREATE VIEW v_top_items AS
SELECT m.item_id, m.name AS item_name, mc.name AS category,
       r.restaurant_id, r.name AS restaurant_name,
       SUM(oi.quantity)                             AS units_sold,
       ROUND(SUM(oi.quantity * oi.unit_price))      AS revenue,
       RANK() OVER (ORDER BY SUM(oi.quantity) DESC) AS sales_rank
  FROM order_items oi
  JOIN orders o         ON o.order_id = oi.order_id AND o.status = 'delivered'
  JOIN menu_items m     ON m.item_id = oi.item_id
  JOIN menu_category mc ON mc.category_id = m.category_id
  JOIN restaurants r    ON r.restaurant_id = m.restaurant_id
 GROUP BY m.item_id, m.name, mc.name, r.restaurant_id, r.name;

-- -----------------------------------------------------------------------------
-- v_restaurant_performance: one row per restaurant with KPIs and its RANK by
-- revenue WITHIN ITS AREA (RANK() ... PARTITION BY area).
-- -----------------------------------------------------------------------------
CREATE VIEW v_restaurant_performance AS
SELECT r.restaurant_id, r.name, r.area, rcs.primary_cuisine AS cuisine,
       COUNT(o.order_id)                                                    AS orders,
       SUM((o.status = 'delivered')::int)                                   AS delivered_orders,
       ROUND(SUM(CASE WHEN o.status = 'delivered' THEN o.total ELSE 0 END)) AS revenue,
       ROUND(100 * AVG((o.status = 'cancelled')::int), 2)                   AS cancel_rate_pct,
       ROUND(AVG(o.actual_minutes), 1)                                      AS avg_delivery_minutes,
       r.rating_avg, r.rating_count,
       RANK() OVER (PARTITION BY r.area
                    ORDER BY SUM(CASE WHEN o.status = 'delivered' THEN o.total ELSE 0 END) DESC) AS area_rank
  FROM restaurants r
  JOIN v_restaurant_cuisines rcs ON rcs.restaurant_id = r.restaurant_id
  LEFT JOIN orders o ON o.restaurant_id = r.restaurant_id
 GROUP BY r.restaurant_id, r.name, r.area, rcs.primary_cuisine, r.rating_avg, r.rating_count;

-- -----------------------------------------------------------------------------
-- v_kpi_summary: the headline numbers, one row.
-- -----------------------------------------------------------------------------
CREATE VIEW v_kpi_summary AS
SELECT ROUND(SUM(CASE WHEN status = 'delivered' THEN total ELSE 0 END)) AS revenue,
       COUNT(*)                                              AS order_count,
       SUM((status = 'delivered')::int)                      AS delivered_orders,
       ROUND(AVG(total) FILTER (WHERE status = 'delivered')) AS avg_order_value,
       ROUND(100 * AVG((status = 'cancelled')::int), 2)      AS cancellation_rate_pct,
       ROUND(AVG(actual_minutes), 1)                         AS avg_delivery_minutes,
       (SELECT COUNT(*) FROM restaurants WHERE is_active)    AS active_restaurants,
       COUNT(DISTINCT customer_id)                           AS ordering_customers
  FROM orders;

-- -----------------------------------------------------------------------------
-- v_delivery_accuracy (extra): per day, how close were the predictions?
--   formula = estimated_minutes (18 + 2.6 x km), model = predicted_minutes (ML)
--   MAE = mean absolute error in minutes (lower is better)
-- -----------------------------------------------------------------------------
CREATE VIEW v_delivery_accuracy AS
SELECT (placed_at AT TIME ZONE 'Asia/Karachi')::date          AS sales_date,
       COUNT(*)                                               AS delivered_orders,
       ROUND(AVG(actual_minutes), 1)                          AS avg_actual,
       ROUND(AVG(estimated_minutes), 1)                       AS avg_formula,
       ROUND(AVG(predicted_minutes), 1)                       AS avg_model,
       ROUND(AVG(ABS(actual_minutes - estimated_minutes)), 2) AS mae_formula,
       ROUND(AVG(ABS(actual_minutes - predicted_minutes)), 2) AS mae_model,
       COUNT(predicted_minutes)                               AS orders_with_model
  FROM orders
 WHERE status = 'delivered'
 GROUP BY 1;
