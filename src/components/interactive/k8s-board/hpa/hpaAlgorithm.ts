/**
 * The HPA controller's arithmetic for one Resource metric (CPU Utilization),
 * following pkg/controller/podautoscaler (replica_calculator.go and
 * horizontal.go) with `behavior` set to its defaults.
 */

export type PodSample = {
  /** CPU request in millicores. */
  readonly request: number;
  /** Measured usage in millicores, or null when metrics-server has none. */
  readonly usage: number | null;
};

export type ReplicaCalculation = {
  /** Utilization of the pods that have metrics (integer percent). */
  readonly utilization: number;
  readonly ratio: number;
  readonly readyPodCount: number;
  readonly missingPods: number;
  /** Utilization after filling missing pods, when there were any. */
  readonly adjustedUtilization: number | null;
  readonly adjustedRatio: number | null;
  /** Percent of request assumed for missing pods (0 or 100). */
  readonly assumedPercent: number | null;
  readonly desiredReplicas: number;
  readonly reason:
    | "within-tolerance"
    | "scaled"
    | "direction-flipped"
    | "no-metrics";
};

export type Tolerance = { readonly up: number; readonly down: number };

export function isWithinTolerance(ratio: number, tolerance: Tolerance) {
  return 1 - tolerance.down <= ratio && ratio <= 1 + tolerance.up;
}

/** `GetResourceUtilizationRatio`: integer percent of the summed requests. */
export function utilizationOf(samples: readonly PodSample[]): number {
  const usage = samples.reduce((sum, pod) => sum + (pod.usage ?? 0), 0);
  const requests = samples.reduce((sum, pod) => sum + pod.request, 0);
  if (requests === 0) return 0;
  return Math.floor((usage * 100) / requests);
}

/** `GetResourceReplicas` for Ready pods with or without metrics. */
export function calculateReplicas(
  currentReplicas: number,
  samples: readonly PodSample[],
  targetUtilization: number,
  tolerance: Tolerance
): ReplicaCalculation {
  const measured = samples.filter(pod => pod.usage !== null);
  const missing = samples.filter(pod => pod.usage === null);
  const base = {
    readyPodCount: measured.length,
    missingPods: missing.length,
    adjustedUtilization: null,
    adjustedRatio: null,
    assumedPercent: null,
  };
  if (measured.length === 0) {
    return {
      ...base,
      utilization: 0,
      ratio: 0,
      desiredReplicas: currentReplicas,
      reason: "no-metrics",
    };
  }
  const utilization = utilizationOf(measured);
  const ratio = utilization / targetUtilization;

  if (missing.length === 0) {
    if (isWithinTolerance(ratio, tolerance)) {
      return {
        ...base,
        utilization,
        ratio,
        desiredReplicas: currentReplicas,
        reason: "within-tolerance",
      };
    }
    return {
      ...base,
      utilization,
      ratio,
      desiredReplicas: Math.ceil(ratio * measured.length),
      reason: "scaled",
    };
  }

  // Scale down: missing pods count as max(100%, target) of their request.
  // Scale up: missing pods count as 0%. Exactly 1.0 leaves them out.
  const assumedPercent =
    ratio < 1 ? Math.max(100, targetUtilization) : ratio > 1 ? 0 : null;
  const filled =
    assumedPercent === null
      ? measured
      : [
          ...measured,
          ...missing.map(pod => ({
            request: pod.request,
            usage: (pod.request * assumedPercent) / 100,
          })),
        ];
  const adjustedUtilization = utilizationOf(filled);
  const adjustedRatio = adjustedUtilization / targetUtilization;
  const withAdjusted = {
    ...base,
    utilization,
    ratio,
    adjustedUtilization,
    adjustedRatio,
    assumedPercent,
  };
  const flipped =
    (ratio < 1 && adjustedRatio > 1) || (ratio > 1 && adjustedRatio < 1);
  if (isWithinTolerance(adjustedRatio, tolerance) || flipped) {
    return {
      ...withAdjusted,
      desiredReplicas: currentReplicas,
      reason: flipped ? "direction-flipped" : "within-tolerance",
    };
  }
  const proposed = Math.ceil(adjustedRatio * filled.length);
  const wrongWay =
    (adjustedRatio < 1 && proposed > currentReplicas) ||
    (adjustedRatio > 1 && proposed < currentReplicas);
  return {
    ...withAdjusted,
    desiredReplicas: wrongWay ? currentReplicas : proposed,
    reason: wrongWay ? "direction-flipped" : "scaled",
  };
}

export type Recommendation = {
  readonly time: number;
  readonly replicas: number;
};

export type Stabilized = {
  readonly replicas: number;
  /** Highest recommendation inside the scale-down window (incl. now). */
  readonly downLimit: number;
  /** Lowest recommendation inside the scale-up window (incl. now). */
  readonly upLimit: number;
};

/** `stabilizeRecommendationWithBehaviors`. Windows are in seconds. */
export function stabilize(
  now: number,
  currentReplicas: number,
  desiredReplicas: number,
  history: readonly Recommendation[],
  scaleUpWindow: number,
  scaleDownWindow: number
): Stabilized {
  let upLimit = desiredReplicas;
  let downLimit = desiredReplicas;
  for (const recommendation of history) {
    if (recommendation.time > now - scaleUpWindow) {
      upLimit = Math.min(upLimit, recommendation.replicas);
    }
    if (recommendation.time > now - scaleDownWindow) {
      downLimit = Math.max(downLimit, recommendation.replicas);
    }
  }
  let replicas = currentReplicas;
  if (replicas < upLimit) replicas = upLimit;
  if (replicas > downLimit) replicas = downLimit;
  return { replicas, upLimit, downLimit };
}

export type LimitReason =
  | "DesiredWithinRange"
  | "ScaleUpLimit"
  | "TooManyReplicas"
  | "ScaleDownLimit"
  | "TooFewReplicas";

export type RateLimited = {
  readonly replicas: number;
  readonly reason: LimitReason;
  /** The rate limit that applied in the direction of the change. */
  readonly limit: number | null;
};

const SCALE_UP_PERCENT = 100;
const SCALE_UP_PODS = 4;
const SCALE_DOWN_PERCENT = 100;

/** Default scale-up policies: +100% or +4 pods per 15 s, selectPolicy Max. */
export function scaleUpLimit(currentReplicas: number): number {
  const byPercent = Math.ceil(currentReplicas * (1 + SCALE_UP_PERCENT / 100));
  return Math.max(byPercent, currentReplicas + SCALE_UP_PODS);
}

/** Default scale-down policy: -100% per 15 s. */
export function scaleDownLimit(currentReplicas: number): number {
  return Math.trunc(currentReplicas * (1 - SCALE_DOWN_PERCENT / 100));
}

/** `convertDesiredReplicasWithBehaviorRate` with the default policies. */
export function applyRateAndBounds(
  currentReplicas: number,
  desiredReplicas: number,
  minReplicas: number,
  maxReplicas: number
): RateLimited {
  if (desiredReplicas > currentReplicas) {
    const limit = Math.max(scaleUpLimit(currentReplicas), currentReplicas);
    const byRate = maxReplicas > limit;
    const allowed = byRate ? limit : maxReplicas;
    if (desiredReplicas > allowed) {
      return {
        replicas: allowed,
        reason: byRate ? "ScaleUpLimit" : "TooManyReplicas",
        limit,
      };
    }
    return { replicas: desiredReplicas, reason: "DesiredWithinRange", limit };
  }
  if (desiredReplicas < currentReplicas) {
    const limit = Math.min(scaleDownLimit(currentReplicas), currentReplicas);
    const byRate = minReplicas < limit;
    const allowed = byRate ? limit : minReplicas;
    if (desiredReplicas < allowed) {
      return {
        replicas: allowed,
        reason: byRate ? "ScaleDownLimit" : "TooFewReplicas",
        limit,
      };
    }
    return { replicas: desiredReplicas, reason: "DesiredWithinRange", limit };
  }
  return {
    replicas: desiredReplicas,
    reason: "DesiredWithinRange",
    limit: null,
  };
}
