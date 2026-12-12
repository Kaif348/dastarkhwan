-- =============================================================================
-- Test helpers for test_place_order.sql and test_triggers.sql.
-- scripts/run_sql.js puts this file in front of a test file (see "-- @include").
--
-- Everything here is temporary (schema pg_temp): it belongs to this connection only.
-- The test files run inside BEGIN ... ROLLBACK, so fixtures and orders never reach the
-- real tables, whatever happens. That also makes the tests safe to run against Neon.
-- =============================================================================
CREATE TEMP TABLE tst_results (
  n INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  test_name TEXT, expected TEXT, actual TEXT, result TEXT) ON COMMIT DROP;

-- tst_expect: run one SQL statement and record whether it behaved as expected.
--   p_expect NULL        -> the statement must succeed
--   p_expect 'some text' -> the statement must fail with a message containing it
-- Errors raised by our own code (P0001) are recorded as the plain message, all others
-- with their SQLSTATE in front, e.g. '[23514] new row ... violates check constraint'.
-- A SELECT must return one integer (an order_id or rider_id), which is passed back.
-- The EXCEPTION block is a savepoint: a failing statement is undone, as in the API.
CREATE FUNCTION pg_temp.tst_expect(p_name TEXT, p_sql TEXT, p_expect TEXT DEFAULT NULL) RETURNS INTEGER
LANGUAGE plpgsql AS $$
DECLARE
  v_err TEXT;
  v_id  INTEGER;
BEGIN
  BEGIN
    IF p_sql LIKE 'SELECT%' THEN
      EXECUTE p_sql INTO v_id;
    ELSE
      EXECUTE p_sql;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    v_err := CASE WHEN SQLSTATE = 'P0001' THEN SQLERRM ELSE format('[%s] %s', SQLSTATE, SQLERRM) END;
  END;
  INSERT INTO tst_results (test_name, expected, actual, result)
  VALUES (p_name, COALESCE(p_expect, 'success'), COALESCE(v_err, 'success'),
          CASE WHEN (p_expect IS NULL AND v_err IS NULL) OR position(p_expect IN v_err) > 0
               THEN 'PASS' ELSE 'FAIL' END);
  RETURN v_id;
END $$;

-- tst_check: record a boolean assertion about the database state.
CREATE FUNCTION pg_temp.tst_check(p_name TEXT, p_ok BOOLEAN, p_actual TEXT) RETURNS VOID
LANGUAGE sql AS $$
  INSERT INTO tst_results (test_name, expected, actual, result)
  VALUES (p_name, 'condition true', COALESCE(p_actual, 'NULL'), CASE WHEN p_ok THEN 'PASS' ELSE 'FAIL' END)
$$;
