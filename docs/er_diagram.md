# ER diagram

Paste the block below into <https://mermaid.live> (or any Mermaid viewer) to export a PNG.
GitHub and VS Code (with a Mermaid extension) render it directly.

```mermaid
erDiagram
    CUSTOMERS ||--o{ ADDRESSES : "has"
    CUSTOMERS ||--o{ ORDERS : "places"
    CUSTOMERS |o--o| USERS : "logs in as"
    RESTAURANTS ||--o{ MENU_ITEMS : "offers"
    RESTAURANTS ||--o{ ORDERS : "receives"
    RESTAURANTS |o--o{ PROMOTIONS : "may own"
    RESTAURANTS |o--o{ USERS : "owned by (owner)"
    RIDERS |o--o{ ORDERS : "delivers"
    RIDERS |o--o| USERS : "logs in as"
    ADDRESSES ||--o{ ORDERS : "delivered to"
    PROMOTIONS |o--o{ ORDERS : "applied to"
    ORDERS ||--|{ ORDER_ITEMS : "contains"
    MENU_ITEMS ||--o{ ORDER_ITEMS : "appears in"
    ORDERS ||--|{ ORDER_STATUS_HISTORY : "logs"
    ORDERS ||--|| PAYMENTS : "paid by"
    ORDERS ||--o| REVIEWS : "reviewed in"
    MENU_ITEMS ||--o{ ITEM_ASSOCIATION : "antecedent"
    MENU_ITEMS ||--o{ ITEM_ASSOCIATION : "suggested"

    CUSTOMERS {
        int customer_id PK
        varchar full_name
        varchar email UK
        varchar phone
        datetime created_at
    }
    ADDRESSES {
        int address_id PK
        int customer_id FK
        varchar label
        varchar line1
        varchar area
        decimal lat
        decimal lng
        bool is_default
    }
    RESTAURANTS {
        int restaurant_id PK
        varchar name
        varchar cuisine
        varchar area
        decimal lat
        decimal lng
        time opens_at
        time closes_at
        decimal min_order
        smallint avg_prep_minutes
        bool is_active
        decimal rating_avg "cache, trigger-maintained"
        int rating_count "cache, trigger-maintained"
    }
    MENU_ITEMS {
        int item_id PK
        int restaurant_id FK "UK with name"
        varchar name
        enum category "main side drink dessert"
        decimal price
        bool is_available
    }
    RIDERS {
        int rider_id PK
        varchar full_name
        varchar phone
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
        decimal discount_value
        decimal max_discount
        decimal min_order
        datetime valid_from
        datetime valid_to
        int usage_limit
        int times_used
        bool is_active
    }
    ORDERS {
        int order_id PK
        int customer_id FK
        int restaurant_id FK
        int address_id FK
        int rider_id FK "NULL until assigned"
        int promo_id FK
        enum status "placed confirmed preparing ready picked_up delivered cancelled"
        decimal subtotal "snapshot"
        decimal discount
        decimal delivery_fee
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
    USERS {
        int user_id PK
        varchar email UK
        char password_hash "bcrypt"
        enum role "customer owner rider admin"
        int customer_id FK, UK
        int restaurant_id FK
        int rider_id FK, UK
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
- A **customer** has 1..n addresses and 0..n orders. An **order** belongs to exactly one
  customer, one restaurant and one delivery address.
- An **order** has 1..n order items (composite PK `order_id, item_id`), 1..n history rows,
  exactly one payment (UNIQUE `order_id`) and at most one review (UNIQUE `order_id`).
- A **rider** delivers 0..n orders. An order has 0..1 rider (NULL until `assign_rider`).
- A **promotion** is global (`restaurant_id` NULL) or belongs to one restaurant. An order uses 0..1 promo.
- **users** links a login to exactly one customer, restaurant (owner) or rider, depending
  on `role` (enforced by a CHECK constraint). Admins link to none.
- **item_association** is a many-to-many from `menu_items` to itself: "people who bought A also bought B".
