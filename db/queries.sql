-- =============================================================================
-- Food Delivery - demo queries (12). Each shows a SQL technique on real data.
-- Run: mysql --defaults-extra-file=db/local.cnf -t food_delivery < db/queries.sql
--
--  Q1  4-table join                         Q7  window: running revenue (SUM OVER)
--  Q2  GROUP BY + HAVING                    Q8  window: top 3 restaurants per area (ROW_NUMBER)
--  Q3  scalar subquery vs average           Q9  window: LAG day-over-day change
--  Q4  correlated subquery                  Q10 EXISTS / NOT EXISTS
--  Q5  CTE (WITH)                           Q11 multi-CTE: customer segments (NTILE)
--  Q6  recursive CTE (calendar of days)     Q12 self-join: items bought together
-- =============================================================================
USE food_delivery;

SELECT 'Q1: 4-table join - latest 5 delivered orders with customer, restaurant and rider' AS q;
SELECT o.order_id, c.full_name AS customer, r.name AS restaurant, rd.full_name AS rider,
       o.total, o.actual_minutes
  FROM orders o
  JOIN users c       ON c.user_id = o.customer_id          -- the customer
  JOIN restaurants r ON r.restaurant_id = o.restaurant_id
  JOIN riders rd     ON rd.rider_id = o.rider_id
 WHERE o.status = 'delivered'
 ORDER BY o.placed_at DESC
 LIMIT 5;

SELECT 'Q2: GROUP BY + HAVING over the M:N table - cuisines with 1000+ reviews, average rating below 4.0' AS q;
-- A restaurant serving two cuisines counts its reviews under both (M:N).
SELECT cu.name AS cuisine, COUNT(*) AS reviews, ROUND(AVG(v.rating), 2) AS avg_rating
  FROM reviews v
  JOIN orders o              ON o.order_id = v.order_id
  JOIN restaurant_cuisine rc ON rc.restaurant_id = o.restaurant_id
  JOIN cuisine cu            ON cu.cuisine_id = rc.cuisine_id
 GROUP BY cu.name
HAVING COUNT(*) >= 1000 AND AVG(v.rating) < 4.0
 ORDER BY avg_rating;

SELECT 'Q3: scalar subquery - restaurants whose average order value beats the platform average' AS q;
SELECT r.name, ROUND(AVG(o.total), 2) AS aov,
       (SELECT ROUND(AVG(total), 2) FROM orders WHERE status = 'delivered') AS platform_aov
  FROM restaurants r JOIN orders o ON o.restaurant_id = r.restaurant_id AND o.status = 'delivered'
 GROUP BY r.restaurant_id, r.name
HAVING AVG(o.total) > (SELECT AVG(total) FROM orders WHERE status = 'delivered')
 ORDER BY aov DESC
 LIMIT 5;

SELECT 'Q4: correlated subquery - each customer''s most recent order (5 heaviest customers)' AS q;
SELECT c.full_name,
       (SELECT COUNT(*) FROM orders o WHERE o.customer_id = c.user_id) AS orders,
       (SELECT MAX(o.placed_at) FROM orders o WHERE o.customer_id = c.user_id) AS last_order
  FROM users c
 WHERE c.role = 'customer'
 ORDER BY orders DESC
 LIMIT 5;

SELECT 'Q5: CTE - riders whose average delivery is slower than the overall rider average' AS q;
WITH rider_stats AS (
  SELECT rider_id, COUNT(*) AS deliveries, AVG(actual_minutes) AS avg_min
    FROM orders WHERE status = 'delivered'
   GROUP BY rider_id
)
SELECT rd.full_name, rs.deliveries, ROUND(rs.avg_min, 1) AS avg_min,
       ROUND((SELECT AVG(avg_min) FROM rider_stats), 1) AS overall_avg
  FROM rider_stats rs JOIN riders rd ON rd.rider_id = rs.rider_id
 WHERE rs.avg_min > (SELECT AVG(avg_min) FROM rider_stats) AND rs.deliveries >= 100
 ORDER BY rs.avg_min DESC
 LIMIT 5;

SELECT 'Q6: recursive CTE - every day of the last week, including days with zero orders' AS q;
WITH RECURSIVE days AS (
  SELECT DATE((SELECT MAX(placed_at) FROM orders)) - INTERVAL 6 DAY AS d
  UNION ALL
  SELECT d + INTERVAL 1 DAY FROM days WHERE d < DATE((SELECT MAX(placed_at) FROM orders))
)
SELECT days.d AS day, DAYNAME(days.d) AS weekday, COUNT(o.order_id) AS orders
  FROM days LEFT JOIN orders o ON DATE(o.placed_at) = days.d
 GROUP BY days.d ORDER BY days.d;

SELECT 'Q7: window function - running (cumulative) revenue over the last 10 days' AS q;
SELECT sales_date, revenue,
       SUM(revenue) OVER (ORDER BY sales_date ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS running_revenue
  FROM (SELECT * FROM v_daily_sales ORDER BY sales_date DESC LIMIT 10) last10
 ORDER BY sales_date;

SELECT 'Q8: window function - top 3 restaurants per area by revenue' AS q;
WITH ranked AS (
  SELECT r.area, r.name,
         ROUND(SUM(o.total), 2) AS revenue,
         ROW_NUMBER() OVER (PARTITION BY r.area ORDER BY SUM(o.total) DESC) AS rn
    FROM restaurants r JOIN orders o ON o.restaurant_id = r.restaurant_id AND o.status = 'delivered'
   GROUP BY r.area, r.restaurant_id, r.name
)
SELECT area, rn AS place, name, revenue FROM ranked WHERE rn <= 3 ORDER BY area, rn LIMIT 12;

SELECT 'Q9: window function - day-over-day order change with LAG' AS q;
SELECT sales_date, orders,
       LAG(orders) OVER (ORDER BY sales_date) AS prev_day,
       orders - LAG(orders) OVER (ORDER BY sales_date) AS change_vs_prev
  FROM v_daily_sales
 ORDER BY sales_date DESC
 LIMIT 7;

SELECT 'Q10: EXISTS / NOT EXISTS - customers who ordered but never left a review' AS q;
SELECT COUNT(*) AS customers_never_reviewed
  FROM users c
 WHERE c.role = 'customer'
   AND EXISTS (SELECT 1 FROM orders o WHERE o.customer_id = c.user_id AND o.status = 'delivered')
   AND NOT EXISTS (SELECT 1 FROM orders o JOIN reviews v ON v.order_id = o.order_id
                    WHERE o.customer_id = c.user_id);

SELECT 'Q11: multiple CTEs + NTILE - spending quartiles of customers' AS q;
WITH spend AS (
  SELECT customer_id, SUM(total) AS total_spent, COUNT(*) AS orders
    FROM orders WHERE status = 'delivered' GROUP BY customer_id
), quartiles AS (
  SELECT customer_id, total_spent, orders, NTILE(4) OVER (ORDER BY total_spent DESC) AS quartile
    FROM spend
)
SELECT quartile, COUNT(*) AS customers, ROUND(MIN(total_spent), 2) AS min_spent,
       ROUND(AVG(orders), 1) AS avg_orders, ROUND(SUM(total_spent), 2) AS revenue
  FROM quartiles GROUP BY quartile ORDER BY quartile;

SELECT 'Q12: self-join - items most often in the same order as "Chicken Biryani" (any restaurant)' AS q;
SELECT m2.name AS bought_with, COUNT(*) AS times
  FROM order_items a
  JOIN menu_items m1  ON m1.item_id = a.item_id AND m1.name = 'Chicken Biryani'
  JOIN order_items b  ON b.order_id = a.order_id AND b.item_id <> a.item_id
  JOIN menu_items m2  ON m2.item_id = b.item_id
 GROUP BY m2.name ORDER BY times DESC LIMIT 5;
