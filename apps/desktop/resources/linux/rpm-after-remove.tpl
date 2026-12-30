#!/bin/bash

# T3 Extend: electron-builder's after-remove script, except that an upgrade keeps everything.
# RPM runs the old package's script after the new one is installed, so without this check every
# upgrade would delete /usr/bin/${executable}. $1 is the number of installed versions left.
if [ "$1" -gt 0 ] 2>/dev/null; then
    exit 0
fi

if type update-alternatives >/dev/null 2>&1; then
    update-alternatives --remove '${executable}' '/opt/${sanitizedProductName}/${executable}'
fi
if [ -L '/usr/bin/${executable}' ] && [ ! -e '/usr/bin/${executable}' ]; then
    rm -f '/usr/bin/${executable}'
fi

APPARMOR_PROFILE_DEST='/etc/apparmor.d/${executable}'
if [ -f "$APPARMOR_PROFILE_DEST" ]; then
    if apparmor_status --enabled >/dev/null 2>&1 && hash apparmor_parser 2>/dev/null; then
        apparmor_parser --remove "$APPARMOR_PROFILE_DEST" || true
    fi
    rm -f "$APPARMOR_PROFILE_DEST"
fi

# The package lists only files, so RPM leaves its empty directories behind.
for dir in '/opt/${sanitizedProductName}' '/usr/share/licenses/${executable}'; do
    if [ -d "$dir" ]; then
        find "$dir" -depth -type d -empty -delete
    fi
done
exit 0
