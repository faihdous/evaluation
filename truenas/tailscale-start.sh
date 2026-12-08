#!/bin/sh
# تشغيل Tailscale وفتح الرابط العام (Funnel) لموقع التقييم
# ينتظر موافقة الحساب بدون حد زمني، ويطبع رابط الموافقة في السجل
SOCK=/tmp/tailscaled.sock
ts() { tailscale --socket="$SOCK" "$@"; }

tailscaled --statedir=/var/lib/tailscale --tun=userspace-networking --socket="$SOCK" &
TSD=$!
trap 'kill $TSD; wait $TSD; exit 0' TERM INT

until ts status >/dev/null 2>&1 || [ "$(ts status --json 2>/dev/null | grep -c NeedsLogin)" != "0" ]; do sleep 1; done

# أول مرة: يطبع رابط الموافقة وينتظر. بعدها: يرجع على طول لأن الحالة محفوظة
ts up --hostname=evaluation --timeout=0

# الرابط العام: https://evaluation.<اسم-شبكتك>.ts.net  ->  سيرفر الموقع
until ts funnel --bg --yes http://app:8080; do
  echo "funnel: لم يتفعّل بعد، إعادة المحاولة بعد 30 ثانية"
  sleep 30
done
ts funnel status

wait $TSD
