import { V1Volume, V1VolumeMount } from "@kubernetes/client-node";
import { z } from "zod";
import type { k8s } from "../clients/kubernetes.js";
import { JsonAny } from "../envUtil.js";
import { isBunRuntime } from "@trigger.dev/core/v3/build";

/**
 * An empty label is the documented off-switch, leaving the pod unpinned. The Helm
 * chart ships an empty value, so don't collapse this into a fallback default -
 * that would pin every chart install to a label its nodes don't carry.
 */
export function nodetypeNodeSelector(
  label: string | undefined
): Pick<k8s.V1PodSpec, "nodeSelector"> {
  return label ? { nodeSelector: { nodetype: label } } : {};
}

/**
 * Tolerations for a run pod: the cluster-wide set, plus the scheduled-run set when the
 * run came from a schedule tree, plus the org's own set when a placement override
 * matches. Not reconciled - Kubernetes matches tolerations as an any-match set, so a
 * broad entry in one set can subsume a narrower one in another.
 * Returns undefined rather than an empty array to leave the field unset.
 */
export function runPodTolerations(
  runnerTolerations: k8s.V1Toleration[] | undefined,
  scheduledRunTolerations: k8s.V1Toleration[] | undefined,
  isScheduledRun: boolean,
  orgTolerations?: k8s.V1Toleration[]
): k8s.V1Toleration[] | undefined {
  const tolerations = [
    ...(runnerTolerations ?? []),
    ...(isScheduledRun ? (scheduledRunTolerations ?? []) : []),
    ...(orgTolerations ?? []),
  ];

  return tolerations.length > 0 ? tolerations : undefined;
}

/**
 * Merges extra node selector entries into a pod spec. Later entries win on key
 * collision, so an override can retarget a key set by an earlier stage.
 */
export function withNodeSelector(
  podSpec: Omit<k8s.V1PodSpec, "containers">,
  nodeSelector: Record<string, string> | undefined
): Omit<k8s.V1PodSpec, "containers"> {
  if (!nodeSelector || Object.keys(nodeSelector).length === 0) {
    return podSpec;
  }

  return {
    ...podSpec,
    nodeSelector: {
      ...podSpec.nodeSelector,
      ...nodeSelector,
    },
  };
}

export type RunnerSeccompProfileOptions = {
  profilePath: string;
  runtimes: "none" | "node-24-plus" | "all";
  runtime: string | null | undefined;
  checkpointsEnabled: boolean | undefined;
};

/**
 * Applies the runner seccomp profile, which is a node-local file installed outside
 * this repo - pointing a pod at a profile its node doesn't have fails pod creation,
 * so every condition for skipping it lives here.
 *
 * "node-24-plus" matches the original rollout: node >= 24 always creates io_uring
 * fds, which can't be checkpointed, and blocking io_uring_setup makes libuv fall
 * back to epoll. Tolerates an "experimental-" prefix. "bun" matches only under "all".
 */
export function withRunnerSeccompProfile(
  podSpec: Omit<k8s.V1PodSpec, "containers">,
  options: RunnerSeccompProfileOptions
): Omit<k8s.V1PodSpec, "containers"> {
  if (!options.checkpointsEnabled || options.runtimes === "none") {
    return podSpec;
  }

  if (options.runtimes === "node-24-plus") {
    const match = options.runtime ? /^(?:experimental-)?node-(\d+)$/.exec(options.runtime) : null;
    if (!match || Number(match[1]) < 24) {
      return podSpec;
    }
  }

  return {
    ...podSpec,
    securityContext: {
      ...podSpec.securityContext,
      seccompProfile: {
        type: "Localhost",
        localhostProfile: options.profilePath,
      },
    },
  };
}

const RESERVED_PORTS_SYSCTL = "net.ipv4.ip_local_reserved_ports";

export function withReservedSourcePorts(
  podSpec: Omit<k8s.V1PodSpec, "containers">,
  ports: string | undefined
): Omit<k8s.V1PodSpec, "containers"> {
  if (!ports) {
    return podSpec;
  }

  return {
    ...podSpec,
    securityContext: {
      ...podSpec.securityContext,
      sysctls: [
        ...(podSpec.securityContext?.sysctls ?? []).filter(
          (sysctl) => sysctl.name !== RESERVED_PORTS_SYSCTL
        ),
        { name: RESERVED_PORTS_SYSCTL, value: ports },
      ],
    },
  };
}

const BUN_RUN_AS_USER = 1001;

/**
 * runnerSecurityContext maps a configured level onto the run container's security
 * context. "baseline" drops the capability bounding set and blocks setuid
 * escalation; "restricted" additionally pins the container to a non-root uid.
 *
 * The uid is set explicitly rather than read from the image: the kubelet cannot
 * verify `runAsNonRoot` against an image that declares a named user, and fails
 * the container instead. Bun images carry their user at a different uid to
 * node's, so the runtime selects which uid is pinned.
 */
export function runnerSecurityContext(
  level: "off" | "baseline" | "restricted",
  runAsUser: number,
  runtime: string | null | undefined
): k8s.V1SecurityContext | undefined {
  if (level === "off") {
    return undefined;
  }

  return {
    allowPrivilegeEscalation: false,
    capabilities: { drop: ["ALL"] },
    ...(level === "restricted"
      ? { runAsNonRoot: true, runAsUser: isBunRuntime(runtime) ? BUN_RUN_AS_USER : runAsUser }
      : {}),
  };
}

/**
 * Appends operator-supplied volumes (KUBERNETES_WORKER_VOLUMES) to a worker pod
 * spec, keeping any volumes already on it. An empty list returns the spec
 * untouched, so pods look exactly as they did before the option existed.
 */
export function withWorkerVolumes(
  podSpec: Omit<k8s.V1PodSpec, "containers">,
  volumes: k8s.V1Volume[]
): Omit<k8s.V1PodSpec, "containers"> {
  if (volumes.length === 0) {
    return podSpec;
  }

  return {
    ...podSpec,
    volumes: [...(podSpec.volumes ?? []), ...volumes],
  };
}

/** Name of the worker pod container that runs the task. */
const RUN_CONTROLLER_CONTAINER_NAME = "run-controller";

/**
 * Appends operator-supplied mounts (KUBERNETES_WORKER_VOLUME_MOUNTS) to the
 * run-controller container, keeping any mounts already on it. Other containers
 * are left alone. An empty list returns the containers untouched. The
 * containers come last so the call site can wrap the container list inline.
 */
export function withWorkerVolumeMounts(
  volumeMounts: k8s.V1VolumeMount[],
  containers: k8s.V1Container[]
): k8s.V1Container[] {
  if (volumeMounts.length === 0) {
    return containers;
  }

  return containers.map((container) =>
    container.name === RUN_CONTROLLER_CONTAINER_NAME
      ? { ...container, volumeMounts: [...(container.volumeMounts ?? []), ...volumeMounts] }
      : container
  );
}

// The Kubernetes client serializes only the fields it knows and silently drops
// the rest, so a misspelled key (e.g. `configmap`) would reach the API server
// as a bare `{name}` volume, which it defaults to an emptyDir. Reject unknown
// top-level keys instead. Nested objects are passed through unchecked.
const V1_VOLUME_FIELDS = new Set(V1Volume.getAttributeTypeMap().map((attr) => attr.name));
const V1_VOLUME_MOUNT_FIELDS = new Set(
  V1VolumeMount.getAttributeTypeMap().map((attr) => attr.name)
);

/**
 * Item schema for KUBERNETES_WORKER_VOLUMES: a V1Volume with a non-empty name,
 * no fields outside V1Volume, and exactly one volume source whose value is a
 * JSON object.
 */
export const WorkerVolumeSchema = z
  .object({ name: z.string().min(1) })
  .catchall(JsonAny)
  .superRefine((volume, ctx) => {
    const sources: string[] = [];

    for (const [key, value] of Object.entries(volume)) {
      if (key === "name") {
        continue;
      }

      if (!V1_VOLUME_FIELDS.has(key)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `unknown key "${key}" (not a V1Volume field)`,
          path: [key],
        });
        continue;
      }

      sources.push(key);

      if (typeof value !== "object" || value === null || Array.isArray(value)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `volume source "${key}" must be a JSON object`,
          path: [key],
        });
      }
    }

    if (sources.length !== 1) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `volume "${volume.name}" must have exactly one volume source (got ${
          sources.length === 0 ? "none" : sources.join(", ")
        })`,
      });
    }
  });

/**
 * Item schema for KUBERNETES_WORKER_VOLUME_MOUNTS: a V1VolumeMount with a
 * non-empty name and mountPath and no fields outside V1VolumeMount.
 */
export const WorkerVolumeMountSchema = z
  .object({ name: z.string().min(1), mountPath: z.string().min(1) })
  .catchall(JsonAny)
  .superRefine((mount, ctx) => {
    for (const key of Object.keys(mount)) {
      if (!V1_VOLUME_MOUNT_FIELDS.has(key)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `unknown key "${key}" (not a V1VolumeMount field)`,
          path: [key],
        });
      }
    }
  });

export type WorkerVolumeConfigError = {
  envVar: "KUBERNETES_WORKER_VOLUMES" | "KUBERNETES_WORKER_VOLUME_MOUNTS";
  message: string;
};

/**
 * Cross-checks KUBERNETES_WORKER_VOLUMES against KUBERNETES_WORKER_VOLUME_MOUNTS:
 * unique volume names, unique mount paths, and every mount naming a volume.
 * The Kubernetes API would reject every worker pod built from a config that
 * fails these checks, so the supervisor runs them once at startup instead.
 */
export function findWorkerVolumeConfigErrors(
  volumes: k8s.V1Volume[],
  volumeMounts: k8s.V1VolumeMount[]
): WorkerVolumeConfigError[] {
  const errors: WorkerVolumeConfigError[] = [];
  const seen = new Set<string>();
  const reported = new Set<string>();

  for (const { name } of volumes) {
    if (seen.has(name) && !reported.has(name)) {
      reported.add(name);
      errors.push({
        envVar: "KUBERNETES_WORKER_VOLUMES",
        message: `KUBERNETES_WORKER_VOLUMES has more than one volume named "${name}"`,
      });
    }
    seen.add(name);
  }

  const seenPaths = new Set<string>();
  const reportedPaths = new Set<string>();

  for (const { name, mountPath } of volumeMounts) {
    if (!seen.has(name)) {
      errors.push({
        envVar: "KUBERNETES_WORKER_VOLUME_MOUNTS",
        message: `KUBERNETES_WORKER_VOLUME_MOUNTS mounts volume "${name}", which is not defined in KUBERNETES_WORKER_VOLUMES`,
      });
    }

    if (seenPaths.has(mountPath) && !reportedPaths.has(mountPath)) {
      reportedPaths.add(mountPath);
      errors.push({
        envVar: "KUBERNETES_WORKER_VOLUME_MOUNTS",
        message: `KUBERNETES_WORKER_VOLUME_MOUNTS has more than one mount at path "${mountPath}"`,
      });
    }
    seenPaths.add(mountPath);
  }

  return errors;
}
