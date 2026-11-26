# ER diagram (16 tables)

Paste the block below into <https://mermaid.live> (or any Mermaid viewer) to export a PNG.
GitHub and VS Code (with a Mermaid extension) render it directly. It matches `db/schema.sql`.

```mermaid
erDiagram
    USERS ||--o{ ADDRESSES : "customer has"
    USERS ||--o{ ORDERS : "customer places"
    RESTAURANTS |o--o{ USERS : "owner runs"
    RIDERS |o--o| USERS : "rider logs in as"
    RESTAURANTS ||--|{ RESTAURANT_CUISINE : "serves"
    CUISINE ||--o{ RESTAURANT_CUISINE : "served by"
    RESTAURANTS ||--o{ MENU_ITEMS : "offers"
    MENU_CATEGORY ||--o{ MENU_ITEMS : "groups"
    RESTAURANTS ||--o{ ORDERS : "receives"
    RESTAURANTS |o--o{ PROMOTIONS : "may own"
    RIDERS |o--o{ ORDERS : "delivers"
    ADDRESSES ||--o{ ORDERS : "delivered to"
    PROMOTIONS ||--o{ PROMO_REDEMPTION : "redeemed in"
    ORDERS ||--o| PROMO_REDEMPTION : "uses 0..1 promo"
    ORDERS ||--|{ ORDER_ITEMS : "contains"
    MENU_ITEMS ||--o{ ORDER_ITEMS : "appears in"
    ORDERS ||--|{ ORDER_STATUS_HISTORY : "logs"
    ORDERS ||--|| PAYMENTS : "paid by"
    ORDERS ||--o| REVIEWS : "reviewed in"
    MENU_ITEMS ||--o{ ITEM_ASSOCIATION : "antecedent"
    MENU_ITEMS ||--o{ ITEM_ASSOCIATION : "suggested"

    USERS {
        int user_id PK
        varchar full_name
        varchar email UK
        varchar phone "03XX-XXXXXXX or NULL"
        char password_hash "bcrypt; NULL = customer without login"
        enum role "customer owner rider admin"
        int restaurant_id FK "owner only"
        int rider_id FK, UK "rider only"
        datetime created_at
    }
    ADDRESSES {
        int address_id PK
        int customer_id FK "users.user_id"
        varchar label
        varchar line1 "House 12, Street 4, G-9/2"
        varchar area "one of 8 real areas"
        decimal lat
        decimal lng
        bool is_default
    }
    RESTAURANTS {
        int restaurant_id PK
        varchar name
        varchar area
        decimal lat
        decimal lng
        time opens_at
        time closes_at
        decimal min_order "whole Rs"
        smallint avg_prep_minutes
        bool is_active
        decimal rating_avg "cache, trigger-maintained"
        int rating_count "cache, trigger-maintained"
    }
    CUISINE {
        smallint cuisine_id PK
        varchar name UK
    }
    RESTAURANT_CUISINE {
        int restaurant_id PK, FK
        smallint cuisine_id PK, FK
        bool is_primary "one per restaurant"
    }
    MENU_CATEGORY {
        tinyint category_id PK
        varchar name UK "main side drink dessert"
        varchar label "Mains ..."
        tinyint sort_order
    }
    MENU_ITEMS {
        int item_id PK
        int restaurant_id FK "UK with name"
        varchar name
        tinyint category_id FK
        decimal price "whole Rs (CHECK)"
        bool is_available
    }
    RIDERS {
        int rider_id PK
        varchar full_name
        varchar phone "03XX-XXXXXXX (CHECK)"
        enum vehicle
        enum status "available busy offline"
        decimal lat
        decimal lng
    }
    PROMOTIONS {
        int promo_id PK
        varchar code UK
        int restaurant_id FK "NULL = all restaurants"
        enum discount_type "percent flat"
        decimal discount_value "Rs (flat) or % (percent), whole"
        decimal max_discount
        decimal min_order
        datetime valid_from
        datetime valid_to
        int usage_limit
        int times_used "counter cache of redemptions"
        bool is_active
    }
    PROMO_REDEMPTION {
        int redemption_id PK
        int promo_id FK
        int order_id FK, UK
        datetime redeemed_at
    }
    ORDERS {
        int order_id PK
        int customer_id FK "users.user_id"
        int restaurant_id FK
        int address_id FK
        int rider_id FK "NULL until assigned"
        enum status "placed accepted preparing ready picked_up delivered cancelled"
        decimal subtotal "snapshot, whole Rs"
        decimal discount
        decimal delivery_fee "Rs 50 + Rs 15/km"
        decimal total
        decimal distance_km
        smallint estimated_minutes "formula"
        smallint predicted_minutes "ML model"
        smallint actual_minutes "set by trigger"
        datetime placed_at
        datetime delivered_at "set by trigger"
        datetime cancelled_at
        varchar cancel_reason
    }
    ORDER_ITEMS {
        int order_id PK, FK
        int item_id PK, FK
        smallint quantity
        decimal unit_price "price snapshot"
    }
    ORDER_STATUS_HISTORY {
        bigint history_id PK
        int order_id FK
        enum old_status
        enum new_status
        datetime changed_at
    }
    PAYMENTS {
        int payment_id PK
        int order_id FK, UK
        enum method "card cash wallet"
        decimal amount
        enum status "pending paid refunded void"
        datetime paid_at
    }
    REVIEWS {
        int review_id PK
        int order_id FK, UK
        tinyint rating "1-5"
        varchar comment
        datetime created_at
    }
    ITEM_ASSOCIATION {
        int item_id PK, FK
        int associated_item_id PK, FK
        decimal support
        decimal confidence
        decimal lift
    }
```

## Cardinalities in words
- **users** holds every person, with a `role`. A **customer** (role `customer`) has 1..n
  addresses and 0..n orders. An **owner** links to exactly one restaurant, a **rider** user to
  exactly one rider row. Admins link to nothing. A CHECK constraint enforces "the link matches
  the role". `place_order` checks that the buyer's role is customer, because an FK can't
  (DECISIONS D30).
- **restaurants ↔ cuisine is M:N** through **restaurant_cuisine** (composite PK
  `restaurant_id, cuisine_id`). Each restaurant has exactly one row with `is_primary = TRUE`
  (e.g. Iqbal's Tandoor: South Asian primary, BBQ second).
- **menu_category** is a lookup table: each menu item has exactly one category (FK
  `category_id`), and a category groups 0..n items.
- An **order** belongs to exactly one customer, restaurant and delivery address. It has 1..n
  order items (composite PK `order_id, item_id`), 1..n history rows, exactly one payment
  (UNIQUE `order_id`) and at most one review (UNIQUE `order_id`).
- An order uses **0..1 promo**: at most one **promo_redemption** row (UNIQUE `order_id`).
  A promotion is redeemed 0..n times. `promotions.times_used` caches that count.
- A **rider** delivers 0..n orders. An order has 0..1 rider (NULL until `assign_rider`).
- **item_association** is a many-to-many from `menu_items` to itself: "people who bought A also bought B".

## Units and formats
- **Money** columns are `DECIMAL(10,2)` holding **whole Pakistani rupees** (e.g. `1250.00`).
  CHECKs `x = ROUND(x)` on `menu_items.price`, `restaurants.min_order`, the promotion
  amounts and the four `orders` money columns make "no paisa" a database rule (D32).
  `DECIMAL(10,2)` holds up to Rs 99,999,999.99. The largest order is about Rs 24,000.
- **Phones** match `03XX-XXXXXXX` (CHECK). The generated ones are the fake block `0300-00000xx`.
- **Times** are Pakistan Standard Time (UTC+5). Every API session runs `SET time_zone = '+05:00'`.
