#!/usr/bin/env bash
# Prepares an empty Ubuntu or Debian server. From your own computer, once:
#
#   ssh root@app.example.com "bash -s -- $(cat unsealed-crm-deploy.pub)" < infrastructure/deploy/bootstrap.sh
#
# Installs Docker, makes the account `deploy` that the given key may log in to, opens the firewall
# for web and SSH only, and creates /opt/unsealed-crm. Running it again changes nothing that is
# right already; with another key it lets that one in too.
set -euo pipefail

key=$*
fail() { echo "bootstrap: $*" >&2; exit 1; }
[ "$(id -u)" = 0 ] || fail "run this as root"
# shellcheck disable=SC1091 # the server's own file
. /etc/os-release
case $ID in ubuntu | debian) ;; *) fail "this is for Ubuntu and Debian, not for $ID" ;; esac
case $key in ssh-* | ecdsa-* | sk-*) ;; *) fail "give it the public key that may log in, the line from the .pub file" ;; esac

export DEBIAN_FRONTEND=noninteractive
apt-get update --quiet
apt-get install --yes --quiet ca-certificates curl ufw unattended-upgrades

# From Docker itself: the packages of the distribution are often years behind.
install -d -m 0755 /etc/apt/keyrings
curl --fail --silent --show-error --location "https://download.docker.com/linux/$ID/gpg" --output /etc/apt/keyrings/docker.asc
chmod a+r /etc/apt/keyrings/docker.asc
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/$ID $VERSION_CODENAME stable" \
  > /etc/apt/sources.list.d/docker.list
apt-get update --quiet
apt-get install --yes --quiet docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin

# Redis saves in the background. Without this the kernel may refuse that when memory is short.
echo 'vm.overcommit_memory = 1' > /etc/sysctl.d/60-unsealed-crm.conf
sysctl --quiet --load /etc/sysctl.d/60-unsealed-crm.conf

# Whoever may use Docker can do anything on this server. Guard the key like the root password.
id deploy > /dev/null 2>&1 || useradd --create-home --shell /bin/bash deploy
usermod --append --groups docker deploy
home=$(getent passwd deploy | cut -d: -f6)
install -d -m 0700 -o deploy -g deploy "$home/.ssh"
touch "$home/.ssh/authorized_keys"
grep -qxF -- "$key" "$home/.ssh/authorized_keys" || echo "$key" >> "$home/.ssh/authorized_keys"
chown deploy:deploy "$home/.ssh/authorized_keys"
chmod 600 "$home/.ssh/authorized_keys"
install -d -m 0750 -o deploy -g deploy /opt/unsealed-crm

ufw allow OpenSSH > /dev/null
# The port of this very connection, for servers that moved SSH. Closing it would lock everybody out.
if [ -n "${SSH_CONNECTION:-}" ]; then ufw allow "${SSH_CONNECTION##* }/tcp" > /dev/null; fi
ufw allow 80/tcp > /dev/null
ufw allow 443 > /dev/null # TCP, and UDP for HTTP/3
ufw --force enable > /dev/null

echo "Ready. Next: log in as deploy@$(hostname --fqdn 2> /dev/null || hostname), and continue with docs/deployment.md."
