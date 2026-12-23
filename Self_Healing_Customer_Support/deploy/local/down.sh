#!/usr/bin/env bash
# Remove the local deployment (app + stand-ins). Shared add-ons (KEDA, monitoring, metrics-server) stay.
set -euo pipefail
kubectl config use-context docker-desktop >/dev/null
kubectl delete namespace support support-infra --ignore-not-found
