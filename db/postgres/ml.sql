-- =============================================================================
-- Dastarkhwan - the delivery-time model inside the database
-- A trained LinearRegression is only a list of numbers: one coefficient per feature
-- plus the intercept. Stored in a table, the prediction is a sum of products, which SQL
-- computes in well under a millisecond. So the API needs no Python server.
--
-- ml/train_eta.py trains the model and fills the table. The table is not one of the 16
-- tables of the design: like ml/models/eta_model.joblib it holds a trained model, not
-- business data.
-- =============================================================================
CREATE TABLE eta_model_coefficients (
  feature      VARCHAR(40)      PRIMARY KEY,       -- 'intercept' or a feature name
  coefficient  DOUBLE PRECISION NOT NULL,          -- minutes per +1 of the feature
  trained_at   TIMESTAMPTZ(0)   NOT NULL DEFAULT now()
);

-- -----------------------------------------------------------------------------
-- predict_eta: predicted minutes from order to delivery.
--
--   SELECT predict_eta(3.2, 19, 4, 0, 17, 3, 2);
--
--   distance_km       restaurant -> address
--   hour              0-23, Pakistan time
--   day_of_week       Monday = 0 ... Sunday = 6
--   is_weekend        1 on Saturday/Sunday, else 0
--   avg_prep_minutes  the restaurant's typical kitchen time
--   items_count       total quantity in the cart
--   current_load      other orders at the restaurant in the last 30 minutes
--
-- Returns at least 1 minute, one decimal. Returns NULL when the model has not been
-- trained yet (all 8 numbers must be there); the API then uses its formula.
-- -----------------------------------------------------------------------------
CREATE FUNCTION predict_eta(
  distance_km      NUMERIC,
  hour             INTEGER,
  day_of_week      INTEGER,
  is_weekend       INTEGER,
  avg_prep_minutes NUMERIC,
  items_count      INTEGER,
  current_load     INTEGER)
RETURNS NUMERIC
LANGUAGE sql STABLE
AS $$
  SELECT ROUND(GREATEST(SUM(c.coefficient * f.value), 1)::numeric, 1)
    FROM eta_model_coefficients c
    JOIN (VALUES ('intercept',        1::float8),
                 ('distance_km',      predict_eta.distance_km::float8),
                 ('hour',             predict_eta.hour::float8),
                 ('day_of_week',      predict_eta.day_of_week::float8),
                 ('is_weekend',       predict_eta.is_weekend::float8),
                 ('avg_prep_minutes', predict_eta.avg_prep_minutes::float8),
                 ('items_count',      predict_eta.items_count::float8),
                 ('current_load',     predict_eta.current_load::float8)) AS f(feature, value)
      ON f.feature = c.feature
  HAVING COUNT(*) = 8
$$;
