# Golden image: remove what only the installation needed or nobody reads. The disks are read lazily,
# so this mostly shrinks what has to be hosted - and what read-ahead may pull in around useful data.
set -e
export DEBIAN_FRONTEND=noninteractive
UPPER=/data/distros/debian/upper
apt-get update -qq
# gnupg & co. were only pulled in by the installer to add the Mender apt key
apt-get purge -y -qq --auto-remove gnupg gnupg-l10n gpg gpg-agent gpgconf gpgsm dirmngr pinentry-curses >/dev/null
# documentation added by the installation: keep the license notices, drop the rest
(cd $UPPER && find usr/share/doc -type f ! -name copyright -print0 | xargs -0 -r -I{} rm -f /{})
(cd $UPPER && find usr/share/man usr/share/info -type f -print0 2>/dev/null | xargs -0 -r -I{} rm -f /{})
# identical license texts (e.g. three copies of the 2.2 MB Boost one) become hard links
(cd $UPPER && find usr/share/doc -type f -name copyright -size +64k -print0 | xargs -0 -r sha256sum | sort |
  awk '{ if ($1 == previous) print first, $2; else { previous = $1; first = $2 } }' |
  while read -r keep duplicate; do ln -f "/$keep" "/$duplicate"; done)
rm -f /var/cache/debconf/*-old
du -sh $UPPER
