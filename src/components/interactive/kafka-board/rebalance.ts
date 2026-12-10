/**
 * One consumer group change (a member joins or crashes) played as steps:
 * before, the change, the rebalance round(s), after. EAGER members revoke
 * every partition when the rebalance starts; COOPERATIVE members keep
 * processing what they keep and only revoke partitions that move, which are
 * handed out in a second rebalance.
 */
import {
  cooperativeAssign,
  freshAssign,
  ownerOf,
  protocolOf,
  rangeAssign,
  roundRobinAssign,
  sortMembers,
  stickyAssign,
  STRATEGY_LABELS,
  type Assignment,
  type Protocol,
  type Strategy,
} from "./assignors";

export type InitialLayout = "strategy" | "range" | "roundrobin";

export type GroupChange =
  | { readonly kind: "add"; readonly member: string }
  | { readonly kind: "remove"; readonly member: string };

export type RebalanceInput = {
  readonly partitions: number;
  readonly members: readonly string[];
  readonly strategy: Strategy;
  readonly change: GroupChange;
  readonly initial: InitialLayout;
};

/** processing: owned and running; stopped: nobody processes it now. */
export type PartitionState = "processing" | "stopped";

export type MemberView = {
  readonly id: string;
  readonly status: "active" | "joining" | "dead";
  readonly partitions: readonly number[];
};

export type PartitionView = {
  readonly partition: number;
  readonly owner: string | null;
  readonly state: PartitionState;
  /** Its owner differs from the owner before the change. */
  readonly moved: boolean;
};

export type RebalanceStep = {
  readonly label: string;
  readonly summary: string;
  readonly members: readonly MemberView[];
  readonly partitions: readonly PartitionView[];
};

export type RebalanceRun = {
  readonly protocol: Protocol;
  readonly before: Assignment;
  readonly after: Assignment;
  readonly moved: readonly number[];
  /** Moved from one live member to another (not from a crashed one). */
  readonly movedBetweenLive: readonly number[];
  /** Most partitions stopped at once during the rebalance. */
  readonly maxStopped: number;
  /** Partitions that stopped at any point. */
  readonly stoppedEver: readonly number[];
  readonly steps: readonly RebalanceStep[];
};

export function initialAssignment(input: RebalanceInput): Assignment {
  switch (input.initial) {
    case "range":
      return rangeAssign(input.partitions, input.members);
    case "roundrobin":
      return roundRobinAssign(input.partitions, input.members);
    case "strategy":
      return freshAssign(input.strategy, input.partitions, input.members);
  }
}

export function membersAfter(
  members: readonly string[],
  change: GroupChange
): string[] {
  if (change.kind === "add") return sortMembers([...members, change.member]);
  return members.filter(member => member !== change.member);
}

function partitionList(count: number): number[] {
  return Array.from({ length: count }, (_, index) => index);
}

type Frame = {
  readonly label: string;
  readonly summary: string;
  readonly owners: Assignment;
  readonly stopped: ReadonlySet<number>;
  readonly statuses: Readonly<Record<string, MemberView["status"]>>;
};

function toStep(input: RebalanceInput, before: Assignment, frame: Frame) {
  const ids = Object.keys(frame.statuses).sort();
  const partitions = partitionList(input.partitions).map(partition => {
    const owner = ownerOf(frame.owners, partition);
    return {
      partition,
      owner,
      state: frame.stopped.has(partition)
        ? ("stopped" as const)
        : ("processing" as const),
      moved: owner !== null && owner !== ownerOf(before, partition),
    };
  });
  return {
    label: frame.label,
    summary: frame.summary,
    members: ids.map(id => ({
      id,
      status: frame.statuses[id],
      partitions: [...(frame.owners[id] ?? [])].sort((a, b) => a - b),
    })),
    partitions,
  };
}

function finalAssignment(input: RebalanceInput, before: Assignment) {
  const members = membersAfter(input.members, input.change);
  const owned = Object.fromEntries(
    members.map(member => [member, before[member] ?? []])
  );
  switch (input.strategy) {
    case "range":
      return { first: rangeAssign(input.partitions, members), second: null };
    case "roundrobin":
      return {
        first: roundRobinAssign(input.partitions, members),
        second: null,
      };
    case "sticky":
      return {
        first: stickyAssign(input.partitions, members, owned).assignment,
        second: null,
      };
    case "cooperative-sticky": {
      const round = cooperativeAssign(input.partitions, members, owned);
      if (round.transferring.size === 0) {
        return { first: round.assignment, second: null };
      }
      const second = cooperativeAssign(
        input.partitions,
        members,
        round.assignment
      );
      return { first: round.assignment, second: second.assignment };
    }
  }
}

function unowned(assignment: Assignment, partitions: number): Set<number> {
  return new Set(
    partitionList(partitions).filter(
      partition => ownerOf(assignment, partition) === null
    )
  );
}

export function buildRebalance(input: RebalanceInput): RebalanceRun {
  const before = initialAssignment(input);
  const protocol = protocolOf(input.strategy);
  const { change } = input;
  const all = sortMembers([...new Set([...input.members, change.member])]);
  const status = (id: string, phase: "before" | "change" | "after") => {
    if (change.kind === "remove" && id === change.member) {
      return phase === "before" ? "active" : "dead";
    }
    if (change.kind === "add" && id === change.member) {
      return phase === "after" ? "active" : "joining";
    }
    return "active";
  };
  const statuses = (phase: "before" | "change" | "after") =>
    Object.fromEntries(
      all
        .filter(
          id =>
            !(
              phase === "before" &&
              change.kind === "add" &&
              id === change.member
            )
        )
        .map(id => [id, status(id, phase)] as const)
    );

  const withoutDead =
    change.kind === "remove"
      ? Object.fromEntries(
          Object.entries(before).filter(([member]) => member !== change.member)
        )
      : before;
  const deadPartitions = new Set(
    change.kind === "remove" ? (before[change.member] ?? []) : []
  );
  const { first, second } = finalAssignment(input, before);
  const after = second ?? first;
  const name = STRATEGY_LABELS[input.strategy];

  const frames: Frame[] = [
    {
      label: "변경 전",
      summary: `${name} 할당으로 컨슈머 ${input.members.length}개가 파티션 ${input.partitions}개를 나눠 처리하는 중입니다.`,
      owners: before,
      stopped: new Set(),
      statuses: statuses("before"),
    },
    {
      label:
        change.kind === "add"
          ? `${change.member} 합류`
          : `${change.member} 장애`,
      summary:
        change.kind === "add"
          ? `새 컨슈머 ${change.member}의 JoinGroup으로 리밸런싱이 시작됩니다. 아직 파티션은 그대로 처리됩니다.`
          : `${change.member}의 하트비트가 끊겼습니다. session.timeout.ms가 지나 그룹에서 빠질 때까지 이 컨슈머의 파티션은 처리되지 않습니다.`,
      owners: withoutDead,
      stopped: deadPartitions,
      statuses: statuses("change"),
    },
  ];

  if (protocol === "EAGER") {
    frames.push(
      {
        label: "리밸런싱: 전부 반납",
        summary:
          "EAGER 프로토콜이라 살아 있는 컨슈머도 가진 파티션을 모두 반납(onPartitionsRevoked)하고 JoinGroup을 보냅니다. 새 할당을 받을 때까지 그룹 전체가 멈춥니다.",
        owners: {},
        stopped: new Set(partitionList(input.partitions)),
        statuses: statuses("change"),
      },
      {
        label: "새 할당",
        summary: `리더 컨슈머가 ${name} 규칙으로 계산한 할당을 SyncGroup으로 나눠 주고, 모든 파티션이 다시 처리됩니다.`,
        owners: after,
        stopped: new Set(),
        statuses: statuses("after"),
      }
    );
  } else {
    const held = unowned(first, input.partitions);
    frames.push({
      label: second ? "1차 리밸런싱" : "리밸런싱 (한 번에 끝)",
      summary: second
        ? `COOPERATIVE 프로토콜이라 옮겨 갈 파티션 ${held.size}개만 반납하고 나머지는 계속 처리합니다. 반납된 파티션은 바로 다음 리밸런싱에서 새 주인에게 갑니다.`
        : "COOPERATIVE 프로토콜이라 살아 있는 컨슈머끼리 옮길 파티션이 없어 한 번의 리밸런싱으로 끝나고, 나머지 파티션은 멈추지 않았습니다.",
      owners: first,
      stopped: held,
      statuses: statuses(second ? "change" : "after"),
    });
    if (second) {
      frames.push({
        label: "2차 리밸런싱",
        summary: "반납됐던 파티션이 새 주인에게 할당되어 다시 처리됩니다.",
        owners: second,
        stopped: new Set(),
        statuses: statuses("after"),
      });
    }
  }

  const steps = frames.map(frame => toStep(input, before, frame));
  const stoppedEver = [
    ...new Set(frames.slice(1).flatMap(frame => [...frame.stopped])),
  ].sort((a, b) => a - b);
  const maxStopped = Math.max(...frames.map(frame => frame.stopped.size));
  const moved = partitionList(input.partitions).filter(
    partition => ownerOf(after, partition) !== ownerOf(before, partition)
  );
  const movedBetweenLive = moved.filter(partition => {
    const previous = ownerOf(before, partition);
    return (
      previous !== null &&
      !(change.kind === "remove" && previous === change.member)
    );
  });
  return {
    protocol,
    before,
    after,
    moved,
    movedBetweenLive,
    maxStopped,
    stoppedEver,
    steps,
  };
}
