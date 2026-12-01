# Golden image, step 1: the stock Mender Client, mender-connect and mender-configure, installed with
# the official installer (the same one the UI's "connect a device" instructions use). Without
# mender-setup arguments it configures nothing device specific; the device window injects
# mender.conf at boot. --demo makes mender-connect use root/bash for remote terminals.
set -e
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq --no-install-recommends ca-certificates curl jq >/dev/null
curl -fsSL https://get.mender.io -o /tmp/install-mender.sh
bash /tmp/install-mender.sh --demo --force-mender-client4 2>&1 | tail -5
dpkg -l | grep -E "^ii\s+mender" | awk '{print $2, $3}'
