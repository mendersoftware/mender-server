# Golden image, step 2: make the disk device neutral - no device key, no client state, no tenant
# configuration, no logs, no apt lists.
set -e
rm -f /var/lib/mender/mender-agent.pem /var/lib/mender/device_type /var/lib/mender/mender-store* /var/lib/mender/deployments.*.log
rm -f /etc/mender/mender.conf
rm -rf /var/log/mender
apt-get clean
rm -rf /var/lib/apt/lists/*
ls -A /var/lib/mender
