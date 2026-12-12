#!/usr/bin/env python3
"""
Frequently-bought-together rules (market basket analysis) -> item_association.

    python ml/fbt.py                (also part of npm run db:seed)

Steps
 1. Load baskets: one basket = the set of item_ids in one non-cancelled order.
 2. For EACH restaurant separately (an order only ever contains one
    restaurant's items, so cross-restaurant rules cannot exist, and a single
    global run would drown small restaurants under a global min_support):
      a. one-hot encode baskets (rows = orders, columns = items, True/False)
      b. mlxtend apriori  -> frequent itemsets with support >= MIN_SUPPORT
      c. association_rules -> "A => B" with confidence and lift
 3. Keep simple, useful rules: exactly one item => one item, lift > 1
    (bought together MORE than chance), confidence >= MIN_CONFIDENCE, seen
    together in >= MIN_PAIR_COUNT baskets (so a tiny restaurant's single order
    cannot create a "100% confidence" rule), both items from the same
    restaurant (guard), top TOP_PER_ITEM per antecedent.
 4. Replace the contents of item_association in one transaction.

Terms (for the viva):
  support(A,B)     = share of baskets containing both A and B
  confidence(A=>B) = P(B | A) = support(A,B) / support(A)
  lift(A=>B)       = confidence / support(B)   (> 1 means positive association)
"""
import time

import pandas as pd
from mlxtend.frequent_patterns import apriori, association_rules

from db_util import connect

MIN_SUPPORT = 0.01       # itemset appears in >= 1% of that restaurant's baskets
MIN_CONFIDENCE = 0.10    # B appears in >= 10% of baskets that contain A
TOP_PER_ITEM = 5         # keep the 5 strongest suggestions per item
MIN_BASKETS = 30         # skip restaurants with too little history
MIN_PAIR_COUNT = 10      # a pair must appear together in >= 10 real baskets (no 1-basket 'rules')


def rules_for(baskets: pd.DataFrame) -> pd.DataFrame:
    """baskets: columns order_id, item_id for ONE restaurant -> rules DataFrame."""
    onehot = pd.crosstab(baskets["order_id"], baskets["item_id"]).gt(0)   # bool matrix
    freq = apriori(onehot, min_support=MIN_SUPPORT, use_colnames=True, max_len=2)
    if freq.empty or freq["itemsets"].map(len).max() < 2:
        return pd.DataFrame()
    try:   # mlxtend >= 0.23 wants the number of baskets
        rules = association_rules(freq, num_itemsets=len(onehot), metric="confidence", min_threshold=MIN_CONFIDENCE)
    except TypeError:
        rules = association_rules(freq, metric="confidence", min_threshold=MIN_CONFIDENCE)
    pair_count = rules["support"] * len(onehot)          # how many baskets had both items
    rules = rules[(rules["antecedents"].map(len) == 1) & (rules["consequents"].map(len) == 1)
                  & (rules["lift"] > 1) & (pair_count >= MIN_PAIR_COUNT)]
    return pd.DataFrame({
        "item_id": rules["antecedents"].map(lambda s: next(iter(s))),
        "associated_item_id": rules["consequents"].map(lambda s: next(iter(s))),
        "support": rules["support"], "confidence": rules["confidence"], "lift": rules["lift"],
    })


def main():
    t0 = time.perf_counter()
    conn = connect()
    with conn.cursor() as cur:
        cur.execute("""SELECT oi.order_id, oi.item_id, o.restaurant_id
                         FROM order_items oi JOIN orders o ON o.order_id = oi.order_id
                        WHERE o.status <> 'cancelled'""")
        lines = pd.DataFrame(cur.fetchall(), columns=["order_id", "item_id", "restaurant_id"])
        cur.execute("SELECT item_id, name, restaurant_id FROM menu_items")
        items = pd.DataFrame(cur.fetchall(), columns=["item_id", "name", "restaurant_id"]).set_index("item_id")
        cur.execute("SELECT restaurant_id, name FROM restaurants")
        rest_names = dict(cur.fetchall())
    n_orders = lines["order_id"].nunique()
    print(f"Loaded {len(lines):,} order lines from {n_orders:,} non-cancelled orders")

    all_rules, skipped = [], 0
    for rid, group in lines.groupby("restaurant_id"):
        if group["order_id"].nunique() < MIN_BASKETS:
            skipped += 1
            continue
        r = rules_for(group[["order_id", "item_id"]])
        if not r.empty:
            all_rules.append(r)
    rules = pd.concat(all_rules, ignore_index=True)
    raw = len(rules)

    # Guard: both items must belong to the same restaurant.
    same = items.loc[rules["item_id"], "restaurant_id"].values == items.loc[rules["associated_item_id"], "restaurant_id"].values
    rules = rules[same]
    # Top N suggestions per item, strongest first.
    rules = (rules.sort_values(["item_id", "confidence", "lift"], ascending=[True, False, False])
                  .groupby("item_id").head(TOP_PER_ITEM).reset_index(drop=True))
    print(f"Mined {raw:,} one-to-one rules with lift > 1 and >= {MIN_PAIR_COUNT} baskets (restaurants skipped for < {MIN_BASKETS} baskets: {skipped}); "
          f"kept {len(rules):,} (top {TOP_PER_ITEM} per item, same restaurant)")

    with conn.cursor() as cur:
        cur.execute("DELETE FROM item_association")
        with cur.copy("COPY item_association (item_id, associated_item_id, support, confidence, lift) FROM STDIN") as copy:
            for a, b, s, c, l in rules[["item_id", "associated_item_id", "support", "confidence", "lift"]].itertuples(index=False):
                copy.write_row((int(a), int(b), round(float(s), 6), round(float(c), 6), round(float(l), 4)))
        conn.commit()
        cur.execute("SELECT COUNT(*) FROM item_association")
        print(f"item_association now holds {cur.fetchone()[0]:,} rules")
    conn.close()

    top = rules.sort_values(["confidence", "lift"], ascending=False).head(10).copy()
    top["restaurant"] = items.loc[top["item_id"], "restaurant_id"].map(rest_names).values
    top["if_customer_buys"] = items.loc[top["item_id"], "name"].values
    top["suggest"] = items.loc[top["associated_item_id"], "name"].values
    print("\nTop 10 rules by confidence:")
    print(top[["restaurant", "if_customer_buys", "suggest", "support", "confidence", "lift"]]
          .to_string(index=False, float_format=lambda x: f"{x:.3f}"))
    print(f"\nDone in {time.perf_counter() - t0:.1f}s")


if __name__ == "__main__":
    main()
