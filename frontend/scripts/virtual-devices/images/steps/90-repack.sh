# Rewrite the data disk as a fresh, densely packed ext4 filesystem (written to /mnt/out/repacked.img):
# files end up contiguous and the blocks of everything deleted during the build disappear, so the
# lazily read disk transfers less and the image holds only what is used. Runs on a throwaway copy.
set -e
export DEBIAN_FRONTEND=noninteractive
SRC=/tmp/repack-src TOOLS=/tmp/e2fs
mkdir -p $SRC $TOOLS
# snapshot the data disk first (with overlayfs whiteouts and xattrs), before apt touches anything
cp -a /data/. $SRC/
rm -rf $SRC/lost+found $SRC/distros/*/work/*
# mke2fs only for this step, unpacked to /tmp - it doesn't end up in the image
apt-get update -qq
(cd $TOOLS && apt-get download -qq e2fsprogs libext2fs2t64 libss2 libcom-err2 >/dev/null && for deb in *.deb; do dpkg -x "$deb" root; done)
LD_LIBRARY_PATH=$TOOLS/root/usr/lib/aarch64-linux-gnu $TOOLS/root/usr/sbin/mke2fs -q -t ext4 -L kwdata -m 0 \
  -E lazy_itable_init=1,lazy_journal_init=1,nodiscard,root_owner=0:0 -d $SRC /mnt/out/repacked.img 2G
ls -ls /mnt/out/repacked.img
