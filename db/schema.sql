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
DROP TABLE IF EXISTS users;
DROP TABLE IF EXISTS reviews;
DROP TABLE IF EXISTS payments;
DROP TABLE IF EXISTS order_status_history;
DROP TABLE IF EXISTS order_items;
DROP TABLE IF EXISTS orders;
DROP TABLE IF EXISTS promotions;
DROP TABLE IF EXISTS menu_items;
DROP TABLE IF EXISTS riders;
DROP TABLE IF EXISTS addresses;
DROP TABLE IF EXISTS restaurants;
DROP TABLE IF EXISTS customers;

-- ---------------------------------------------------------------------------
-- 2. CREATE in FK-safe order: parents before children.
-- ---------------------------------------------------------------------------

-- Customers who place orders.
CREATE TABLE customers (
  customer_id  INT UNSIGNED  NOT NULL AUTO_INCREMENT,
  full_name    VARCHAR(100)  NOT NULL,
  email        VARCHAR(255)  NOT NULL,
  phone        VARCHAR(20)   NOT NULL,
  created_at   DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (customer_id),
  UNIQUE KEY uq_customers_email (email)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Restaurants. Opening hours are TIME values:
--   opens_at <  closes_at -> same-day hours (e.g. 10:00-23:00)
--   opens_at >  closes_at -> crosses midnight (e.g. 18:00-02:00)
--   opens_at =  closes_at -> open 24 hours
-- rating_avg / rating_count are kept up to date by a trigger on reviews.
CREATE TABLE restaurants (
  restaurant_id  INT UNSIGNED   NOT NULL AUTO_INCREMENT,
  name           VARCHAR(120)   NOT NULL,
  cuisine        VARCHAR(40)    NOT NULL,
  area           VARCHAR(60)    NOT NULL,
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
  CONSTRAINT chk_restaurants_min_order CHECK (min_order >= 0),
  CONSTRAINT chk_restaurants_rating    CHECK (rating_avg IS NULL OR rating_avg BETWEEN 1 AND 5)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Delivery addresses; one customer can have several.
CREATE TABLE addresses (
  address_id   INT UNSIGNED  NOT NULL AUTO_INCREMENT,
  customer_id  INT UNSIGNED  NOT NULL,
  label        VARCHAR(30)   NOT NULL DEFAULT 'Home',
  line1        VARCHAR(200)  NOT NULL,
  area         VARCHAR(60)   NOT NULL,
  lat          DECIMAL(9,6)  NOT NULL,
  lng          DECIMAL(9,6)  NOT NULL,
  is_default   BOOLEAN       NOT NULL DEFAULT FALSE,
  PRIMARY KEY (address_id),
  CONSTRAINT fk_addresses_customer FOREIGN KEY (customer_id)
    REFERENCES customers (customer_id) ON DELETE CASCADE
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
  PRIMARY KEY (rider_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Login accounts for the web app. One role per account; the link column that
-- matches the role points at the person/restaurant (CHECK enforces it).
-- FKs use the default RESTRICT because MySQL forbids CHECKs on columns that
-- have a cascading FK action.
CREATE TABLE users (
  user_id        INT UNSIGNED  NOT NULL AUTO_INCREMENT,
  email          VARCHAR(255)  NOT NULL,
  password_hash  CHAR(60)      NOT NULL,                  -- bcrypt hash, never the password
  role           ENUM('customer','owner','rider','admin') NOT NULL,
  customer_id    INT UNSIGNED  NULL,
  restaurant_id  INT UNSIGNED  NULL,
  rider_id       INT UNSIGNED  NULL,
  created_at     DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id),
  UNIQUE KEY uq_users_email (email),
  UNIQUE KEY uq_users_customer (customer_id),
  UNIQUE KEY uq_users_rider (rider_id),
  CONSTRAINT fk_users_customer   FOREIGN KEY (customer_id)   REFERENCES customers (customer_id),
  CONSTRAINT fk_users_restaurant FOREIGN KEY (restaurant_id) REFERENCES restaurants (restaurant_id),
  CONSTRAINT fk_users_rider      FOREIGN KEY (rider_id)      REFERENCES riders (rider_id),
  CONSTRAINT chk_users_role_link CHECK (
       (role = 'customer' AND customer_id IS NOT NULL AND restaurant_id IS NULL AND rider_id IS NULL)
    OR (role = 'owner'    AND restaurant_id IS NOT NULL AND customer_id IS NULL AND rider_id IS NULL)
    OR (role = 'rider'    AND rider_id IS NOT NULL AND customer_id IS NULL AND restaurant_id IS NULL)
    OR (role = 'admin'    AND customer_id IS NULL AND restaurant_id IS NULL AND rider_id IS NULL))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Menu items belong to exactly one restaurant.
CREATE TABLE menu_items (
  item_id        INT UNSIGNED   NOT NULL AUTO_INCREMENT,
  restaurant_id  INT UNSIGNED   NOT NULL,
  name           VARCHAR(120)   NOT NULL,
  category       ENUM('main','side','drink','dessert') NOT NULL,
  price          DECIMAL(10,2)  NOT NULL,
  is_available   BOOLEAN        NOT NULL DEFAULT TRUE,
  PRIMARY KEY (item_id),
  UNIQUE KEY uq_menu_items_restaurant_name (restaurant_id, name),
  CONSTRAINT fk_menu_items_restaurant FOREIGN KEY (restaurant_id)
    REFERENCES restaurants (restaurant_id) ON DELETE CASCADE,
  CONSTRAINT chk_menu_items_price CHECK (price > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Promo codes. restaurant_id NULL = valid at every restaurant.
-- usage_limit NULL = unlimited. times_used is incremented by place_order.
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
  CONSTRAINT chk_promotions_value   CHECK (discount_value > 0),
  CONSTRAINT chk_promotions_percent CHECK (discount_type <> 'percent' OR discount_value <= 100),
  CONSTRAINT chk_promotions_dates   CHECK (valid_to > valid_from),
  CONSTRAINT chk_promotions_usage   CHECK (usage_limit IS NULL OR times_used <= usage_limit)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Orders. Money columns are a snapshot taken when the order is placed, so
-- later menu price changes do not rewrite history.
-- Lifecycle (enforced by trigger):
--   placed -> confirmed -> preparing -> ready -> picked_up -> delivered
--   ('confirmed' is shown as "accepted" in the owner UI/API)
--   placed / confirmed / preparing -> cancelled
CREATE TABLE orders (
  order_id           INT UNSIGNED   NOT NULL AUTO_INCREMENT,
  customer_id        INT UNSIGNED   NOT NULL,
  restaurant_id      INT UNSIGNED   NOT NULL,
  address_id         INT UNSIGNED   NOT NULL,
  rider_id           INT UNSIGNED   NULL,
  promo_id           INT UNSIGNED   NULL,
  status             ENUM('placed','confirmed','preparing','ready','picked_up','delivered','cancelled')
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
  CONSTRAINT fk_orders_customer   FOREIGN KEY (customer_id)   REFERENCES customers (customer_id),
  CONSTRAINT fk_orders_restaurant FOREIGN KEY (restaurant_id) REFERENCES restaurants (restaurant_id),
  CONSTRAINT fk_orders_address    FOREIGN KEY (address_id)    REFERENCES addresses (address_id),
  CONSTRAINT fk_orders_rider      FOREIGN KEY (rider_id)      REFERENCES riders (rider_id),
  CONSTRAINT fk_orders_promo      FOREIGN KEY (promo_id)      REFERENCES promotions (promo_id),
  CONSTRAINT chk_orders_money     CHECK (subtotal >= 0 AND discount >= 0 AND delivery_fee >= 0
                                         AND discount <= subtotal AND total >= 0),
  CONSTRAINT chk_orders_distance  CHECK (distance_km >= 0)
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
  old_status  ENUM('placed','confirmed','preparing','ready','picked_up','delivered','cancelled') NULL,
  new_status  ENUM('placed','confirmed','preparing','ready','picked_up','delivered','cancelled') NOT NULL,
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
