#!/data/data/com.termux/files/usr/bin/bash
cd "$(dirname "$0")" || exit 1
WR=../node_modules/.bin/wrangler
[ -x "$WR" ] || WR="npx wrangler"
NS=9f2b4aff68864e7ebe862fa4e63a7741
kv() { $WR kv key "$@" --namespace-id "$NS" --remote 2>/dev/null || $WR kv key "$@" --namespace-id "$NS" 2>/dev/null; }
case "$1" in
  pass)
    printf "合言葉（半角英数・空白なし）: "
    read -r PW
    [ -n "$PW" ] || { echo "空です"; exit 1; }
    case "$PW" in *[[:space:]]*) echo "空白は使えません"; exit 1;; esac
    printf %s "$PW" | $WR secret put ADMIN_PASS
    ;;
  list)
    for k in $(kv list | grep -o '"name": *"[^"]*"' | sed 's/.*: *"//;s/"$//'); do
      printf "%s = " "$k"; kv get "$k"; echo
    done
    ;;
  *)
    $WR deploy
    echo "--- 疎通確認 ---"
    sleep 3
    curl -s -o /dev/null -w "ping: %{http_code}\n" https://tantora.gc2223.com/ping
    ;;
esac
