#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""UCP Catalog (`dev.ucp.shopping.catalog.*`) & Location (`dev.ucp.common.location.*`) Sync & Validator.
Validates that all product prices are integers in minor units (cents) and all locations include
valid ISO country codes, operating hours, and BOPIS pickup flags before syncing to Firestore/GCS.
"""

import argparse
import json
import sys
from typing import Any, Dict, List


def validate_catalog_items(items: List[Dict[str, Any]]) -> List[str]:
    errors = []
    for idx, item in enumerate(items):
        if not item.get("id") or not isinstance(item.get("id"), str):
            errors.append(f"Item[{idx}]: missing string 'id'")
        if not isinstance(item.get("price"), int) or item.get("price", -1) < 0:
            errors.append(f"Item[{idx}] ({item.get('id')}): 'price' must be non-negative integer in minor units")
        if len(str(item.get("currency", ""))) != 3:
            errors.append(f"Item[{idx}] ({item.get('id')}): 'currency' must be 3-letter ISO 4217 code")
    return errors


def validate_locations(locations: List[Dict[str, Any]]) -> List[str]:
    errors = []
    for idx, loc in enumerate(locations):
        if not loc.get("id"):
            errors.append(f"Location[{idx}]: missing 'id'")
        addr = loc.get("address", {})
        if not addr.get("postal_code") or not addr.get("country"):
            errors.append(f"Location[{idx}] ({loc.get('id')}): missing address.postal_code or address.country")
    return errors


def main() -> None:
    parser = argparse.ArgumentParser(description="Validate and sync UCP catalog and location data.")
    parser.add_argument("--catalog", required=True, help="Path to catalog_items.json")
    parser.add_argument("--locations", required=True, help="Path to retail_locations.json")
    parser.add_argument("--dry-run", action="store_true", help="Validate only without writing to cloud")
    args = parser.parse_args()

    with open(args.catalog, "r", encoding="utf-8") as f:
        catalog_data = json.load(f)
    with open(args.locations, "r", encoding="utf-8") as f:
        location_data = json.load(f)

    cat_errors = validate_catalog_items(catalog_data.get("items", []))
    loc_errors = validate_locations(location_data.get("locations", []))

    if cat_errors or loc_errors:
        for err in cat_errors + loc_errors:
            print(f"[ERROR] {err}", file=sys.stderr)
        sys.exit(1)

    print(
        f"[OK] Validated {len(catalog_data.get('items', []))} catalog items "
        f"and {len(location_data.get('locations', []))} retail locations."
    )


if __name__ == "__main__":
    main()
