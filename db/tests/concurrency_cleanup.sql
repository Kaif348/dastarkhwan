-- Removes the fixtures created by concurrency_setup.sql (children first; most cascade).
USE food_delivery;
-- Free any rider (test OR real) still held by an unfinished fixture order,
-- otherwise deleting the order would leave that rider stuck as 'busy'.
UPDATE riders r
  JOIN orders o    ON o.rider_id = r.rider_id
  JOIN customers c ON c.customer_id = o.customer_id
   SET r.status = 'available'
 WHERE c.email = 'cc.customer@tests.invalid'
   AND o.status NOT IN ('delivered', 'cancelled') AND r.status = 'busy';
DELETE o FROM orders o JOIN customers c ON c.customer_id = o.customer_id
 WHERE c.email = 'cc.customer@tests.invalid';
DELETE FROM restaurants WHERE name = 'TST Concurrency Kitchen';
DELETE FROM riders      WHERE full_name IN ('TST Rider Near', 'TST Rider Far');
DELETE FROM customers   WHERE email = 'cc.customer@tests.invalid';
