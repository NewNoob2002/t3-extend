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
exit 0
