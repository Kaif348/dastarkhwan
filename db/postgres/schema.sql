-- =============================================================================
-- Dastarkhwan - schema (PostgreSQL 16+)
--
-- The same 16 tables, columns, keys, CHECKs and ON DELETE rules as the MySQL
-- version (db/mysql/schema.sql). Only the physical layer differs:
--   AUTO_INCREMENT          -> GENERATED ALWAYS AS IDENTITY
--   inline ENUM(...)        -> named types (CREATE TYPE ... AS ENUM)
--   INT/SMALLINT UNSIGNED   -> INTEGER + CHECK (... >= 0)
--   DATETIME                -> TIMESTAMPTZ(0)   (an instant, whole seconds)
--   utf8mb4_0900_ai_ci      -> the collation ci_ai, on the columns that are looked up by text
--
-- Run by `npm run db:setup` as the first file. It only CREATEs: if the tables are
-- already there it stops with an error and changes nothing. To start again:
-- `npm run db:reset` (runs drop.sql first).
-- =============================================================================

-- Pakistan time. A TIMESTAMPTZ stores an instant; the session time zone decides how it
-- is shown and how a text without an offset is read. The setting belongs to the database,
-- so every new connection gets it, also through Neon's connection pooler.
-- (Code that needs local time still says AT TIME ZONE 'Asia/Karachi' explicitly.)
DO $$
BEGIN
  EXECUTE format('ALTER DATABASE %I SET timezone = %L', current_database(), 'Asia/Karachi');
END $$;
SET timezone = 'Asia/Karachi';                      -- and for this connection, now

-- MySQL compares text without looking at case or accents: 'welcome10' finds WELCOME10, and
-- two accounts cannot differ only in the case of the email. PostgreSQL compares exactly.
-- This ICU collation (level 1 = base letters only) brings the MySQL rule back.
CREATE COLLATION ci_ai (provider = icu, locale = 'und-u-ks-level1', deterministic = false);

-- ---------------------------------------------------------------------------
-- 1. ENUM types. The order of the values is also their sort order.
-- ---------------------------------------------------------------------------
CREATE TYPE vehicle_type   AS ENUM ('bike', 'scooter', 'car');
CREATE TYPE rider_status   AS ENUM ('available', 'busy', 'offline');
CREATE TYPE user_role      AS ENUM ('customer', 'owner', 'rider', 'admin');
CREATE TYPE discount_type  AS ENUM ('percent', 'flat');
CREATE TYPE order_status   AS ENUM ('placed', 'accepted', 'preparing', 'ready', 'picked_up', 'delivered', 'cancelled');
CREATE TYPE payment_method AS ENUM ('card', 'cash', 'wallet');
CREATE TYPE payment_status AS ENUM ('pending', 'paid', 'refunded', 'void');

-- ---------------------------------------------------------------------------
-- 2. Tables, parents before children.
-- ---------------------------------------------------------------------------

-- Restaurants. Opening hours are TIME values:
--   opens_at <  closes_at -> same-day hours (e.g. 10:00-23:00)
--   opens_at >  closes_at -> crosses midnight (e.g. 18:00-02:00)
--   opens_at =  closes_at -> open 24 hours
-- rating_avg / rating_count are kept up to date by a trigger on reviews.
CREATE TABLE restaurants (
  restaurant_id    INTEGER        GENERATED ALWAYS AS IDENTITY,
  name             VARCHAR(120)   NOT NULL,
  area             VARCHAR(60)    NOT NULL,                 -- one of the 8 names in data/areas.json
  lat              DECIMAL(9,6)   NOT NULL,
  lng              DECIMAL(9,6)   NOT NULL,
  opens_at         TIME           NOT NULL,
  closes_at        TIME           NOT NULL,
  min_order        DECIMAL(10,2)  NOT NULL DEFAULT 0.00,
  avg_prep_minutes INTEGER        NOT NULL DEFAULT 15,      -- typical kitchen time; refreshed from history by generate_data.py
  is_active        BOOLEAN        NOT NULL DEFAULT TRUE,
  rating_avg       DECIMAL(3,2)   NULL,
  rating_count     INTEGER        NOT NULL DEFAULT 0,
  created_at       TIMESTAMPTZ(0) NOT NULL DEFAULT now(),
  PRIMARY KEY (restaurant_id),
  -- money is whole Pakistani rupees (PKR): DECIMAL(10,2) holds e.g. 1250.00, never 1250.50
  CONSTRAINT chk_restaurants_min_order CHECK (min_order >= 0 AND min_order = ROUND(min_order)),
  CONSTRAINT chk_restaurants_rating    CHECK (rating_avg IS NULL OR rating_avg BETWEEN 1 AND 5),
  CONSTRAINT chk_restaurants_unsigned  CHECK (avg_prep_minutes >= 0 AND rating_count >= 0)
);

-- Riders. status is managed by assign_rider (-> busy) and the order trigger
-- (-> available on delivered/cancelled).
CREATE TABLE riders (
  rider_id    INTEGER        GENERATED ALWAYS AS IDENTITY,
  full_name   VARCHAR(100)   NOT NULL,
  phone       VARCHAR(20)    NOT NULL,
  vehicle     vehicle_type   NOT NULL DEFAULT 'scooter',
  status      rider_status   NOT NULL DEFAULT 'available',
  lat         DECIMAL(9,6)   NOT NULL,
  lng         DECIMAL(9,6)   NOT NULL,
  created_at  TIMESTAMPTZ(0) NOT NULL DEFAULT now(),
  PRIMARY KEY (rider_id),
  -- Pakistani mobile format 03XX-XXXXXXX (e.g. 0321-4567890)
  CONSTRAINT chk_riders_phone CHECK (phone ~ '^03[0-9]{2}-[0-9]{7}$')
);

-- Everyone who uses the system: one row per person, with a role (DECISIONS D30).
--   customer : places orders; orders.customer_id / addresses.customer_id point here.
--              password_hash may be NULL: the generated customers have no login.
--   owner    : runs one restaurant (restaurant_id).
--   rider    : is one rider (rider_id); vehicle/status/location stay in riders.
--   admin    : no link.
-- The CHECK makes the link columns match the role.
CREATE TABLE users (
  user_id        INTEGER        GENERATED ALWAYS AS IDENTITY,
  full_name      VARCHAR(100)   NOT NULL,
  email          VARCHAR(255)   COLLATE ci_ai NOT NULL,
  phone          VARCHAR(20)    NULL,
  password_hash  CHAR(60)       NULL,                      -- bcrypt hash, never the password
  role           user_role      NOT NULL,
  restaurant_id  INTEGER        NULL,
  rider_id       INTEGER        NULL,
  created_at     TIMESTAMPTZ(0) NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id),
  CONSTRAINT uq_users_email UNIQUE (email),
  CONSTRAINT uq_users_rider UNIQUE (rider_id),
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
  CONSTRAINT chk_users_phone CHECK (phone IS NULL OR phone ~ '^03[0-9]{2}-[0-9]{7}$')
);

-- Delivery addresses; one customer (a users row with role 'customer') can have several.
CREATE TABLE addresses (
  address_id   INTEGER       GENERATED ALWAYS AS IDENTITY,
  customer_id  INTEGER       NOT NULL,                    -- users.user_id of a customer
  label        VARCHAR(30)   NOT NULL DEFAULT 'Home',
  line1        VARCHAR(200)  NOT NULL,
  area         VARCHAR(60)   NOT NULL,
  lat          DECIMAL(9,6)  NOT NULL,
  lng          DECIMAL(9,6)  NOT NULL,
  is_default   BOOLEAN       NOT NULL DEFAULT FALSE,
  PRIMARY KEY (address_id),
  CONSTRAINT fk_addresses_customer FOREIGN KEY (customer_id)
    REFERENCES users (user_id) ON DELETE CASCADE
);

-- Cuisines (lookup). A restaurant can serve several: see restaurant_cuisine.
CREATE TABLE cuisine (
  cuisine_id  SMALLINT     GENERATED ALWAYS AS IDENTITY,
  name        VARCHAR(40)  COLLATE ci_ai NOT NULL,
  PRIMARY KEY (cuisine_id),
  CONSTRAINT uq_cuisine_name UNIQUE (name)
);

-- M:N restaurants <-> cuisine. The composite PK allows each pair once.
-- is_primary marks the main cuisine (exactly one per restaurant; the generator
-- guarantees it, because a CHECK cannot look at other rows).
CREATE TABLE restaurant_cuisine (
  restaurant_id  INTEGER   NOT NULL,
  cuisine_id     SMALLINT  NOT NULL,
  is_primary     BOOLEAN   NOT NULL DEFAULT FALSE,
  PRIMARY KEY (restaurant_id, cuisine_id),
  CONSTRAINT fk_rc_restaurant FOREIGN KEY (restaurant_id) REFERENCES restaurants (restaurant_id) ON DELETE CASCADE,
  CONSTRAINT fk_rc_cuisine    FOREIGN KEY (cuisine_id)    REFERENCES cuisine (cuisine_id)
);

-- Menu categories (lookup): main, side, drink, dessert. label and sort_order
-- drive how the menu page groups items ("Mains" first).
CREATE TABLE menu_category (
  category_id  SMALLINT     NOT NULL,
  name         VARCHAR(20)  COLLATE ci_ai NOT NULL,
  label        VARCHAR(30)  NOT NULL,
  sort_order   SMALLINT     NOT NULL,
  PRIMARY KEY (category_id),
  CONSTRAINT uq_menu_category_name UNIQUE (name)
);

-- Fixed lookup rows: part of the schema, not of the generated data.
INSERT INTO menu_category (category_id, name, label, sort_order) VALUES
  (1, 'main', 'Mains', 1), (2, 'side', 'Sides', 2), (3, 'drink', 'Drinks', 3), (4, 'dessert', 'Desserts', 4);

-- Menu items belong to exactly one restaurant.
CREATE TABLE menu_items (
  item_id        INTEGER        GENERATED ALWAYS AS IDENTITY,
  restaurant_id  INTEGER        NOT NULL,
  name           VARCHAR(120)   COLLATE ci_ai NOT NULL,
  category_id    SMALLINT       NOT NULL,
  price          DECIMAL(10,2)  NOT NULL,
  is_available   BOOLEAN        NOT NULL DEFAULT TRUE,
  PRIMARY KEY (item_id),
  CONSTRAINT uq_menu_items_restaurant_name UNIQUE (restaurant_id, name),
  CONSTRAINT fk_menu_items_restaurant FOREIGN KEY (restaurant_id)
    REFERENCES restaurants (restaurant_id) ON DELETE CASCADE,
  CONSTRAINT fk_menu_items_category FOREIGN KEY (category_id)
    REFERENCES menu_category (category_id),
  CONSTRAINT chk_menu_items_price CHECK (price > 0 AND price = ROUND(price))   -- whole rupees
);

-- Promo codes. restaurant_id NULL = valid at every restaurant.
-- usage_limit NULL = unlimited. times_used is a counter cache of the
-- promo_redemption rows, incremented by place_order under the promo's row lock.
CREATE TABLE promotions (
  promo_id        INTEGER        GENERATED ALWAYS AS IDENTITY,
  code            VARCHAR(30)    COLLATE ci_ai NOT NULL,
  restaurant_id   INTEGER        NULL,
  discount_type   discount_type  NOT NULL,
  discount_value  DECIMAL(10,2)  NOT NULL,
  max_discount    DECIMAL(10,2)  NULL,
  min_order       DECIMAL(10,2)  NOT NULL DEFAULT 0.00,
  valid_from      TIMESTAMPTZ(0) NOT NULL,
  valid_to        TIMESTAMPTZ(0) NOT NULL,
  usage_limit     INTEGER        NULL,
  times_used      INTEGER        NOT NULL DEFAULT 0,
  is_active       BOOLEAN        NOT NULL DEFAULT TRUE,
  PRIMARY KEY (promo_id),
  CONSTRAINT uq_promotions_code UNIQUE (code),
  CONSTRAINT fk_promotions_restaurant FOREIGN KEY (restaurant_id)
    REFERENCES restaurants (restaurant_id) ON DELETE CASCADE,
  -- whole rupees (flat value, cap, minimum) and whole percentages
  CONSTRAINT chk_promotions_value    CHECK (discount_value > 0 AND discount_value = ROUND(discount_value)
                                            AND (max_discount IS NULL OR max_discount = ROUND(max_discount))
                                            AND min_order = ROUND(min_order)),
  CONSTRAINT chk_promotions_percent  CHECK (discount_type <> 'percent' OR discount_value <= 100),
  CONSTRAINT chk_promotions_dates    CHECK (valid_to > valid_from),
  CONSTRAINT chk_promotions_usage    CHECK (usage_limit IS NULL OR times_used <= usage_limit),
  CONSTRAINT chk_promotions_unsigned CHECK (times_used >= 0 AND (usage_limit IS NULL OR usage_limit >= 0))
);

-- Orders. Money columns are a snapshot taken when the order is placed, so
-- later menu price changes do not rewrite history.
-- Lifecycle (enforced by trigger):
--   placed -> accepted -> preparing -> ready -> picked_up -> delivered
--   placed / accepted / preparing -> cancelled
CREATE TABLE orders (
  order_id           INTEGER        GENERATED ALWAYS AS IDENTITY,
  customer_id        INTEGER        NOT NULL,                    -- users.user_id (role customer)
  restaurant_id      INTEGER        NOT NULL,
  address_id         INTEGER        NOT NULL,
  rider_id           INTEGER        NULL,
  status             order_status   NOT NULL DEFAULT 'placed',
  subtotal           DECIMAL(10,2)  NOT NULL,
  discount           DECIMAL(10,2)  NOT NULL DEFAULT 0.00,
  delivery_fee       DECIMAL(10,2)  NOT NULL DEFAULT 0.00,
  total              DECIMAL(10,2)  NOT NULL,
  distance_km        DECIMAL(5,2)   NOT NULL,
  estimated_minutes  INTEGER        NOT NULL,                    -- simple formula at order time
  predicted_minutes  INTEGER        NULL,                        -- ML model prediction (API / backfill)
  actual_minutes     INTEGER        NULL,
  placed_at          TIMESTAMPTZ(0) NOT NULL DEFAULT now(),
  delivered_at       TIMESTAMPTZ(0) NULL,
  cancelled_at       TIMESTAMPTZ(0) NULL,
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
  CONSTRAINT chk_orders_distance  CHECK (distance_km >= 0),
  CONSTRAINT chk_orders_unsigned  CHECK (estimated_minutes >= 0
                                         AND (predicted_minutes IS NULL OR predicted_minutes >= 0)
                                         AND (actual_minutes IS NULL OR actual_minutes >= 0))
);

-- Which promo an order used (0 or 1 per order: order_id UNIQUE). Written by
-- place_order in the same transaction as the order. The discount amount stays in
-- orders.discount (part of the money snapshot), so it is not repeated here.
CREATE TABLE promo_redemption (
  redemption_id  INTEGER        GENERATED ALWAYS AS IDENTITY,
  promo_id       INTEGER        NOT NULL,
  order_id       INTEGER        NOT NULL,
  redeemed_at    TIMESTAMPTZ(0) NOT NULL DEFAULT now(),
  PRIMARY KEY (redemption_id),
  CONSTRAINT uq_promo_redemption_order UNIQUE (order_id),
  CONSTRAINT fk_redemption_promo FOREIGN KEY (promo_id) REFERENCES promotions (promo_id),
  CONSTRAINT fk_redemption_order FOREIGN KEY (order_id) REFERENCES orders (order_id) ON DELETE CASCADE
);

-- Line items. unit_price is the price at order time.
CREATE TABLE order_items (
  order_id    INTEGER        NOT NULL,
  item_id     INTEGER        NOT NULL,
  quantity    INTEGER        NOT NULL,
  unit_price  DECIMAL(10,2)  NOT NULL,
  PRIMARY KEY (order_id, item_id),
  CONSTRAINT fk_order_items_order FOREIGN KEY (order_id) REFERENCES orders (order_id) ON DELETE CASCADE,
  CONSTRAINT fk_order_items_item  FOREIGN KEY (item_id)  REFERENCES menu_items (item_id),
  CONSTRAINT chk_order_items_qty   CHECK (quantity > 0),
  CONSTRAINT chk_order_items_price CHECK (unit_price > 0)
);

-- Audit trail of every status change (written by trigger; old_status NULL
-- marks the initial 'placed' row).
CREATE TABLE order_status_history (
  history_id  BIGINT         GENERATED ALWAYS AS IDENTITY,
  order_id    INTEGER        NOT NULL,
  old_status  order_status   NULL,
  new_status  order_status   NOT NULL,
  changed_at  TIMESTAMPTZ(0) NOT NULL DEFAULT now(),
  PRIMARY KEY (history_id),
  CONSTRAINT fk_history_order FOREIGN KEY (order_id) REFERENCES orders (order_id) ON DELETE CASCADE
);

-- One payment per order.
CREATE TABLE payments (
  payment_id  INTEGER        GENERATED ALWAYS AS IDENTITY,
  order_id    INTEGER        NOT NULL,
  method      payment_method NOT NULL,
  amount      DECIMAL(10,2)  NOT NULL,
  status      payment_status NOT NULL DEFAULT 'pending',
  paid_at     TIMESTAMPTZ(0) NULL,
  PRIMARY KEY (payment_id),
  CONSTRAINT uq_payments_order UNIQUE (order_id),
  CONSTRAINT fk_payments_order FOREIGN KEY (order_id) REFERENCES orders (order_id) ON DELETE CASCADE,
  CONSTRAINT chk_payments_amount CHECK (amount >= 0)
);

-- One review per order. Customer and restaurant are reached through the
-- order (not copied here), so they can never disagree with it (3NF).
CREATE TABLE reviews (
  review_id   INTEGER        GENERATED ALWAYS AS IDENTITY,
  order_id    INTEGER        NOT NULL,
  rating      SMALLINT       NOT NULL,
  comment     VARCHAR(500)   NULL,
  created_at  TIMESTAMPTZ(0) NOT NULL DEFAULT now(),
  PRIMARY KEY (review_id),
  CONSTRAINT uq_reviews_order UNIQUE (order_id),
  CONSTRAINT fk_reviews_order FOREIGN KEY (order_id) REFERENCES orders (order_id) ON DELETE CASCADE,
  CONSTRAINT chk_reviews_rating CHECK (rating BETWEEN 1 AND 5)
);

-- "People also ordered": item -> associated item rules mined by ml/fbt.py
-- (apriori). PK (item_id, associated_item_id) also serves the lookup
-- "rules for the items in my cart".
CREATE TABLE item_association (
  item_id             INTEGER        NOT NULL,
  associated_item_id  INTEGER        NOT NULL,
  support             DECIMAL(8,6)   NOT NULL,
  confidence          DECIMAL(8,6)   NOT NULL,
  lift                DECIMAL(10,4)  NOT NULL,
  PRIMARY KEY (item_id, associated_item_id),
  CONSTRAINT fk_assoc_item       FOREIGN KEY (item_id)            REFERENCES menu_items (item_id) ON DELETE CASCADE,
  CONSTRAINT fk_assoc_associated FOREIGN KEY (associated_item_id) REFERENCES menu_items (item_id) ON DELETE CASCADE
);
