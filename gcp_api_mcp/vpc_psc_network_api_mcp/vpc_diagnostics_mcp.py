#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""VPC Network, Serverless VPC Connector, and SSRF Fetch-Safety Diagnostics MCP Service.
Grounded in UCP 2026-08-25 Specification (Overview -> Enforcement):
"Fetching the `schema` URL — like any URL fetched during discovery — is additionally subject
to the protocol's URL fetch-safety requirements, which guard the resolved address against
server-side request forgery (SSRF) toward special-use or cloud-metadata addresses (169.254.169.254)."
"""

import ipaddress
from typing import Any, Dict


def is_ip_safe_for_ucp_discovery(ip_str: str) -> Dict[str, Any]:
    """MCP Tool (`readOnlyHint: true`): Verifies that a resolved IP address for a UCP profile
    or schema URL is a globally routable public IP (blocking RFC 1918 private networks,
    loopback, link-local / GCP Metadata `169.254.169.254`, and multicast).
    """
    try:
        ip_obj = ipaddress.ip_address(ip_str)
    except ValueError:
        return {"safe": False, "ip": ip_str, "reason": "invalid_ip_syntax"}

    if ip_obj.is_private:
        return {"safe": False, "ip": ip_str, "reason": "private_network_blocked"}
    if ip_obj.is_loopback:
        return {"safe": False, "ip": ip_str, "reason": "loopback_blocked"}
    if ip_obj.is_link_local or ip_str == "169.254.169.254":
        return {"safe": False, "ip": ip_str, "reason": "cloud_metadata_or_link_local_blocked"}
    if ip_obj.is_multicast or ip_obj.is_reserved or ip_obj.is_unspecified:
        return {"safe": False, "ip": ip_str, "reason": "reserved_or_multicast_blocked"}

    return {"safe": True, "ip": ip_str, "reason": "public_routable_ip"}
