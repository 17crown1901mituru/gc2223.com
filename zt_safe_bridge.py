#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Stateless ZeroTermux External AI Debug Bridge (Port 19998).
Executes a single explicit inspection request with zero background loops
and zero token consumption.
"""
import json
import os
import sys
import urllib.request

ZT_PORT = int(os.environ.get('ZT_DEBUG_PORT', '19998'))
ZT_CODE = os.environ.get('ZT_MATCH_CODE', '')

def query_zt(endpoint: str = '/') -> dict:
    url = f'http://127.0.0.1:{ZT_PORT}{endpoint}'
    req = urllib.request.Request(url)
    if ZT_CODE:
        req.add_header('X-Zt-Ai-Debug-Code', ZT_CODE)
    with urllib.request.urlopen(req, timeout=5) as resp:
        return json.loads(resp.read().decode('utf-8', errors='replace'))

if __name__ == '__main__':
    path = sys.argv[1] if len(sys.argv) > 1 else '/'
    print(json.dumps(query_zt(path), ensure_ascii=False, indent=2))