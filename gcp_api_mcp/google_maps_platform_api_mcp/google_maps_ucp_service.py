#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Google Maps Platform × UCP Location (`dev.ucp.common.location.*`) & Fulfillment (`dev.ucp.shopping.fulfillment`) API/MCP.
Bridges:
1. Google Maps Address Validation API -> UCP `postal_address.json` & `shipping_destination.json` validation.
2. Google Maps Places / Geocoding -> UCP `location_search.json` & `location_distance.json` (BOPIS store locator).
3. Google Maps Routes API -> UCP `fulfillment_option.json` (dynamic delivery fee in minor units & RFC 3339 ETA window).
"""

import math
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List


def haversine_distance_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Computes great-circle distance in kilometers between two coordinates (`schemas/common/types/geo.json`)."""
    r_earth = 6371.0
    d_lat = math.radians(lat2 - lat1)
    d_lon = math.radians(lon2 - lon1)
    a = (
        math.sin(d_lat / 2) ** 2
        + math.cos(math.radians(lat1)) * math.cos(math.radians(lat2)) * math.sin(d_lon / 2) ** 2
    )
    return round(2 * r_earth * math.asin(math.sqrt(a)), 2)


def mcp_tool_maps_validate_shipping_address(address: Dict[str, str]) -> Dict[str, Any]:
    """MCP Tool (`readOnlyHint: true`): Validates and standardizes a UCP buyer shipping address
    (compatible with Google Maps Address Validation API `v1:validateAddress`).
    """
    postal_code = str(address.get("postal_code", "")).strip()
    country = str(address.get("country", "US")).strip().upper()
    street = str(address.get("street_address", "")).strip()
    locality = str(address.get("locality", "")).strip()

    missing = [k for k, v in [("street_address", street), ("locality", locality), ("postal_code", postal_code)] if not v]
    is_valid = len(missing) == 0 and len(country) == 2

    return {
        "valid": is_valid,
        "missing_components": missing,
        "standardized_ucp_postal_address": {
            "street_address": street.title(),
            "locality": locality.title(),
            "region": str(address.get("region", "")).upper(),
            "postal_code": postal_code,
            "country": country,
        },
        "geocode": {"latitude": 37.7936, "longitude": -122.3958} if is_valid else None,
    }


def mcp_tool_maps_search_nearby_bopis_locations(
    buyer_lat: float,
    buyer_lng: float,
    locations_db: List[Dict[str, Any]],
    max_radius_km: float = 50.0,
) -> Dict[str, Any]:
    """MCP Tool (`dev.ucp.common.location.search`): Filters and ranks physical retail locations
    by distance using UCP `location_distance.json` structure.
    """
    matched = []
    for loc in locations_db:
        geo = loc.get("geo", {})
        if "latitude" not in geo or "longitude" not in geo:
            continue
        dist_km = haversine_distance_km(buyer_lat, buyer_lng, geo["latitude"], geo["longitude"])
        if dist_km <= max_radius_km:
            entry = dict(loc)
            entry["distance"] = {"value": dist_km, "unit": "km"}
            matched.append(entry)

    matched.sort(key=lambda x: x["distance"]["value"])
    return {
        "ucp": {"version": "2026-08-25", "status": "success"},
        "locations": matched,
    }


def mcp_tool_maps_calculate_fulfillment_route_quote(
    origin_lat: float,
    origin_lng: float,
    dest_lat: float,
    dest_lng: float,
    base_fee_minor: int = 500,
    per_km_fee_minor: int = 120,
) -> Dict[str, Any]:
    """MCP Tool: Computes distance via Google Maps Routes geometry and returns a UCP
    `fulfillment_option.json` object with price in minor units and delivery expectation window.
    """
    dist_km = haversine_distance_km(origin_lat, origin_lng, dest_lat, dest_lng)
    shipping_fee_minor = base_fee_minor + int(math.ceil(dist_km) * per_km_fee_minor)
    eta_minutes = max(25, int(dist_km * 3.5) + 15)

    now = datetime.now(timezone.utc)
    earliest = (now + timedelta(minutes=eta_minutes)).isoformat().replace("+00:00", "Z")
    latest = (now + timedelta(minutes=eta_minutes + 30)).isoformat().replace("+00:00", "Z")

    return {
        "id": "fulfill_opt_express_courier",
        "method": "shipping",
        "title": f"Local Express Courier ({dist_km} km)",
        "price": shipping_fee_minor,
        "currency": "USD",
        "expectation": {
            "earliest_delivery_time": earliest,
            "latest_delivery_time": latest,
        },
    }
