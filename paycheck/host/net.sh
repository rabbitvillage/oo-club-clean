#!/bin/sh
# 支付寶收款機的網路隔離（業主版-FR-027，Docs/plan/業主交付版-支付寶收款機-基礎環境與收款規則.md A3）
# vmbr10 = 收款機 pay-droid2（VM 112）：只准出網，不准碰任何內網
# vmbr11 = 偵測機 pay-eye（CT 111）：只准出網 TCP 443 與 DNS，不准碰任何內網
# 兩個網段彼此不通；IPv6 全擋。可以重複執行（每次先清空自己的規則鏈再寫）。
set -e
UP=wlp99s0
PRIV="10.0.0.0/8 172.16.0.0/12 192.168.0.0/16 100.64.0.0/10 169.254.0.0/16 224.0.0.0/4"

for ipt in iptables ip6tables; do
  for c in PAYBOX-FWD PAYBOX-IN; do
    $ipt -N $c 2>/dev/null || $ipt -F $c
  done
  $ipt -C FORWARD -j PAYBOX-FWD 2>/dev/null || $ipt -I FORWARD 1 -j PAYBOX-FWD
  for br in vmbr10 vmbr11; do
    $ipt -C INPUT -i $br -j PAYBOX-IN 2>/dev/null || $ipt -I INPUT 1 -i $br -j PAYBOX-IN
  done
  $ipt -A PAYBOX-IN -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT
done

# 出網轉址
for net in 10.77.30.0/24 10.77.31.0/24; do
  iptables -t nat -C POSTROUTING -s $net -o $UP -j MASQUERADE 2>/dev/null || iptables -t nat -A POSTROUTING -s $net -o $UP -j MASQUERADE
done

# 收款機 vmbr10
for d in $PRIV; do iptables -A PAYBOX-FWD -i vmbr10 -d $d -j DROP; done
iptables -A PAYBOX-FWD -i vmbr10 -o $UP -j ACCEPT
iptables -A PAYBOX-FWD -i vmbr10 -j DROP
iptables -A PAYBOX-FWD -i $UP -o vmbr10 -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT
iptables -A PAYBOX-FWD -o vmbr10 -j DROP

# 偵測機 vmbr11
for d in $PRIV; do iptables -A PAYBOX-FWD -i vmbr11 -d $d -j DROP; done
iptables -A PAYBOX-FWD -i vmbr11 -o $UP -p tcp --dport 443 -j ACCEPT
iptables -A PAYBOX-FWD -i vmbr11 -o $UP -p udp --dport 53 -j ACCEPT
iptables -A PAYBOX-FWD -i vmbr11 -o $UP -p tcp --dport 53 -j ACCEPT
iptables -A PAYBOX-FWD -i vmbr11 -j DROP
iptables -A PAYBOX-FWD -i $UP -o vmbr11 -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT
iptables -A PAYBOX-FWD -o vmbr11 -j DROP

# 到主機本身：收款機只准 DHCP 與 ping；偵測機只准 ping
iptables -A PAYBOX-IN -i vmbr10 -p udp --dport 67 -j ACCEPT
iptables -A PAYBOX-IN -p icmp -j ACCEPT
iptables -A PAYBOX-IN -j DROP

# IPv6 全擋
for br in vmbr10 vmbr11; do
  ip6tables -A PAYBOX-FWD -i $br -j DROP
  ip6tables -A PAYBOX-FWD -o $br -j DROP
done
ip6tables -A PAYBOX-IN -j DROP
