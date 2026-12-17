"""Seed SQLite database from BOTH original HCMC data + research dataset

Memory-efficient version: streams CSVs with the csv module instead of
loading full DataFrames into pandas (577K nodes + 84K segments can exceed
available RAM on low-memory machines).
"""

import csv
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent.parent))

from db.database import init_db, get_db, DB_PATH, LOS_ENCODING

# Data directory (relative to project root)
DATA_DIR = Path(__file__).parent.parent / "data"
ORIG_NODES_PATH = DATA_DIR / "nodes.csv"
ORIG_SEGMENTS_PATH = DATA_DIR / "segments.csv"
RESEARCH_PATH = DATA_DIR / "research_train.csv"

INSERT_SEGMENT_SQL = """INSERT OR IGNORE INTO segments
   (segment_id, s_node_id, e_node_id, long_snode, lat_snode,
    long_enode, lat_enode, length, street_id, max_velocity,
    street_level, street_name, street_type, has_xgboost_data)
   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"""


def _to_float(v):
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


def _to_int(v):
    try:
        return int(float(v))
    except (TypeError, ValueError):
        return None


def seed_original_nodes(conn):
    """Stream 577K nodes from original nodes.csv"""
    cur = conn.execute("SELECT COUNT(*) FROM nodes")
    if cur.fetchone()[0] > 0:
        print(f"  Nodes already seeded ({cur.fetchone()[0]:,} rows), skipping.")
        return

    print(f"  Streaming nodes from {ORIG_NODES_PATH}...")
    inserted = 0
    with open(ORIG_NODES_PATH, newline="", encoding="utf-8") as f:
        reader = csv.DictReader(f)
        batch = []
        for row in reader:
            batch.append((int(row["_id"]), float(row["long"]), float(row["lat"])))
            if len(batch) >= 10000:
                conn.executemany(
                    "INSERT OR IGNORE INTO nodes (node_id, longitude, latitude) VALUES (?, ?, ?)",
                    batch,
                )
                inserted += len(batch)
                batch = []
        if batch:
            conn.executemany(
                "INSERT OR IGNORE INTO nodes (node_id, longitude, latitude) VALUES (?, ?, ?)",
                batch,
            )
            inserted += len(batch)
    conn.commit()
    print(f"  Done: {inserted:,} nodes")


def seed_original_segments(conn):
    """Stream 84K segments from original segments.csv with node coordinates"""
    cur = conn.execute("SELECT COUNT(*) FROM segments")
    count = cur.fetchone()[0]
    if count > 10000:
        print(f"  Segments already seeded ({count:,} rows), skipping.")
        return

    print(f"  Streaming segments from {ORIG_SEGMENTS_PATH}...")
    # Load node coordinates into memory for fast lookup
    nodes = {}
    for row in conn.execute("SELECT node_id, longitude, latitude FROM nodes"):
        nodes[row["node_id"]] = (row["longitude"], row["latitude"])
    print(f"  Node lookup loaded: {len(nodes):,} nodes")

    inserted = 0
    missing_nodes = 0
    with open(ORIG_SEGMENTS_PATH, newline="", encoding="utf-8") as f:
        reader = csv.DictReader(f)
        batch = []
        for r in reader:
            s_node = int(r["s_node_id"])
            e_node = int(r["e_node_id"])
            s_coord = nodes.get(s_node)
            e_coord = nodes.get(e_node)

            if not s_coord or not e_coord:
                missing_nodes += 1
                continue

            batch.append((
                int(r["_id"]),
                s_node, e_node,
                s_coord[0], s_coord[1],
                e_coord[0], e_coord[1],
                _to_float(r["length"]) or 0,
                _to_int(r["street_id"]),
                _to_float(r["max_velocity"]),
                int(r["street_level"]),
                r["street_name"],
                r["street_type"],
                0,  # has_xgboost_data = False initially
            ))
            if len(batch) >= 10000:
                conn.executemany(INSERT_SEGMENT_SQL, batch)
                inserted += len(batch)
                batch = []
        if batch:
            conn.executemany(INSERT_SEGMENT_SQL, batch)
            inserted += len(batch)
    conn.commit()
    print(f"  Done: {inserted:,} segments inserted ({missing_nodes:,} skipped due to missing nodes)")


def seed_research_data(conn):
    """Import research dataset: mark segments as XGBoost-available + load traffic history"""
    seg_ids = set()
    new_segments = []
    history = []

    existing = {r["segment_id"] for r in conn.execute("SELECT segment_id FROM segments")}

    print(f"  Streaming research data from {RESEARCH_PATH}...")
    with open(RESEARCH_PATH, newline="", encoding="utf-8") as f:
        reader = csv.DictReader(f)
        for r in reader:
            seg_id = int(r["segment_id"])
            seg_ids.add(seg_id)

            if seg_id not in existing and not any(s[0] == seg_id for s in new_segments):
                new_segments.append((
                    seg_id,
                    int(r["s_node_id"]), int(r["e_node_id"]),
                    float(r["long_snode"]), float(r["lat_snode"]),
                    float(r["long_enode"]), float(r["lat_enode"]),
                    _to_float(r["length"]) or 0,
                    _to_int(r["street_id"]),
                    _to_float(r["max_velocity"]),
                    int(r["street_level"]),
                    r["street_name"],
                    r["street_type"],
                    1,  # has_xgboost_data = True
                ))

            # period format: period_<hour>_<minute>
            _, hour, minute = r["period"].split("_")
            los_encoded = LOS_ENCODING.get(r["LOS"])
            if los_encoded is not None:
                history.append((
                    seg_id, r["date"],
                    int(hour), int(minute),
                    int(r["weekday"]), r["LOS"], los_encoded,
                ))

    print(f"  Research dataset: {len(history):,} records, {len(seg_ids):,} unique segments")

    if new_segments:
        print(f"  Adding {len(new_segments):,} new segments from research data...")
        conn.executemany(INSERT_SEGMENT_SQL, new_segments)

    # Mark all research segments as having XGBoost data
    conn.executemany(
        "UPDATE segments SET has_xgboost_data = 1 WHERE segment_id = ?",
        [(sid,) for sid in seg_ids],
    )
    conn.commit()

    # Seed traffic history
    cur = conn.execute("SELECT COUNT(*) FROM traffic_history")
    if cur.fetchone()[0] > 0:
        print("  Traffic history already seeded, skipping.")
    else:
        print(f"  Inserting {len(history):,} traffic history records...")
        conn.executemany(
            """INSERT INTO traffic_history
               (segment_id, date, hour, minute, weekday, LOS, LOS_encoded)
               VALUES (?, ?, ?, ?, ?, ?, ?)""",
            history,
        )
        conn.commit()

    # Seed historical stats
    cur = conn.execute("SELECT COUNT(*) FROM historical_stats")
    if cur.fetchone()[0] > 0:
        print("  Historical stats already seeded, skipping.")
    else:
        print("  Computing historical stats...")
        conn.execute("""
            INSERT INTO historical_stats (segment_id, hour, weekday, mean_los, count)
            SELECT segment_id, hour, -1, AVG(LOS_encoded), COUNT(*)
            FROM traffic_history GROUP BY segment_id, hour
        """)
        conn.execute("""
            INSERT INTO historical_stats (segment_id, hour, weekday, mean_los, count)
            SELECT segment_id, hour, weekday, AVG(LOS_encoded), COUNT(*)
            FROM traffic_history GROUP BY segment_id, hour, weekday
        """)
        conn.commit()


def verify(conn):
    for table in ["nodes", "segments", "traffic_history", "historical_stats"]:
        count = conn.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0]
        print(f"  {table}: {count:,} rows")

    xgb_count = conn.execute("SELECT COUNT(*) FROM segments WHERE has_xgboost_data = 1").fetchone()[0]
    total = conn.execute("SELECT COUNT(*) FROM segments").fetchone()[0]
    if total:
        print(f"  Segments with XGBoost data: {xgb_count:,} / {total:,} ({xgb_count/total*100:.1f}%)")
    else:
        print(f"  Segments with XGBoost data: 0 / 0")


def main():
    for path, name in [(ORIG_NODES_PATH, "nodes"), (ORIG_SEGMENTS_PATH, "segments"), (RESEARCH_PATH, "research")]:
        if not path.exists():
            print(f"ERROR: {name} file not found at {path}")
            sys.exit(1)

    print("Initializing database...")
    init_db()

    with get_db() as conn:
        print("\nStep 1: Import original nodes...")
        seed_original_nodes(conn)

        print("\nStep 2: Import original segments...")
        seed_original_segments(conn)

        print("\nStep 3: Import research data + mark XGBoost segments...")
        seed_research_data(conn)

        print("\nVerification:")
        verify(conn)

    print(f"\nDone! Database at: {DB_PATH}")


if __name__ == "__main__":
    main()
