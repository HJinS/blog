import { describe, expect, test } from "vitest";
import { highWatermark, replay, type ReplicationAction } from "./replication";

const last = (minIsr: number, actions: readonly ReplicationAction[]) => {
  const steps = replay(minIsr, actions);
  return steps[steps.length - 1].state;
};

describe("leader election", () => {
  test("leader crash: the first live ISR replica in assignment order takes over", () => {
    const state = last(1, [
      { kind: "write", acks: "all" },
      { kind: "crash", broker: 0 },
    ]);
    expect(state.leader).toBe(1);
    expect(state.isr).toEqual([1, 2]);
    expect(state.epoch).toBe(1);
  });

  test("losing every ISR member leaves the partition offline until one returns", () => {
    const allDown: ReplicationAction[] = [
      { kind: "crash", broker: 1 },
      { kind: "crash", broker: 2 },
      { kind: "crash", broker: 0 },
    ];
    const offline = last(1, allDown);
    expect(offline.leader).toBeNull();
    expect(offline.isr).toEqual([0]);
    expect(last(1, [...allDown, { kind: "restart", broker: 2 }]).leader).toBe(
      null
    );
    expect(last(1, [...allDown, { kind: "restart", broker: 0 }]).leader).toBe(
      0
    );
  });
});

describe("ISR", () => {
  test("a slow follower drops out after replica.lag.time.max.ms and rejoins", () => {
    const slowWrite: ReplicationAction[] = [
      { kind: "slow", broker: 1, slow: true },
      { kind: "write", acks: "all" },
      { kind: "lag-timeout" },
    ];
    const shrunk = last(1, slowWrite);
    expect(shrunk.isr).toEqual([0, 2]);
    expect(shrunk.messages[0].status).toBe("acked");
    const back = last(1, [
      ...slowWrite,
      { kind: "slow", broker: 1, slow: false },
      { kind: "fetch" },
    ]);
    expect(back.isr).toEqual([0, 1, 2]);
  });

  test("acks=all waits while an ISR follower is slow", () => {
    const state = last(1, [
      { kind: "slow", broker: 1, slow: true },
      { kind: "write", acks: "all" },
    ]);
    expect(state.messages[0].status).toBe("pending");
    expect(highWatermark(state)).toBe(0);
  });
});

describe("acks", () => {
  test("acks=1 acknowledged before fetch is lost when the leader crashes", () => {
    const state = last(1, [
      { kind: "write", acks: "1" },
      { kind: "fetch" },
      { kind: "write", acks: "1" },
      { kind: "crash", broker: 0 },
    ]);
    expect(state.messages.map(message => [message.id, message.lost])).toEqual([
      ["m1", false],
      ["m2", true],
    ]);
    expect(state.logs[1]).toEqual(["m1"]);
  });

  test("acks=all keeps the message on the new leader", () => {
    const state = last(1, [
      { kind: "write", acks: "all" },
      { kind: "write", acks: "all" },
      { kind: "crash", broker: 0 },
    ]);
    expect(state.messages.every(message => !message.lost)).toBe(true);
    expect(state.logs[1]).toEqual(["m1", "m2"]);
  });

  test("min.insync.replicas=2 rejects acks=all with one ISR member, not acks=1", () => {
    const state = last(2, [
      { kind: "crash", broker: 1 },
      { kind: "crash", broker: 2 },
      { kind: "write", acks: "all" },
      { kind: "write", acks: "1" },
    ]);
    expect(state.messages.map(message => message.status)).toEqual([
      "rejected",
      "acked",
    ]);
    expect(state.messages[0].error).toBe("NOT_ENOUGH_REPLICAS");
  });

  test("a returning old leader truncates what the new leader does not have", () => {
    const steps = replay(1, [
      { kind: "write", acks: "1" },
      { kind: "crash", broker: 0 },
      { kind: "write", acks: "1" },
      { kind: "restart", broker: 0 },
      { kind: "fetch" },
    ]);
    const state = steps[steps.length - 1].state;
    expect(state.logs[0]).toEqual(["m2"]);
    expect(state.isr).toEqual([0, 1, 2]);
    expect(steps[4].events[0]).toContain("1개를 잘라 냄");
  });
});
