/**
 * One partition replicated on three brokers: leader, followers, ISR, high
 * watermark, leader election and producer acks.
 *
 * Simplifications: followers fetch only on a "fetch" action (so an acks=1
 * write can be lost by crashing the leader before it), an acks=all write is
 * replicated to the healthy ISR followers right away (its request waits for
 * them), and the controller elects the first replica in the assignment order
 * that is alive and in the ISR, like KRaft's PartitionChangeBuilder with
 * unclean leader election off.
 */

export const BROKER_IDS = [0, 1, 2] as const;

export type Acks = "0" | "1" | "all";

export type ReplicationAction =
  | { readonly kind: "write"; readonly acks: Acks }
  | { readonly kind: "fetch" }
  | { readonly kind: "lag-timeout" }
  | { readonly kind: "crash"; readonly broker: number }
  | { readonly kind: "restart"; readonly broker: number }
  | { readonly kind: "slow"; readonly broker: number; readonly slow: boolean };

export type MessageStatus =
  | "acked"
  | "sent"
  | "pending"
  | "rejected"
  | "failed";

export type Message = {
  readonly id: string;
  readonly acks: Acks;
  readonly status: MessageStatus;
  /** Acknowledged (or sent with acks=0) but gone from the leader's log. */
  readonly lost: boolean;
  /** Error code the producer got, if any. */
  readonly error?: string;
};

export type Broker = {
  readonly id: number;
  readonly alive: boolean;
  readonly slow: boolean;
};

export type ReplicationState = {
  readonly brokers: readonly Broker[];
  /** Assignment order, also the preferred leader order. */
  readonly replicas: readonly number[];
  readonly leader: number | null;
  readonly isr: readonly number[];
  readonly epoch: number;
  /** Message ids in each broker's log. */
  readonly logs: Readonly<Record<number, readonly string[]>>;
  readonly messages: readonly Message[];
  readonly minIsr: number;
};

export type ReplicationStep = {
  readonly state: ReplicationState;
  readonly label: string;
  readonly events: readonly string[];
};

export function initialReplication(minIsr: number): ReplicationState {
  return {
    brokers: BROKER_IDS.map(id => ({ id, alive: true, slow: false })),
    replicas: [...BROKER_IDS],
    leader: 0,
    isr: [...BROKER_IDS],
    epoch: 0,
    logs: Object.fromEntries(BROKER_IDS.map(id => [id, []])),
    messages: [],
    minIsr,
  };
}

function broker(state: ReplicationState, id: number): Broker {
  return state.brokers.find(item => item.id === id) as Broker;
}

function setBroker(
  state: ReplicationState,
  id: number,
  patch: Partial<Broker>
): ReplicationState {
  return {
    ...state,
    brokers: state.brokers.map(item =>
      item.id === id ? { ...item, ...patch } : item
    ),
  };
}

function leaderLog(state: ReplicationState): readonly string[] {
  return state.leader === null ? [] : state.logs[state.leader];
}

/** Offset up to which every ISR member has the log (consumers read below it). */
export function highWatermark(state: ReplicationState): number {
  if (state.leader === null) return 0;
  const lengths = state.isr
    .filter(id => broker(state, id).alive)
    .map(id => state.logs[id].length);
  return lengths.length === 0 ? 0 : Math.min(...lengths);
}

function hasAll(state: ReplicationState, id: number): boolean {
  return state.logs[id].length === leaderLog(state).length;
}

/** Resolves acks=all writes once every current ISR member has them. */
function settlePending(state: ReplicationState): ReplicationState {
  const messages = state.messages.map(message => {
    if (message.status !== "pending") return message;
    const replicated = state.isr.every(id =>
      state.logs[id].includes(message.id)
    );
    return replicated ? { ...message, status: "acked" as const } : message;
  });
  return { ...state, messages };
}

function followersInSync(state: ReplicationState): number[] {
  return state.isr.filter(
    id =>
      id !== state.leader && broker(state, id).alive && !broker(state, id).slow
  );
}

function write(state: ReplicationState, acks: Acks): ReplicationStep {
  const id = `m${state.messages.length + 1}`;
  if (state.leader === null) {
    const message: Message = {
      id,
      acks,
      status: "failed",
      lost: false,
      error: "LEADER_NOT_AVAILABLE",
    };
    return {
      state: { ...state, messages: [...state.messages, message] },
      label: `${id} 쓰기`,
      events: [`${id}: 리더가 없어 쓰기 실패 (LEADER_NOT_AVAILABLE)`],
    };
  }
  if (acks === "all" && state.isr.length < state.minIsr) {
    const message: Message = {
      id,
      acks,
      status: "rejected",
      lost: false,
      error: "NOT_ENOUGH_REPLICAS",
    };
    return {
      state: { ...state, messages: [...state.messages, message] },
      label: `${id} 쓰기`,
      events: [
        `${id}: ISR ${state.isr.length}개가 min.insync.replicas ${state.minIsr}보다 적어 거절 (NOT_ENOUGH_REPLICAS)`,
      ],
    };
  }
  const leader = state.leader;
  const appended = [...state.logs[leader], id];
  const followers = acks === "all" ? followersInSync(state) : [];
  const logs = {
    ...state.logs,
    [leader]: appended,
    ...Object.fromEntries(followers.map(follower => [follower, appended])),
  };
  const status: MessageStatus =
    acks === "0" ? "sent" : acks === "1" ? "acked" : "pending";
  const next = settlePending({
    ...state,
    logs,
    messages: [...state.messages, { id, acks, status, lost: false }],
  });
  const waiting =
    next.messages[next.messages.length - 1].status === "pending"
      ? ` ISR ${state.isr.join(", ")} 중 아직 못 받은 브로커가 있어 응답을 기다림`
      : "";
  const how =
    acks === "0"
      ? "응답을 기다리지 않음"
      : acks === "1"
        ? "리더가 기록하자마자 응답"
        : `ISR 전체(${state.isr.join(", ")})가 받은 뒤 응답`;
  return {
    state: next,
    label: `${id} 쓰기 (acks=${acks})`,
    events: [`${id}: Broker ${leader}(리더)에 기록, ${how}.${waiting}`],
  };
}

function fetch(state: ReplicationState): ReplicationStep {
  if (state.leader === null) {
    return {
      state,
      label: "팔로워 fetch",
      events: ["리더가 없어 복제할 수 없음"],
    };
  }
  const source = leaderLog(state);
  const fetchers = state.brokers.filter(
    item => item.id !== state.leader && item.alive && !item.slow
  );
  const logs = {
    ...state.logs,
    ...Object.fromEntries(fetchers.map(item => [item.id, source])),
  };
  const rejoined = fetchers
    .map(item => item.id)
    .filter(id => !state.isr.includes(id));
  const isr = [...state.isr, ...rejoined].sort((a, b) => a - b);
  const next = settlePending({ ...state, logs, isr });
  const events = [
    fetchers.length === 0
      ? "따라잡을 수 있는 팔로워가 없음"
      : `리더 로그를 따라잡음: Broker ${fetchers.map(item => item.id).join(", ")}`,
    ...rejoined.map(id => `Broker ${id}: 따라잡아 ISR에 복귀`),
  ];
  return { state: next, label: "팔로워 fetch", events };
}

function lagTimeout(state: ReplicationState): ReplicationStep {
  const dropped = state.isr.filter(
    id =>
      id !== state.leader &&
      broker(state, id).alive &&
      (broker(state, id).slow || !hasAll(state, id))
  );
  const isr = state.isr.filter(id => !dropped.includes(id));
  const next = settlePending({ ...state, isr });
  return {
    state: next,
    label: "replica.lag.time.max.ms 경과",
    events:
      dropped.length === 0
        ? ["뒤처진 팔로워가 없어 ISR 그대로"]
        : dropped.map(
            id =>
              `Broker ${id}: 리더를 따라잡지 못해 ISR에서 빠짐 (ISR ${isr.join(", ")})`
          ),
  };
}

/** Messages the producer was told about but the new leader does not have. */
function markLost(state: ReplicationState): ReplicationState {
  const kept = new Set(leaderLog(state));
  const messages = state.messages.map(message => {
    if (kept.has(message.id) || state.leader === null) return message;
    if (message.status === "pending") {
      return {
        ...message,
        status: "failed" as const,
        error: "REQUEST_TIMED_OUT",
      };
    }
    const told = message.status === "acked" || message.status === "sent";
    return told && !message.lost ? { ...message, lost: true } : message;
  });
  return { ...state, messages };
}

function electLeader(state: ReplicationState): number | null {
  return (
    state.replicas.find(
      id => broker(state, id).alive && state.isr.includes(id)
    ) ?? null
  );
}

function crash(state: ReplicationState, id: number): ReplicationStep {
  if (!broker(state, id).alive) {
    return {
      state,
      label: `Broker ${id} 중지`,
      events: [`Broker ${id}: 이미 멈춰 있음`],
    };
  }
  const down = setBroker(state, id, { alive: false });
  const others = down.isr.filter(member => member !== id);
  if (state.leader !== id) {
    const next = settlePending({ ...down, isr: others });
    return {
      state: next,
      label: `Broker ${id} 중지`,
      events: [
        `Broker ${id}(팔로워)가 멈춰 ISR에서 빠짐 (ISR ${others.join(", ")})`,
      ],
    };
  }
  const candidate = electLeader({ ...down, isr: others });
  if (candidate === null) {
    return {
      state: { ...down, leader: null },
      label: `Broker ${id} 중지`,
      events: [
        `리더 Broker ${id} 중지. ISR에 다른 브로커가 없어 파티션이 오프라인 (unclean.leader.election.enable=false)`,
      ],
    };
  }
  const elected = markLost({
    ...down,
    leader: candidate,
    isr: others,
    epoch: state.epoch + 1,
  });
  const lost = elected.messages.filter(
    (message, index) => message.lost && !state.messages[index].lost
  );
  return {
    state: settlePending(elected),
    label: `Broker ${id} 중지`,
    events: [
      `리더 Broker ${id} 중지. 컨트롤러가 복제본 순서 [${state.replicas.join(", ")}]에서 살아 있는 첫 ISR 멤버를 새 리더로 뽑음: Broker ${candidate} (epoch ${state.epoch + 1})`,
      ...lost.map(
        message => `${message.id}: 응답은 받았지만 새 리더에 없어 사라짐`
      ),
    ],
  };
}

function restart(state: ReplicationState, id: number): ReplicationStep {
  if (broker(state, id).alive) {
    return {
      state,
      label: `Broker ${id} 시작`,
      events: [`Broker ${id}: 이미 동작 중`],
    };
  }
  const up = setBroker(state, id, { alive: true });
  if (state.leader === null && state.isr.includes(id)) {
    return {
      state: { ...up, leader: id, epoch: state.epoch + 1 },
      label: `Broker ${id} 시작`,
      events: [`마지막 ISR 멤버 Broker ${id} 복귀, 다시 리더가 됨`],
    };
  }
  if (state.leader === null) {
    return {
      state: up,
      label: `Broker ${id} 시작`,
      events: [
        `Broker ${id} 복귀. ISR 멤버가 아니라 리더가 될 수 없음 (오프라인 유지)`,
      ],
    };
  }
  const source = leaderLog(state);
  const own = state.logs[id];
  const common = own.findIndex((message, index) => source[index] !== message);
  const truncated = common === -1 ? own : own.slice(0, common);
  const next = { ...up, logs: { ...up.logs, [id]: truncated } };
  const cut = own.length - truncated.length;
  return {
    state: next,
    label: `Broker ${id} 시작`,
    events: [
      `Broker ${id}: 팔로워로 복귀${cut > 0 ? `. 리더와 다른 메시지 ${cut}개를 잘라 냄` : ""}. 따라잡으면 ISR에 들어감`,
    ],
  };
}

export function applyAction(
  state: ReplicationState,
  action: ReplicationAction
): ReplicationStep {
  switch (action.kind) {
    case "write":
      return write(state, action.acks);
    case "fetch":
      return fetch(state);
    case "lag-timeout":
      return lagTimeout(state);
    case "crash":
      return crash(state, action.broker);
    case "restart":
      return restart(state, action.broker);
    case "slow": {
      const next = setBroker(state, action.broker, { slow: action.slow });
      return {
        state: next,
        label: `Broker ${action.broker} ${action.slow ? "느려짐" : "회복"}`,
        events: [
          action.slow
            ? `Broker ${action.broker}: 느려져 fetch를 못 함`
            : `Broker ${action.broker}: 다시 fetch할 수 있음`,
        ],
      };
    }
  }
}

/** Snapshot 0 is the start; snapshot i is after `actions[i - 1]`. */
export function replay(
  minIsr: number,
  actions: readonly ReplicationAction[]
): readonly ReplicationStep[] {
  const start: ReplicationStep = {
    state: initialReplication(minIsr),
    label: "시작",
    events: ["Broker 0이 리더, ISR 0, 1, 2"],
  };
  return actions.reduce<ReplicationStep[]>(
    (steps, action) => [
      ...steps,
      applyAction(steps[steps.length - 1].state, action),
    ],
    [start]
  );
}
