/**
 * Kubernetes timing values shared by the timeline scenarios. The propagation
 * delays are assumptions for drawing, not defaults the cluster enforces.
 */

/** Pod change -> EndpointSlice controller writes the new endpoint condition. */
export const ENDPOINTSLICE_UPDATE_SECONDS = 1;

/** EndpointSlice change -> kube-proxy has rewritten its rules. */
export const KUBE_PROXY_SYNC_SECONDS = 1;

/** Pod `terminationGracePeriodSeconds` default. */
export const DEFAULT_TERMINATION_GRACE_SECONDS = 30;

/**
 * kubelet never gives a container less than this after preStop, so a preStop
 * that used up the grace period still gets a 2 second SIGTERM window.
 */
export const MIN_STOP_GRACE_SECONDS = 2;

/** kubelet `nodeLeaseDurationSeconds` default. */
export const LEASE_DURATION_SECONDS = 40;

/** kubelet renews its node Lease every 0.25 x the lease duration. */
export const LEASE_RENEW_SECONDS = LEASE_DURATION_SECONDS * 0.25;

/** New Pod object -> bound to a node by the scheduler (assumption). */
export const SCHEDULE_SECONDS = 1;
