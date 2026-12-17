#!/usr/bin/env bash
# Remove everything up.sh created. Pass --all to also remove the cluster add-ons
# (metrics-server, KEDA, kube-prometheus-stack).
set -euo pipefail
HELM=${HELM:-helm}
kubectl config use-context docker-desktop >/dev/null
$HELM uninstall rfp -n rfp --ignore-not-found
kubectl delete namespace rfp rfp-infra --ignore-not-found
if [[ "${1:-}" == "--all" ]]; then
  $HELM uninstall kube-prometheus-stack -n monitoring --ignore-not-found
  $HELM uninstall keda -n keda --ignore-not-found
  $HELM uninstall metrics-server -n kube-system --ignore-not-found
  kubectl delete namespace monitoring keda --ignore-not-found
  # CRDs are left in place by Helm; delete them only if nothing else on this cluster uses them.
fi
