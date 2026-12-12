-- =============================================================================
-- Food Delivery - schema
-- MySQL 8.x, InnoDB, utf8mb4.
-- Re-runnable: drops tables child-first, then creates them parent-first, so no
-- foreign key is ever violated and FOREIGN_KEY_CHECKS never has to be disabled.
--
-- Only PRIMARY KEY, UNIQUE and FOREIGN KEY indexes live here (InnoDB requires an
-- index on every FK column and creates one automatically). The extra
-- performance indexes are in indexes.sql and are applied separately so that
-- "before" and "after" timings can be compared.
-- =============================================================================

CREATE DATABASE IF NOT EXISTS food_delivery
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_0900_ai_ci;

USE food_delivery;

-- ---------------------------------------------------------------------------
-- 1. DROP in FK-safe order: tables that reference others go first.
-- ---------------------------------------------------------------------------
DROP TABLE IF EXISTS item_association;
DROP TABLE IF EXISTS reviews;
DROP TABLE IF EXISTS payments;
DROP TABLE IF EXISTS order_status_history;
DROP TABLE IF EXISTS order_items;
DROP TABLE IF EXISTS promo_redemption;
DROP TABLE IF EXISTS orders;
DROP TABLE IF EXISTS promotions;
DROP TABLE IF EXISTS menu_items;
DROP TABLE IF EXISTS menu_category;
DROP TABLE IF EXISTS restaurant_cuisine;
DROP TABLE IF EXISTS cuisine;
DROP TABLE IF EXISTS addresses;
DROP TABLE IF EXISTS users;
DROP TABLE IF EXISTS customers;      -- legacy: merged into users (DECISIONS D30)
DROP TABLE IF EXISTS riders;
DROP TABLE IF EXISTS restaurants;

-- ---------------------------------------------------------------------------
-- 2. CREATE in FK-safe order: parents before children.
-- ---------------------------------------------------------------------------

-- Restaurants. Opening hours are TIME values:
--   opens_at <  closes_at -> same-day hours (e.g. 10:00-23:00)
--   opens_at >  closes_at -> crosses midnight (e.g. 18:00-02:00)
--   opens_at =  closes_at -> open 24 hours
-- rating_avg / rating_count are kept up to date by a trigger on reviews.
CREATE TABLE restaurants (
  restaurant_id  INT UNSIGNED   NOT NULL AUTO_INCREMENT,
  name           VARCHAR(120)   NOT NULL,
  area           VARCHAR(60)    NOT NULL,                     -- one of the 8 names in data/areas.json
  lat            DECIMAL(9,6)   NOT NULL,
  lng            DECIMAL(9,6)   NOT NULL,
  opens_at       TIME           NOT NULL,
  closes_at      TIME           NOT NULL,
  min_order      DECIMAL(10,2)  NOT NULL DEFAULT 0.00,
  avg_prep_minutes SMALLINT UNSIGNED NOT NULL DEFAULT 15,  -- typical kitchen time; refreshed from history by generate_data.py
  is_active      BOOLEAN        NOT NULL DEFAULT TRUE,
  rating_avg     DECIMAL(3,2)   NULL,
  rating_count   INT UNSIGNED   NOT NULL DEFAULT 0,
  created_at     DATETIME       NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (restaurant_id),
  -- money is whole Pakistani rupees (PKR): DECIMAL(10,2) holds e.g. 1250.00, never 1250.50
  CONSTRAINT chk_restaurants_min_order CHECK (min_order >= 0 AND min_order = ROUND(min_order)),
  CONSTRAINT chk_restaurants_rating    CHECK (rating_avg IS NULL OR rating_avg BETWEEN 1 AND 5)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Riders. status is managed by assign_rider (-> busy) and the order trigger
-- (-> available on delivered/cancelled).
CREATE TABLE riders (
  rider_id    INT UNSIGNED  NOT NULL AUTO_INCREMENT,
  full_name   VARCHAR(100)  NOT NULL,
  phone       VARCHAR(20)   NOT NULL,
  vehicle     ENUM('bike','scooter','car') NOT NULL DEFAULT 'scooter',
  status      ENUM('available','busy','offline') NOT NULL DEFAULT 'available',
  lat         DECIMAL(9,6)  NOT NULL,
  lng         DECIMAL(9,6)  NOT NULL,
  created_at  DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (rider_id),
  -- Pakistani mobile format 03XX-XXXXXXX (e.g. 0321-4567890)
  CONSTRAINT chk_riders_phone CHECK (REGEXP_LIKE(phone, '^03[0-9]{2}-[0-9]{7}$'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Everyone who uses the system: one row per person, with a role (DECISIONS D30).
--   customer : places orders; orders.customer_id / addresses.customer_id point here.
--              password_hash may be NULL: the generated customers have no login.
--   owner    : runs one restaurant (restaurant_id).
--   rider    : is one rider (rider_id); vehicle/status/location stay in riders.
--   admin    : no link.
-- The CHECK makes the link columns match the role. Its FKs use the default
-- RESTRICT because MySQL forbids CHECKs on columns with a cascading FK action.
CREATE TABLE users (
  user_id        INT UNSIGNED  NOT NULL AUTO_INCREMENT,
  full_name      VARCHAR(100)  NOT NULL,
  email          VARCHAR(255)  NOT NULL,
  phone          VARCHAR(20)   NULL,
  password_hash  CHAR(60)      NULL,                      -- bcrypt hash, never the password
  role           ENUM('customer','owner','rider','admin') NOT NULL,
  restaurant_id  INT UNSIGNED  NULL,
  rider_id       INT UNSIGNED  NULL,
  created_at     DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id),
  UNIQUE KEY uq_users_email (email),
  UNIQUE KEY uq_users_rider (rider_id),
  CONSTRAINT fk_users_restaurant FOREIGN KEY (restaurant_id) REFERENCES restaurants (restaurant_id),
  CONSTRAINT fk_users_rider      FOREIGN KEY (rider_id)      REFERENCES riders (rider_id),
  CONSTRAINT chk_users_role_link CHECK (
       (role = 'customer' AND restaurant_id IS NULL     AND rider_id IS NULL)
    OR (role = 'owner'    AND restaurant_id IS NOT NULL AND rider_id IS NULL)
    OR (role = 'rider'    AND rider_id IS NOT NULL      AND restaurant_id IS NULL)
    OR (role = 'admin'    AND restaurant_id IS NULL     AND rider_id IS NULL)),
  -- only customers may exist without a login (staff always log in)
  CONSTRAINT chk_users_login CHECK (role = 'customer' OR password_hash IS NOT NULL),
  -- Pakistani mobile format 03XX-XXXXXXX; staff accounts may leave it empty
  CONSTRAINT chk_users_phone CHECK (phone IS NULL OR REGEXP_LIKE(phone, '^03[0-9]{2}-[0-9]{7}$'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Delivery addresses; one customer (a users row with role 'customer') can have several.
CREATE TABLE addresses (
  address_id   INT UNSIGNED  NOT NULL AUTO_INCREMENT,
  customer_id  INT UNSIGNED  NOT NULL,                    -- users.user_id of a customer
  label        VARCHAR(30)   NOT NULL DEFAULT 'Home',
  line1        VARCHAR(200)  NOT NULL,
  area         VARCHAR(60)   NOT NULL,
  lat          DECIMAL(9,6)  NOT NULL,
  lng          DECIMAL(9,6)  NOT NULL,
  is_default   BOOLEAN       NOT NULL DEFAULT FALSE,
  PRIMARY KEY (address_id),
  CONSTRAINT fk_addresses_customer FOREIGN KEY (customer_id)
    REFERENCES users (user_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Cuisines (lookup). A restaurant can serve several: see restaurant_cuisine.
CREATE TABLE cuisine (
  cuisine_id  SMALLINT UNSIGNED NOT NULL AUTO_INCREMENT,
  name        VARCHAR(40)       NOT NULL,
  PRIMARY KEY (cuisine_id),
  UNIQUE KEY uq_cuisine_name (name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- M:N restaurants <-> cuisine. The composite PK allows each pair once.
-- is_primary marks the main cuisine (exactly one per restaurant; the generator
-- guarantees it, because a CHECK cannot look at other rows).
CREATE TABLE restaurant_cuisine (
  restaurant_id  INT UNSIGNED      NOT NULL,
  cuisine_id     SMALLINT UNSIGNED NOT NULL,
  is_primary     BOOLEAN           NOT NULL DEFAULT FALSE,
  PRIMARY KEY (restaurant_id, cuisine_id),
  KEY idx_restaurant_cuisine_cuisine (cuisine_id),       -- "restaurants serving cuisine X"
  CONSTRAINT fk_rc_restaurant FOREIGN KEY (restaurant_id) REFERENCES restaurants (restaurant_id) ON DELETE CASCADE,
  CONSTRAINT fk_rc_cuisine    FOREIGN KEY (cuisine_id)    REFERENCES cuisine (cuisine_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Menu categories (lookup): main, side, drink, dessert. label and sort_order
-- drive how the menu page groups items ("Mains" first).
CREATE TABLE menu_category (
  category_id  TINYINT UNSIGNED NOT NULL,
  name         VARCHAR(20)      NOT NULL,
  label        VARCHAR(30)      NOT NULL,
  sort_order   TINYINT UNSIGNED NOT NULL,
  PRIMARY KEY (category_id),
  UNIQUE KEY uq_menu_category_name (name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Fixed lookup rows: part of the schema, not of the generated data.
INSERT INTO menu_category (category_id, name, label, sort_order) VALUES
  (1, 'main', 'Mains', 1), (2, 'side', 'Sides', 2), (3, 'drink', 'Drinks', 3), (4, 'dessert', 'Desserts', 4);

-- Menu items belong to exactly one restaurant.
CREATE TABLE menu_items (
  item_id        INT UNSIGNED   NOT NULL AUTO_INCREMENT,
  restaurant_id  INT UNSIGNED   NOT NULL,
  name           VARCHAR(120)   NOT NULL,
  category_id    TINYINT UNSIGNED NOT NULL,
  price          DECIMAL(10,2)  NOT NULL,
  is_available   BOOLEAN        NOT NULL DEFAULT TRUE,
  PRIMARY KEY (item_id),
  UNIQUE KEY uq_menu_items_restaurant_name (restaurant_id, name),
  CONSTRAINT fk_menu_items_restaurant FOREIGN KEY (restaurant_id)
    REFERENCES restaurants (restaurant_id) ON DELETE CASCADE,
  CONSTRAINT fk_menu_items_category FOREIGN KEY (category_id)
    REFERENCES menu_category (category_id),
  CONSTRAINT chk_menu_items_price CHECK (price > 0 AND price = ROUND(price))   -- whole rupees
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Promo codes. restaurant_id NULL = valid at every restaurant.
-- usage_limit NULL = unlimited. times_used is a counter cache of the
-- promo_redemption rows, incremented by place_order under the promo's row lock.
CREATE TABLE promotions (
  promo_id        INT UNSIGNED   NOT NULL AUTO_INCREMENT,
  code            VARCHAR(30)    NOT NULL,
  restaurant_id   INT UNSIGNED   NULL,
  discount_type   ENUM('percent','flat') NOT NULL,
  discount_value  DECIMAL(10,2)  NOT NULL,
  max_discount    DECIMAL(10,2)  NULL,
  min_order       DECIMAL(10,2)  NOT NULL DEFAULT 0.00,
  valid_from      DATETIME       NOT NULL,
  valid_to        DATETIME       NOT NULL,
  usage_limit     INT UNSIGNED   NULL,
  times_used      INT UNSIGNED   NOT NULL DEFAULT 0,
  is_active       BOOLEAN        NOT NULL DEFAULT TRUE,
  PRIMARY KEY (promo_id),
  UNIQUE KEY uq_promotions_code (code),
  CONSTRAINT fk_promotions_restaurant FOREIGN KEY (restaurant_id)
    REFERENCES restaurants (restaurant_id) ON DELETE CASCADE,
  -- whole rupees (flat value, cap, minimum) and whole percentages
  CONSTRAINT chk_promotions_value   CHECK (discount_value > 0 AND discount_value = ROUND(discount_value)
                                         AND (max_discount IS NULL OR max_discount = ROUND(max_discount))
                                         AND min_order = ROUND(min_order)),
  CONSTRAINT chk_promotions_percent CHECK (discount_type <> 'percent' OR discount_value <= 100),
  CONSTRAINT chk_promotions_dates   CHECK (valid_to > valid_from),
  CONSTRAINT chk_promotions_usage   CHECK (usage_limit IS NULL OR times_used <= usage_limit)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Orders. Money columns are a snapshot taken when the order is placed, so
-- later menu price changes do not rewrite history.
-- Lifecycle (enforced by trigger):
--   placed -> accepted -> preparing -> ready -> picked_up -> delivered
--   placed / accepted / preparing -> cancelled
CREATE TABLE orders (
  order_id           INT UNSIGNED   NOT NULL AUTO_INCREMENT,
  customer_id        INT UNSIGNED   NOT NULL,                    -- users.user_id (role customer)
  restaurant_id      INT UNSIGNED   NOT NULL,
  address_id         INT UNSIGNED   NOT NULL,
  rider_id           INT UNSIGNED   NULL,
  status             ENUM('placed','accepted','preparing','ready','picked_up','delivered','cancelled')
                                    NOT NULL DEFAULT 'placed',
  subtotal           DECIMAL(10,2)  NOT NULL,
  discount           DECIMAL(10,2)  NOT NULL DEFAULT 0.00,
  delivery_fee       DECIMAL(10,2)  NOT NULL DEFAULT 0.00,
  total              DECIMAL(10,2)  NOT NULL,
  distance_km        DECIMAL(5,2)   NOT NULL,
  estimated_minutes  SMALLINT UNSIGNED NOT NULL,                 -- simple formula at order time
  predicted_minutes  SMALLINT UNSIGNED NULL,                     -- ML model prediction (API / backfill)
  actual_minutes     SMALLINT UNSIGNED NULL,
  placed_at          DATETIME       NOT NULL DEFAULT CURRENT_TIMESTAMP,
  delivered_at       DATETIME       NULL,
  cancelled_at       DATETIME       NULL,
  cancel_reason      VARCHAR(100)   NULL,
  PRIMARY KEY (order_id),
  CONSTRAINT fk_orders_customer   FOREIGN KEY (customer_id)   REFERENCES users (user_id),
  CONSTRAINT fk_orders_restaurant FOREIGN KEY (restaurant_id) REFERENCES restaurants (restaurant_id),
  CONSTRAINT fk_orders_address    FOREIGN KEY (address_id)    REFERENCES addresses (address_id),
  CONSTRAINT fk_orders_rider      FOREIGN KEY (rider_id)      REFERENCES riders (rider_id),
  CONSTRAINT chk_orders_money     CHECK (subtotal >= 0 AND discount >= 0 AND delivery_fee >= 0
                                         AND discount <= subtotal AND total >= 0),
  -- every amount is whole rupees (Rs); place_order rounds the fee and discount
  CONSTRAINT chk_orders_whole_rs  CHECK (subtotal = ROUND(subtotal) AND discount = ROUND(discount)
                                         AND delivery_fee = ROUND(delivery_fee) AND total = ROUND(total)),
  CONSTRAINT chk_orders_distance  CHECK (distance_km >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Which promo an order used (0 or 1 per order: order_id UNIQUE). Written by
-- place_order in the same transaction as the order. The discount amount stays in
-- orders.discount (part of the money snapshot), so it is not repeated here.
CREATE TABLE promo_redemption (
  redemption_id  INT UNSIGNED  NOT NULL AUTO_INCREMENT,
  promo_id       INT UNSIGNED  NOT NULL,
  order_id       INT UNSIGNED  NOT NULL,
  redeemed_at    DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (redemption_id),
  UNIQUE KEY uq_promo_redemption_order (order_id),
  CONSTRAINT fk_redemption_promo FOREIGN KEY (promo_id) REFERENCES promotions (promo_id),
  CONSTRAINT fk_redemption_order FOREIGN KEY (order_id) REFERENCES orders (order_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Line items. unit_price is the price at order time.
CREATE TABLE order_items (
  order_id    INT UNSIGNED      NOT NULL,
  item_id     INT UNSIGNED      NOT NULL,
  quantity    SMALLINT UNSIGNED NOT NULL,
  unit_price  DECIMAL(10,2)     NOT NULL,
  PRIMARY KEY (order_id, item_id),
  CONSTRAINT fk_order_items_order FOREIGN KEY (order_id) REFERENCES orders (order_id) ON DELETE CASCADE,
  CONSTRAINT fk_order_items_item  FOREIGN KEY (item_id)  REFERENCES menu_items (item_id),
  CONSTRAINT chk_order_items_qty   CHECK (quantity > 0),
  CONSTRAINT chk_order_items_price CHECK (unit_price > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Audit trail of every status change (written by trigger; old_status NULL
-- marks the initial 'placed' row).
CREATE TABLE order_status_history (
  history_id  BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  order_id    INT UNSIGNED    NOT NULL,
  old_status  ENUM('placed','accepted','preparing','ready','picked_up','delivered','cancelled') NULL,
  new_status  ENUM('placed','accepted','preparing','ready','picked_up','delivered','cancelled') NOT NULL,
  changed_at  DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (history_id),
  CONSTRAINT fk_history_order FOREIGN KEY (order_id) REFERENCES orders (order_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- One payment per order.
CREATE TABLE payments (
  payment_id  INT UNSIGNED   NOT NULL AUTO_INCREMENT,
  order_id    INT UNSIGNED   NOT NULL,
  method      ENUM('card','cash','wallet') NOT NULL,
  amount      DECIMAL(10,2)  NOT NULL,
  status      ENUM('pending','paid','refunded','void') NOT NULL DEFAULT 'pending',
  paid_at     DATETIME       NULL,
  PRIMARY KEY (payment_id),
  UNIQUE KEY uq_payments_order (order_id),
  CONSTRAINT fk_payments_order FOREIGN KEY (order_id) REFERENCES orders (order_id) ON DELETE CASCADE,
  CONSTRAINT chk_payments_amount CHECK (amount >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- One review per order. Customer and restaurant are reached through the
-- order (not copied here), so they can never disagree with it (3NF).
CREATE TABLE reviews (
  review_id   INT UNSIGNED     NOT NULL AUTO_INCREMENT,
  order_id    INT UNSIGNED     NOT NULL,
  rating      TINYINT UNSIGNED NOT NULL,
  comment     VARCHAR(500)     NULL,
  created_at  DATETIME         NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (review_id),
  UNIQUE KEY uq_reviews_order (order_id),
  CONSTRAINT fk_reviews_order FOREIGN KEY (order_id) REFERENCES orders (order_id) ON DELETE CASCADE,
  CONSTRAINT chk_reviews_rating CHECK (rating BETWEEN 1 AND 5)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- "People also ordered": item -> associated item rules mined by ml/fbt.py
-- (apriori). PK (item_id, associated_item_id) also serves the lookup
-- "rules for the items in my cart".
CREATE TABLE item_association (
  item_id             INT UNSIGNED   NOT NULL,
  associated_item_id  INT UNSIGNED   NOT NULL,
  support             DECIMAL(8,6)   NOT NULL,
  confidence          DECIMAL(8,6)   NOT NULL,
  lift                DECIMAL(10,4)  NOT NULL,
  PRIMARY KEY (item_id, associated_item_id),
  CONSTRAINT fk_assoc_item       FOREIGN KEY (item_id)            REFERENCES menu_items (item_id) ON DELETE CASCADE,
  CONSTRAINT fk_assoc_associated FOREIGN KEY (associated_item_id) REFERENCES menu_items (item_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
