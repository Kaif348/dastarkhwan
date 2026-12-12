-- =============================================================================
-- Dastarkhwan - remove every object this project created (and ALL its data).
-- Run by `npm run db:reset` before the other files. Only names that belong to the
-- project are dropped, so anything else in the same database is left alone.
-- The four roles stay: roles belong to the whole server, and roles.sql re-uses them.
-- =============================================================================
DROP VIEW IF EXISTS v_delivery_accuracy, v_kpi_summary, v_restaurant_performance, v_top_items,
                    v_hourly_orders, v_daily_sales, v_active_orders, v_restaurant_menu, v_restaurant_cuisines;

-- Tables that reference others go first. Triggers and indexes go with their table.
DROP TABLE IF EXISTS eta_model_coefficients;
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
DROP TABLE IF EXISTS riders;
DROP TABLE IF EXISTS restaurants;

DROP FUNCTION IF EXISTS predict_eta, place_order, check_promo, assign_rider, refresh_restaurant_rating,
                        fn_is_open, fn_distance_km, fn_loading_history,
                        trgfn_orders_ai, trgfn_orders_bu, trgfn_orders_au,
                        trgfn_reviews_bi, trgfn_reviews_rating;

DROP TYPE IF EXISTS vehicle_type, rider_status, user_role, discount_type, order_status, payment_method, payment_status;
DROP COLLATION IF EXISTS ci_ai;
