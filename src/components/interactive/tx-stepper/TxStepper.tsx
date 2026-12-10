import type { ComponentChildren, TargetedKeyboardEvent } from "preact";
import { useEffect, useMemo, useState } from "preact/hooks";
import { ChoiceButtons, StepButtons, WidgetFrame } from "../controls";
import { useStepPlayer } from "../useStepPlayer";
import { runScenario } from "./txEngine";
import { DBMS_LABELS, LEVEL_SHORT } from "./txLabels";
import {
  CompareTable,
  LockPanel,
  VerdictPanel,
  type CompareCell,
} from "./TxLockViews";
import { findTxScenario, TX_SCENARIOS, type TxScenarioId } from "./txScenarios";
import {
  ISOLATION_LEVELS,
  type Dbms,
  type IsolationLevel,
  type TxScenario,
} from "./txTypes";
import { SessionCards, StepTimeline, VersionChains } from "./TxViews";

type Props = {
  /** Scenario ids offered as buttons (txScenarios.ts). */
  scenarios: readonly TxScenarioId[];
  initialScenario?: TxScenarioId;
  /** Starts with this DBMS when the scenario offers it. */
  initialDbms?: Dbms;
  initialLevel?: IsolationLevel;
};

const FORM_TAGS = new Set(["INPUT", "SELECT", "TEXTAREA"]);
const PLAY_INTERVAL_MS = 1400;

function levelsOf(scenario: TxScenario): readonly IsolationLevel[] {
  return scenario.levels ?? ISOLATION_LEVELS;
}

function pick<T>(options: readonly T[], wanted: T | undefined, fallback: T) {
  return wanted !== undefined && options.includes(wanted) ? wanted : fallback;
}

function Section({
  title,
  children,
}: {
  title: string;
  children: ComponentChildren;
}) {
  return (
    <section
      class="border-border min-w-0 rounded-lg border p-2.5"
      aria-label={title}
    >
      <p class="mb-2 text-xs font-semibold">{title}</p>
      {children}
    </section>
  );
}

export default function TxStepper({
  scenarios,
  initialScenario,
  initialDbms,
  initialLevel,
}: Props) {
  const available = scenarios.filter(id => id in TX_SCENARIOS);
  const firstId = pick(available, initialScenario, available[0]);
  const [scenarioId, setScenarioId] = useState<TxScenarioId>(firstId);
  const scenario = findTxScenario(scenarioId) ?? TX_SCENARIOS[firstId];
  const [dbms, setDbms] = useState<Dbms>(
    pick(scenario.dbms, initialDbms, scenario.dbms[0])
  );
  const [level, setLevel] = useState<IsolationLevel>(
    pick(levelsOf(scenario), initialLevel, scenario.level)
  );

  const run = useMemo(
    () => runScenario(scenario, dbms, level),
    [scenario, dbms, level]
  );
  const compare = useMemo<CompareCell[]>(
    () =>
      scenario.dbms.flatMap(item =>
        levelsOf(scenario).map(option => ({
          dbms: item,
          level: option,
          summary: runScenario(scenario, item, option).summary,
        }))
      ),
    [scenario]
  );

  const total = scenario.steps.length;
  const player = useStepPlayer(total, PLAY_INTERVAL_MS);
  const { goTo, reset } = player;
  const position = Math.min(player.position, total);
  const frame = run.frames[position];

  useEffect(() => {
    // A new scenario starts from the top; a new level keeps the position.
    reset();
  }, [scenario]);

  const chooseScenario = (id: TxScenarioId) => {
    const next = TX_SCENARIOS[id];
    setScenarioId(id);
    setDbms(current => pick(next.dbms, current, next.dbms[0]));
    setLevel(next.level);
  };

  const choose = (nextDbms: Dbms, nextLevel: IsolationLevel) => {
    setDbms(nextDbms);
    setLevel(nextLevel);
  };

  const handleKeyDown = (event: TargetedKeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement | null;
    if (target && FORM_TAGS.has(target.tagName)) return;
    const moves: Record<string, number> = {
      ArrowLeft: position - 1,
      ArrowRight: position + 1,
      Home: 0,
      End: total,
    };
    if (!(event.key in moves)) return;
    event.preventDefault();
    goTo(moves[event.key]);
  };

  const scenarioChoices = available.map(id => ({
    value: id,
    label: TX_SCENARIOS[id].label,
  }));
  const dbmsChoices = scenario.dbms.map(item => ({
    value: item,
    label: DBMS_LABELS[item],
  }));
  const levelChoices = levelsOf(scenario).map(item => ({
    value: item,
    label: `${item} (${LEVEL_SHORT[item]})`,
  }));

  return (
    <WidgetFrame label="트랜잭션 스텝퍼">
      <div class="grid gap-3">
        {scenarioChoices.length > 1 && (
          <ChoiceButtons
            label="시나리오 (글의 예시)"
            options={scenarioChoices}
            value={scenarioId}
            onChange={chooseScenario}
          />
        )}
        <p class="text-sm">{scenario.summary}</p>
        <div class="flex flex-wrap gap-x-6 gap-y-3">
          {dbmsChoices.length > 1 && (
            <ChoiceButtons
              label="DBMS"
              options={dbmsChoices}
              value={dbms}
              onChange={next => choose(next, level)}
            />
          )}
          <ChoiceButtons
            label="격리 수준"
            options={levelChoices}
            value={level}
            onChange={next => choose(dbms, next)}
          />
        </div>
      </div>

      <div
        class="mt-4 grid gap-3"
        role="region"
        aria-label={`${scenario.label}, ${DBMS_LABELS[dbms]} ${level}`}
        tabIndex={0}
        onKeyDown={handleKeyDown}
      >
        <StepButtons player={player} total={total}>
          <span class="text-muted-foreground font-mono text-sm">
            단계 {position} / {total}
            {position > 0 ? ` · ${frame.label}` : ""}
          </span>
        </StepButtons>
        <input
          type="range"
          class="accent-accent w-full"
          min={0}
          max={total}
          value={position}
          aria-label="단계"
          aria-valuetext={`${position}단계 ${frame.label}`}
          onInput={event => goTo(Number(event.currentTarget.value))}
        />
        <p
          class="border-accent/60 bg-accent/10 min-h-10 rounded-md border px-3 py-2 text-sm wrap-break-word"
          role="status"
          aria-live="polite"
        >
          <span class="font-mono font-bold">{frame.label}</span> {frame.summary}
        </p>

        <StepTimeline scenario={scenario} frame={frame} position={position} />

        <SessionCards sessions={scenario.sessions} frame={frame} />

        <div class="grid gap-3 lg:grid-cols-2">
          <Section title="행 버전 체인 (MVCC)">
            <VersionChains
              sessions={scenario.sessions}
              frame={frame}
              dbms={dbms}
            />
          </Section>
          <Section title="락과 대기">
            <LockPanel sessions={scenario.sessions} frame={frame} dbms={dbms} />
          </Section>
        </div>

        <Section title="이상 현상 판정">
          <VerdictPanel frame={frame} final={position >= total} />
        </Section>

        <Section title="격리 수준별 최종 결과 비교 (누르면 그 설정으로 바뀜)">
          <CompareTable
            cells={compare}
            dbms={dbms}
            level={level}
            onSelect={choose}
          />
        </Section>

        <p class="text-muted-foreground text-xs">
          위젯 안에서 왼쪽/오른쪽 화살표 키로 한 단계씩, Home/End로 처음과
          끝으로 이동합니다. 교착 상태가 생기면 사이클을 마지막으로 만든 대기
          쪽을 희생자로 고르고, PostgreSQL에서는 오류가 난 트랜잭션의 이후
          문장을 실행하지 않습니다(COMMIT은 ROLLBACK으로 처리).
        </p>
      </div>
    </WidgetFrame>
  );
}
