# Golden image: the guest boots kw-init, not systemd. Mender's tools find their daemons through
# `systemctl show --property=MainPID <unit>` - notably `mender-update check-update`, which is what
# mender-connect runs for the UI's / API's "check for update" trigger. Without systemd that trigger
# fails silently, so install a minimal stand-in that answers exactly that query and nothing else.
set -e
cat > /usr/local/bin/systemctl <<'EOF'
#!/bin/sh
# Minimal systemctl stand-in for the Mender virtual device (no systemd): only answers
# `systemctl show --property=MainPID <unit>` for the Mender daemons.
if [ "$1" = show ] && [ "$2" = "--property=MainPID" ]; then
  case "${3%.service}" in
    mender-updated) daemon="mender-update daemon" ;;
    mender-authd) daemon="mender-auth daemon" ;;
    mender-connect) daemon="mender-connect daemon" ;;
    *) echo "MainPID=0"; exit 0 ;;
  esac
  echo "MainPID=$(pgrep -o -f "^$daemon" || echo 0)"
  exit 0
fi
echo "systemctl: not available on this virtual device (it does not run systemd)" >&2
exit 1
EOF
chmod 755 /usr/local/bin/systemctl
systemctl show --property=MainPID mender-updated
