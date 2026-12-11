#!/bin/bash
set -e
export PORT=3003
export PATH="/home/jimcan/.nvm/versions/node/v24.4.1/bin:$PATH"
cd "$(dirname "$0")"
exec /home/jimcan/.nvm/versions/node/v24.4.1/bin/node build/index.js
