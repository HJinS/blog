# 블로그 글 작성 및 수정 가이드 (NOTE.md)

이 문서는 블로그(`https://blog.hjins.dev`)에 새로운 글을 작성하거나 기존 글을 수정·이동할 때 Google Search Console(GSC) 색인 및 SEO 문제가 재발하지 않도록 지켜야 할 규칙을 정리한 메모입니다.

---

## 1. 파일 경로 및 URL 규칙

- **저장 위치**: `src/content/posts/<대분류>/<소분류>/<파일명>.mdx` (2단 카테고리 구조)
  - 예: `src/content/posts/cs/os/page-cache-fsync.mdx` → 배포 URL: `/posts/cs/os/page-cache-fsync/`
- **파일명 규칙**: 영문 소문자와 하이픈(`kebab-case`)으로 작성합니다.
  - 대문자가 섞여 있어도 빌드 시 소문자 URL로 변환되지만, 파일명 자체를 소문자 `kebab-case`로 통일하는 것이 안전합니다.

---

## 2. Frontmatter 작성 규칙

```yaml
---
author: 허진수
pubDatetime: 2026-11-17T09:00:00.000Z
modDatetime: 2026-11-18T12:00:00.000Z # 기존 글을 대폭 수정했을 때만 추가/갱신
title: "글 제목을 명확하게 작성"
featured: false
draft: false
tags:
  - os
  - filesystem
description: "글의 핵심 내용을 요약한 1~2문장(약 50~150자). 검색엔진 스니펫과 메타 설명에 그대로 사용됩니다."
---
```

1. **`pubDatetime` (필수)**
   - UTC 기준(`Z`) ISO 8601 형식으로 작성합니다.
   - **주의**: 빌드 시점보다 **미래 시각**(15분 이상 미래)으로 설정되어 있으면 예약 글로 간주되어 **실제 배포 사이트와 `sitemap-0.xml`에서 제외**됩니다. 한국 시간(KST)에서 9시간을 뺀 UTC 시각인지 확인하세요.
2. **`modDatetime` (기존 글 수정 시)**
   - 이미 발행된 글의 내용을 대폭 보강하거나 수정했을 때 `modDatetime`을 현재 UTC 시각으로 추가/갱신합니다.
   - `modDatetime`을 갱신하면 `sitemap-0.xml`의 `<lastmod>`와 구조화 데이터(`dateModified`)가 업데이트되어 구글봇의 재크롤링 우선순위가 높아집니다. (단, 글 목록 정렬도 `modDatetime` 기준으로 최신순 배치됩니다.)
3. **`title` & `description` (필수)**
   - 다른 글과 중복되지 않는 고유한 제목과 요약문을 작성합니다.
   - 제목에 콜론(`:`)이 들어갈 경우 YAML 파싱 에러 방지를 위해 큰따옴표(`"..."`)로 감싸주세요.

---

## 3. 본문 내 내부 링크 작성 규칙 (중요 ⭐️)

GitHub Pages는 정적 디렉토리(`.../index.html`) 구조로 서빙하므로 **모든 표준(Canonical) URL 끝에 슬래시(`/`)가 붙습니다.**
본문에서 블로그 내부의 다른 글을 링크할 때 **반드시 끝에 `/`를 붙여야 합니다.** (`/`를 빼먹으면 매번 `301 Redirect`가 발생하여 Google Search Console에서 *"페이지에 리디렉션이 있음"* 으로 분류됩니다.)

- ✅ **올바른 예시 (끝에 `/` 포함)**:
  ```markdown
  자세한 내용은 [페이지 캐시와 fsync](/posts/cs/os/page-cache-fsync/)에서 다룬다.
  관련 사례는 [클러스터드 vs 세컨더리 인덱스](/posts/cs/database/clustered-vs-secondary-index/#7-사례)를 참고한다.
  ```
- ❌ **잘못된 예시 (끝에 `/` 누락)**:
  ```markdown
  자세한 내용은 [페이지 캐시와 fsync](/posts/cs/os/page-cache-fsync)에서 다룬다.
  관련 사례는 [클러스터드 vs 세컨더리 인덱스](/posts/cs/database/clustered-vs-secondary-index#7-사례)를 참고한다.
  ```

---

## 4. 기존 글의 경로(카테고리) 이동 또는 파일명 변경 시

이미 한 번 이상 배포된 글의 폴더 위치를 옮기거나 파일명(슬러그)을 바꿀 때는 다음 두 가지를 함께 수정해야 합니다.

1. **`astro.config.ts`의 `redirects` 등록**
   - 이전 URL로 들어오는 검색엔진/외부 링크가 404가 되지 않도록 리다이렉트를 추가합니다.
   - 이때 **도착 URL(Target)의 끝에도 반드시 `/`를 붙여야 합니다.**
   ```ts
   // 예: /posts/old-path -> /posts/cs/os/new-path/
   "/posts/old-path": "/posts/cs/os/new-path/",
   ```
2. **다른 글 본문에서 해당 글을 가리키던 내부 링크 일괄 수정**
   - 이전 경로를 바라보던 마크다운 링크들을 새 경로(`/posts/.../`)로 직접 업데이트합니다.

---

## 5. 새 카테고리 폴더를 추가할 때

`src/content/posts/<대분류>/<소분류>/` 폴더를 새로 만들면 `src/utils/getCategoryInfo.ts`에 한국어 이름(`label`)과 설명(`description`)도 함께 추가합니다.
등록하지 않으면 카테고리 페이지의 제목과 메타 설명이 영어 템플릿 문구(`Category: ...`, `All the articles in the category ...`)로 나와, 다른 카테고리 페이지와 구별되지 않는 얇은 페이지가 됩니다.

---

## 6. 넓은 화면 레이아웃과 인터랙티브 컴포넌트

시각화처럼 화면을 넓게 써야 하는 글은 frontmatter에 `postLayout: wide`를 추가합니다. (생략하면 `default`이며 기존 글과 똑같이 렌더링됩니다.) `layout`이라는 이름은 Astro가 레이아웃 파일 경로용으로 예약해 두어서 쓰면 빌드가 깨집니다.

- `wide`이면 본문 폭 제한(`max-w-app`, prose 폭)이 풀리고 헤더, Go back, 본문, 푸터가 함께 `max-w-5xl`(1024px) 컨테이너로 넓어져 좌우 끝이 맞춰지며, 왼쪽 카테고리 사이드바가 숨겨집니다. 폭은 `src/styles/global.css`의 `max-w-app-wide` 한 곳에서만 정의합니다. 제목, 날짜, 카테고리, 공유, 이전글/다음글은 그대로입니다.
- 인터랙티브 컴포넌트는 Preact(`@astrojs/preact`)로 `src/components/interactive/` 아래에 만듭니다. 색은 블로그 토큰(`bg-background`, `text-foreground`, `text-accent`, `bg-muted`, `border-border` 등)을 써야 라이트·다크 테마를 따라갑니다. 루트 요소에 `not-prose`를 붙여 본문 타이포그래피 스타일이 섞이지 않게 하고, 검색 색인에서 빼려면 `data-pagefind-ignore`를 붙입니다.
- MDX 본문에서는 frontmatter 아래에서 import하고, 화면에 보일 때 JS를 받도록 `client:visible`을 붙입니다. `client:` 지시자가 없으면 정적 HTML만 나오고 동작하지 않습니다.

```mdx
---
title: "..."
postLayout: wide
---

import LruCacheVisualizer from "@/components/interactive/lru/LruCacheVisualizer";

<LruCacheVisualizer client:visible initialCapacity={3} />
```

- 컴포넌트 안에서는 `h2`~`h6`, `pre`, `img` 태그를 피합니다. 글 페이지 스크립트가 본문 전체의 제목에 `#` 링크를, `pre`에 복사 버튼을, 이미지에 확대 기능을 붙이기 때문입니다.
- 예시 컴포넌트
  - `src/components/interactive/lru/LruCacheVisualizer.tsx`: `initialCapacity`(1~6), 「예시」 버튼으로 재생할 `exampleCapacity`와 `exampleOperations`(`{ kind: "put", key, value }`, `{ kind: "get", key }` 배열)를 받습니다. 사용 예: `lru-cache-design.mdx`
  - `src/components/interactive/page-replacement/PageReplacementVisualizer.tsx`: `initialAlgorithm`(`fifo`, `lru`, `clock`, `opt`), `initialFrames`(1~7), `initialCompare`(프레임 N개와 N+1개 비교), `initialReference`(공백 구분 참조열)를 받습니다. 사용 예: `page-replacement-algorithms.mdx`
  - `src/components/interactive/qos/QosCalculator.tsx`: `initialPreset`(`article`, `guaranteed`, `limits-only`, `no-cpu-limit`, `partial`, `besteffort`, `qosPresets.ts` 참고)을 받습니다. 사용 예: `requests-limits-qos-cgroup.mdx`
  - `src/components/interactive/dns-ndots/DnsNdotsCalculator.tsx`: `initialPreset`(`external`, `same-ns`, `other-ns`, `node-search`, `dnsPresets.ts` 참고)을 받습니다. 사용 예: `cluster-dns-ndots-coredns.mdx`
  - `src/components/interactive/timeline/`: 시간축 타임라인. 여러 컴포넌트가 병렬로 움직이는 과정을 초 단위로 보여 줍니다. 아래 "타임라인에 시나리오 추가" 참고. 사용 예: `pod-graceful-termination.mdx`(`graceful-termination/TerminationTimeline`), `probes-startup-liveness-readiness.mdx`(`probes/ProbeTimeline`), `node-heartbeat-lease-notready.mdx`(`node-heartbeat/NodeHeartbeatTimeline`). 세 위젯 모두 `initialPreset`으로 첫 예시를 고를 수 있습니다.
  - `src/components/interactive/k8s-board/`: 쿠버네티스 클러스터 보드. 글마다 시나리오만 다르고 그리는 쪽은 같습니다. 아래 "클러스터 보드에 시나리오 추가" 참고. 사용 예: `deployment-rolling-update.mdx`(`rolling-update/RollingUpdateBoard`), `kube-scheduler-scheduling-cycle.mdx`(`scheduler/SchedulerBoard`, `initialPreset`: `article`, `lab`, `greedy`), `pdb-eviction-drain.mdx`(`pdb-drain/PdbDrainBoard`), `hpa-algorithm.mdx`(`hpa/HpaBoard`, `initialPreset`: `lab`, `ratio`, `tolerance`, `stabilize`)
  - `src/components/interactive/tcp-cwnd/CwndGraph.tsx`: RTT(라운드)마다 cwnd와 ssthresh를 SVG 선 그래프로 그립니다. 알고리즘은 Tahoe, Reno(RFC 5681), CUBIC(RFC 9438을 RTT 단위로 근사), BBR(v1 단계 전환만 그린 개념 모형)이고, 다른 알고리즘을 점선으로 겹쳐 볼 수 있습니다. 손실(3 dup ACK, RTO)은 그래프 클릭, 버튼, 키보드(D, R, Delete)로 찍고 지웁니다. `initialPreset`: `article`(4절 예시), `tahoe`, `cubic`, `bbr`(`cwndPresets.ts` 참고). 사용 예: `tcp-congestion-control.mdx` 4절, 6절
  - `src/components/interactive/hash-ring/HashRingVisualizer.tsx`: 일관된 해싱 링. 서버(가상 노드 포함)와 키를 원 위에 놓고, 서버 추가·제거나 가상 노드 수 변경 때 이동한 키, 서버별 부하, `hash % N`과의 이동 비율 비교, bounded loads 상한을 보여 줍니다. 해시는 FNV-1a 32비트 뒤에 MurmurHash3 fmix32를 씁니다(FNV-1a만 쓰면 `A#0`, `A#1`처럼 비슷한 문자열이 원 위에 몰립니다). `initialPreset`: `modulo`, `ring`, `bounded`(`hashRingPresets.ts` 참고). 사용 예: `consistent-hashing.mdx` 1절, 3절, 7절
  - `src/components/interactive/tx-stepper/TxStepper.tsx`: DB 트랜잭션 스텝퍼. 세션 2~3개를 열로 놓고 SQL 문을 시간 순서로 한 단계씩 실행하며, 단계마다 세션이 읽은 값과 스냅샷, 행 버전 체인(MVCC), 락과 대기(InnoDB는 인덱스 위 레코드/갭/넥스트 키/삽입 의도 락, PostgreSQL은 행 락과 SIREAD 락, rw 의존), 커밋/롤백/abort, 이상 현상 판정(더티 리드, 반복 불가능한 읽기, 팬텀, 갱신 손실, 쓰기 스큐)과 불변식을 보여 줍니다. DBMS(PostgreSQL, MySQL InnoDB)와 격리 수준을 바꾸면 같은 시나리오를 다시 실행하고, 아래 표가 모든 격리 수준의 최종 결과를 비교합니다. props: `scenarios`(버튼으로 보일 시나리오 id 배열, `txScenarios.ts`), `initialScenario`, `initialDbms`, `initialLevel`. 아래 "트랜잭션 스텝퍼에 시나리오 추가" 참고. 사용 예: `isolation-levels-anomalies.mdx` 2, 5, 6절, `mvcc-snapshot-isolation-write-skew.mdx` 3, 5절, `innodb-gap-next-key-lock.mdx` 1, 3, 5절, `serializability-2pl-ssi.mdx` 4, 6, 7절
  - `src/components/interactive/kafka-board/`: Kafka 보드 세 개. `KafkaKeyPartitioner`(키의 murmur2 해시와 파티션, 파티션 수를 바꿀 때 옮겨 가는 키, props `initialKeys`, `initialPartitions`), `KafkaRebalanceBoard`(컨슈머 합류·장애 때 Range, RoundRobin, Sticky, CooperativeSticky의 재할당과 EAGER/COOPERATIVE 리밸런싱에서 멈추는 파티션, `initialPreset`: `sec3`, `sec5`, `sec6`), `KafkaReplicationBoard`(브로커 3개에 복제된 파티션 하나의 리더 선출, ISR, high watermark, acks와 min.insync.replicas, `initialPreset`: `leader-crash`, `isr-shrink`, `acks-one-loss`, `acks-all-safe`, `min-isr`). 할당 규칙은 Kafka 자바 클라이언트의 `RangeAssignor`, `RoundRobinAssignor`, `AbstractStickyAssignor`(모든 컨슈머가 같은 토픽을 구독할 때의 constrained 경로), `CooperativeStickyAssignor`를, 해시는 `Utils.murmur2`와 `BuiltInPartitioner.partitionForKey`를 옮겼습니다(`kafkaPresets.ts`, 테스트는 Kafka의 murmur2 테스트 값을 씀). 사용 예: `kafka-partitioning-strategy.mdx` 1, 3, 5, 6절, `kafka-architecture-fundamentals.mdx` 5절
- 상태 계산은 UI와 분리된 순수 함수 모델(`*Model.ts`)에 두고, 옆에 `*.test.ts`로 vitest 단위 테스트를 둡니다. `pnpm test`로 실행합니다.
- 단계 재생(처음/이전/자동 재생/다음/끝)은 `src/components/interactive/useStepPlayer.ts`와 그 버튼 묶음인 `controls.tsx`의 `StepButtons`, 카드 이동 애니메이션은 `useFlipAnimation.ts`를 함께 씁니다. SVG 차트를 실제 폭으로 그리려면 `useElementWidth.ts`로 칸의 폭을 잽니다.

### 클러스터 보드에 시나리오 추가

1. `k8s-board/<시나리오>/`에 순수 함수 엔진을 만듭니다. 입력을 받아 `BoardScenario`(`boardModel.ts`), 곧 단계별 스냅샷 목록을 돌려줍니다. 스냅샷은 `Frame`(`label`, `summary`, `nodes`, `pods`, `facts`, `events`) 배열을 `buildScenario(frames)`에 넘겨 만들고, 이 함수가 이전 단계와 달라진 Pod를 표시합니다. 첫 프레임이 초기 상태입니다.
2. Pod는 `PlacedPod`(`nodeName`이 `null`이면 노드 없음), 노드는 `NodeSpec`이나 Filter 필드(taint, label, cordon)를 더한 `ClusterNode`입니다. 배치가 필요하면 `scheduling.ts`의 `pickNode`(기본 스케줄러의 Filter와 LeastAllocated 점수)를 씁니다. `intOrPercent.ts`는 `25%`, `1` 같은 값의 파싱과 올림/내림을 맡습니다.
3. 컨트롤 UI는 `src/components/interactive/controls.tsx`(위젯 공통)의 `WidgetFrame`, `ChoiceButtons`, `SelectField`, `TextField`, `CheckboxField`로 만들고, 엔진 결과를 `<ClusterBoard scenario={...} label="..." legend={...} />`에 넘깁니다. 보드는 그리기만 하며, 시나리오 객체가 바뀌면 처음 단계로 돌아갑니다.
4. 엔진 옆에 `*.test.ts`를 두고 글의 예시 값으로 테스트합니다. 노드 3~4개를 나란히 놓으므로 글에는 `postLayout: wide`를 씁니다.
### 타임라인에 시나리오 추가

1. `timeline/<시나리오>/`에 순수 함수 엔진을 만들어 `TimelineScenario`(`timelineModel.ts`)를 돌려줍니다. 엔진은 행(`Lane`: `label`, 상태 구간 `segments`, 순간 이벤트 `events`), 위험 구간(`dangers`), 결과 요약(`facts`), 가로 배율(`pixelsPerSecond`)을 `buildTimeline(...)`에 넘깁니다. 이 함수가 축 밖을 잘라 내고 커서가 멈출 시각(`stops`: 0, 모든 이벤트와 구간 경계, 끝)을 계산합니다.
2. 상태 구간은 `segmentsFromChanges([{ time, label, tone }, ...], Infinity)`처럼 "이 시각부터 이 상태" 목록으로 만들거나, `statesAt(경계 시각들, t => 상태)`로 시각별 상태를 계산해 만듭니다. `tone`은 `neutral`, `active`, `ok`, `warn`, `error`이고 라이트·다크 색은 `TimelineViews.tsx`가 정합니다. 위험 구간은 `mergeIntervals`, `intersectIntervals`, `subtractIntervals`로 "트래픽이 가는 구간 - 응답하는 구간"처럼 계산하면 편합니다.
3. 위젯은 `controls.tsx`로 입력을 받고 엔진 결과를 `<Timeline scenario={...} label="..." />`에 넘깁니다. 타임라인은 그리기만 하며, 시나리오가 바뀌어도 커서는 보던 시각 근처에 머뭅니다. 처음/이전/다음/끝/자동 재생, 화살표 키와 Home/End, 시간축 클릭으로 커서를 옮기고, 커서 시각의 행별 상태를 글로 보여 줍니다.
4. 시간축이 본문 폭보다 길면 위젯 칸 안에서만 가로 스크롤되므로 `postLayout: wide`는 필요 없습니다. 쿠버네티스 공통 시간 가정(EndpointSlice, kube-proxy 반영 지연, Lease 주기 등)은 `timeline/k8sTiming.ts`에 모아 둡니다.
5. 엔진 옆에 `*.test.ts`를 두고 글의 예시 값과 경계 사례를 테스트합니다.

### 트랜잭션 스텝퍼에 시나리오 추가

1. `tx-stepper/scenarios/<글>Scenarios.ts`에 `TxScenario`(`txTypes.ts`)를 만듭니다. 시나리오는 데이터입니다: 세션(`sessions`: `{ id, label? }`), 테이블(`tables`: `name`, 기본 키 `key`, 보여 줄 `columns`, 보조 인덱스 `indexes: [{ column, unique? }]`, 초기 `rows`), 시간 순서의 문장(`steps`), 기본 DBMS 목록(`dbms`, 첫 값이 기본)과 격리 수준(`level`), 고를 수 있는 격리 수준(`levels`, 생략하면 네 개 모두), 선택 사항인 불변식(`invariant`: 커밋된 행을 받아 `{ ok, text }`를 돌려주는 함수, 예: "당직 1명 이상").
2. 문장은 `scenarios/builders.ts`로 짧게 씁니다. `begin(s)`, `commit(s)`, `rollback(s)`, `select(s, 테이블, 열, 조건, { lock: "update" | "share", count, also })`, `update(s, 테이블, 열, 값, 조건, { also, guard })`, `insert(s, 테이블, 행)`. 조건은 `byKey(값)`, `eq(열, 값)`, `between(열, 시작, 끝)`, `allRows`이고 인덱스 선택과 잠그는 범위를 정합니다. `also`는 인덱스를 못 쓰는 추가 조건입니다. 새 값은 상수, `fromRead(-1)`(앱이 읽은 값에서 계산, 갱신 손실 예시), `fromRow(-1)`(`SET stock = stock - 1`)입니다. `guard: { minRows, label }`은 "직전 SELECT 결과가 minRows 이상일 때만 보냄" 같은 앱 쪽 조건입니다. SQL 문은 자동으로 만들고, 다르게 보이고 싶으면 `sql`을 줍니다.
3. `txScenarios.ts`의 `TX_SCENARIOS`에 id로 등록하고, 글에서 `<TxStepper client:visible scenarios={["id1", "id2"]} initialScenario="id1" />`로 씁니다. 시나리오 객체를 props로 넘기지 않는 것은 아일랜드 props가 직렬화돼야 하는데 불변식이 함수이기 때문입니다.
4. 엔진(`txEngine.ts`의 `runScenario`)이 문장을 한 단계씩 실행해 프레임 목록을 만들고, 뷰는 그리기만 합니다. 락을 기다리는 문장이 있으면 그 세션의 다음 문장은 대기열에 쌓였다가 락이 풀릴 때 이어서 실행됩니다. 교착 상태는 대기 그래프의 사이클로 찾고, 사이클을 마지막으로 만든 대기 쪽을 희생자로 롤백합니다. PostgreSQL에서 오류가 난 트랜잭션은 이후 문장을 실행하지 않고 COMMIT을 ROLLBACK으로 처리합니다.
5. 동작 규칙: PostgreSQL은 READ COMMITTED(READ UNCOMMITTED도 같음)에서 문장마다 스냅샷을 잡고, 잠긴 행을 기다린 뒤 최신 버전으로 WHERE를 다시 확인합니다. REPEATABLE READ와 SERIALIZABLE은 첫 문장의 스냅샷을 끝까지 쓰고, 스냅샷 뒤에 다른 트랜잭션이 바꾼 행을 고치거나 잠그면 `could not serialize access due to concurrent update`로 실패합니다. SERIALIZABLE은 SIREAD 락과 rw 의존으로 위험 구조(pivot)를 찾습니다(`pgSsi.ts`). MySQL InnoDB는 일반 SELECT가 일관된 읽기(RU는 최신 버전, RC는 문장마다 read view, RR은 첫 일반 SELECT의 read view)이고, 잠금 읽기와 UPDATE, INSERT는 최신 커밋 버전을 읽고 레코드, 갭, 넥스트 키, 삽입 의도 락을 잡습니다(`innodbLocks.ts`). SERIALIZABLE은 일반 SELECT를 `FOR SHARE`로 바꿉니다.
6. 이상 현상은 실행 기록에서 판정합니다(`anomalies.ts`). 커밋 전 버전을 읽으면 더티 리드, 같은 문장을 다시 읽어 값이 바뀌면 반복 불가능한 읽기, 행 집합이 바뀌면 팬텀, 앱이 읽은 값으로 계산한 쓰기가 다른 트랜잭션의 커밋된 변경을 덮으면 갱신 손실, 커밋된 두 트랜잭션이 서로 상대가 바꾼 행을 바뀌기 전 값으로 읽고 서로 다른 행을 쓰면 쓰기 스큐입니다.
7. 엔진 테스트(`txEngine.test.ts`)에 글의 예시와 격리 수준별 결과를 추가합니다. 세션 열이 세 개여도 본문 폭에서 줄바꿈되므로 `postLayout: wide`는 필요 없습니다.

- `draft: true` 글은 dev 서버(`pnpm dev`)에서만 보이고 빌드에서는 빠집니다. 발행 전에 `http://localhost:4321/posts/<대분류>/<소분류>/<파일명>/`으로 열어 위젯을 확인할 수 있습니다.

---

## 7. 도표: 정적 다이어그램 컴포넌트와 mermaid

**새 도표는 `src/components/diagrams/`의 정적 Astro 컴포넌트로 그립니다.** (2026-12부터 원칙. mermaid는 컴포넌트로 옮기면 오히려 나빠지는 도표에만 남깁니다.) 클라이언트 JS가 없고, 데이터만 넘기면 됩니다. 데이터는 컴포넌트 옆의 순수 모델(`*Model.ts`)이 검증하므로 잘못된 id나 빈 목록은 빌드 때 오류가 납니다. 색은 사이트 토큰을 따라 라이트·다크가 바뀌고, 375px 화면에서도 페이지가 가로로 넘치지 않습니다(참여자가 많은 시퀀스만 카드 안에서 가로 스크롤). 라벨은 글의 문체대로 한국어로 쓰고, API 이름·상태 이름·명령어 같은 식별자는 원문 그대로 둡니다.

어떤 컴포넌트를 쓸지는 도표가 무엇을 보여 주는지로 고릅니다.

| 보여 줄 것 | 컴포넌트 | mermaid로 치면 |
| --- | --- | --- |
| 순서대로 진행하는 단계, 판단과 분기, 갈래가 나뉘었다 합쳐지는 흐름 | `FlowSteps` | `flowchart` |
| 참여자 사이에 시간 순서로 오가는 메시지 | `SequenceTimeline` | `sequenceDiagram` |
| 상태와 상태 사이의 전이 | `StateDiagram` | `stateDiagram-v2` |
| 구성 요소와 그 묶음(클러스터, 노드, 계층)과 그 사이의 연결 | `BlockDiagram` | `graph` + `subgraph` |

- `FlowSteps.astro`: 위에서 아래로 가는 단계(번호가 붙음)와 판단.
  - `branches`가 2개 이상이면 판단(마름모)이 됩니다. 이어지는 가지 하나는 아래 연결선에, 나머지는 오른쪽(좁은 화면은 아래)에 결과(`result`)나 다른 단계로 이동(`goto`, 대상 단계의 `id`)으로 표시합니다. 가지가 하나뿐이면 판단이 아니라 연결선 라벨(이어지는 가지)이나 되돌아가는 화살표(`goto`)입니다. 판단 모양을 직접 정하려면 `kind: "decision"`을, 분기가 있어도 네모 단계로 두려면 `kind: "step"`을 줍니다.
  - 가지의 `label`은 생략할 수 있습니다. 라벨 없는 이어지는 가지 `{}`는 그냥 선이고, `{ goto: "id" }`는 라벨 없는 이동입니다. 원본 그림의 실패 출구만 있는 네모 단계(`인증 --실패--> 401`)는 `kind: "step"`, `branches: [{}, { label: "실패", result: "401" }]`로 씁니다.
  - 순환(reconcile 루프 같은 것)은 마지막 단계에 `branches: [{ label: "...", goto: "첫 단계 id" }]`를 둡니다.
  - `end: true`: 그 단계에서 경로가 끝납니다(끝 표시를 그리고 다음 단계와 선을 잇지 않음). 끝나는 지점이 여러 개인 그래프를 한 줄로 펼칠 때 씁니다. 다음 단계는 다른 단계의 `goto`로 들어옵니다. 이어지는 가지와 함께 쓰면 오류입니다. 모든 가지가 `result`나 `goto`로 나가는 단계 다음에도 선 없이 간격만 둡니다.
  - `inputs`: 옆에서 들어오는 입력(키, 메시지 같은 것)을 칩으로 보여 줍니다.
  - `outputs`: 경로를 벗어나지 않고 옆으로 나가는 호출(어드미션 단계가 부르는 웹훅 같은 것)을 점선 칩으로 보여 줍니다. 갈래나 출구가 아닙니다.
  - `{ split: [갈래, ...] }`: 갈래 2개 이상을 나란히(좁은 화면은 나무 모양으로) 놓습니다. 갈래는 `{ label?, tone?, steps: [{ title, detail?, tone?, via? }] }`이고, `via`는 그 단계로 들어가는 선의 라벨입니다. 갈래 단계에는 번호가 없습니다. split 다음에 단계가 있으면 갈래가 그 단계로 합쳐지고, 없으면 각자 끝납니다. 첫 항목이 split이면 들어오는 선 없이 시작합니다(독립된 두 흐름 비교). split 두 개를 연달아 둘 수는 없습니다.
  - `tone`: `default`, `accent`, `danger`, `muted`. 사용 예: `serviceaccount-projected-token.mdx` 4절, `fork-copy-on-write.mdx`(갈래 합류), `failure-detectors.mdx` 1절(갈래 4개), `hash-mac-hmac.mdx`(입력), `apiserver-request-flow.mdx` 1절(실패 출구), 4절(`outputs`), `controller-informer-workqueue.mdx` 개요(순환), `deployment-rolling-update.mdx` 5절(`end`), `cluster-dns-ndots-coredns.mdx` 2절(끝이 여러 개인 그래프)
- `SequenceTimeline.astro`: 참여자(열)와 시간 순서 메시지(행). 메시지는 `{ from, to, text, reply?, lost?, tone? }`(`from`과 `to`가 같으면 자기 호출, 마지막 열이면 왼쪽으로 돎, `lost: true`는 도달하지 못한 메시지로 화살촉 대신 ×를 그림, mermaid의 `--x`), 메모는 `{ note, over, tone? }`(`over`는 참여자 1명 또는 `[시작, 끝]`, 기본 `accent`)입니다. `{ frame: "alt" | "opt" | "loop" | "par", sections: [{ label, items }] }`는 mermaid의 `alt`/`else` 같은 구간 상자이고 안에는 메시지와 메모만 넣습니다(중첩 불가). 메시지 번호는 구간을 지나도 이어집니다. 열 최소 폭은 빌드 때 글자 수로 정합니다(`sequenceWidth.ts`: 참여자 이름은 단어가 꺾이지 않게, 메시지는 세 줄, 자기 호출은 열 안에서 세 줄 기준, 6.5~11rem이고 메시지 때문에는 8.5rem까지만 넓힘). 다 들어가면 카드 폭을 채우고, 안 들어가면 카드 안에서 가로로 스크롤되며 더 있는 쪽 가장자리에 페이드가 생깁니다(스크롤 연동 CSS 애니메이션, 미지원 브라우저는 스크롤바만). 참여자 5명이면 본문 폭에 들어가고, 6명 이상이 데스크톱에서 스크롤 없이 보여야 하면 글에 `postLayout: wide`를 씁니다(`kubernetes-architecture-overview.mdx` 6절, 7명). 사용 예: `two-phase-commit.mdx` 2절, `symmetric-cipher-modes-aead.mdx`(alt), `kafka-architecture-fundamentals.mdx`(alt 3갈래), `cluster-dns-ndots-coredns.mdx` 4절(`lost`)
- `StateDiagram.astro`: 상태마다 카드 하나에 그 상태에서 나가는 전이(대상 상태와 조건)를 나열합니다. `states: [{ id, label?, detail?, tone? }]`, `transitions: [{ from, to, label? }]`이고, `"[*]"`는 `from`이면 시작, `to`면 종료입니다(mermaid와 같음). 사용 예: `raft-consensus.mdx`, `nat-conntrack.mdx`(시작 상태 2개)
- `BlockDiagram.astro`: 위에서 아래로 쌓는 구조도. `items`에 넣는 항목은 네 가지입니다. 상자 `{ title, tag?, detail?, lines?, tone? }`, 묶음 `{ group, detail?, tone?, items }`(안에 다시 항목을 넣음), 가로 줄 `{ row: [상자나 묶음, ...] }`(좁은 화면에서 줄바꿈), 화살표 `{ link, detail?, dashed?, direction? }`(`down` 기본, `up`, `both`)입니다. 화살표는 바로 위와 바로 아래 항목을 잇기 때문에 두 항목 사이에만 둘 수 있습니다(`link: ""`이면 라벨 없는 화살표). 이웃이 아닌 상자끼리의 연결(같은 줄의 옆 상자, 다른 묶음의 상자)은 상자에 `id`를 주고 `connections={[{ from, to, label?, dashed? }]}`로 적습니다. 선을 긋는 대신 출발 상자에 `→ 대상`, 도착 상자에 `← 출발`을 라벨과 함께 표시합니다. 없는 id, 중복 id, 자기 자신으로의 연결은 빌드 오류입니다. 사용 예: `kafka-architecture-fundamentals.mdx` 3절, `deployment-rolling-update.mdx` 1절, `external-traffic-policy-source-ip.mdx` 1절(`connections`)
- 공통 props: `label`(캡션이 없을 때 스크린 리더용 이름), `caption`(도표 아래 짧은 설명).

```mdx
import FlowSteps from "@/components/diagrams/FlowSteps.astro";
import SequenceTimeline from "@/components/diagrams/SequenceTimeline.astro";
import StateDiagram from "@/components/diagrams/StateDiagram.astro";
import BlockDiagram from "@/components/diagrams/BlockDiagram.astro";

<FlowSteps
  label="probe 판정"
  steps={[
    { id: "run", title: "probe 실행" },
    {
      title: "failureThreshold 도달?",
      branches: [
        { label: "예" },
        { label: "아니오", goto: "run" },
      ],
    },
    { title: "재시작할까?", kind: "decision" },
    {
      split: [
        { label: "liveness", steps: [{ title: "컨테이너 재시작" }] },
        { label: "readiness", steps: [{ title: "엔드포인트에서 제외" }] },
      ],
    },
    { title: "다음 probe", tone: "muted" },
  ]}
/>

<SequenceTimeline
  label="요청 흐름"
  participants={[
    { id: "C", label: "클라이언트" },
    { id: "S", label: "서버" },
  ]}
  items={[
    { from: "C", to: "S", text: "요청" },
    {
      frame: "alt",
      sections: [
        { label: "캐시 적중", items: [{ from: "S", to: "C", text: "200", reply: true }] },
        { label: "캐시 없음", items: [{ note: "DB 조회", over: "S" }] },
      ],
    },
  ]}
/>

<StateDiagram
  label="Pod 단계"
  states={[{ id: "Pending" }, { id: "Running", tone: "accent" }]}
  transitions={[
    { from: "[*]", to: "Pending" },
    { from: "Pending", to: "Running", label: "컨테이너 시작" },
    { from: "Running", to: "[*]", label: "종료" },
  ]}
/>

<BlockDiagram
  label="구성"
  items={[
    { title: "클라이언트" },
    { link: "HTTPS" },
    {
      group: "클러스터",
      items: [
        { row: [{ id: "n1", title: "노드 1" }, { id: "n2", title: "노드 2" }] },
      ],
    },
  ]}
  connections={[{ from: "n2", to: "n1", label: "다른 노드로 전달", dashed: true }]}
/>
```

**mermaid 코드 블록**도 계속 동작합니다. `src/utils/remarkMermaid.ts`가 블록을 자리표시자로 바꾸고, `src/scripts/mermaid.ts`가 도표가 있는 글에서만 mermaid(npm 패키지)를 불러와 그립니다. 색은 `src/utils/mermaidTheme.ts`가 사이트 색 토큰에서 만들고, 라이트·다크 전환 때 다시 그립니다. 카드 테두리와 가로 스크롤은 `src/styles/diagrams.css`에 있습니다. 긴 라벨은 약 150px에서 줄바꿈되며, 줄을 직접 나누려면 `<br/>`을 씁니다. 판단(마름모) 노드는 강조색으로 칠해지므로 실제 분기에만 씁니다.

---

## 8. 배포 전 확인 명령어

글 작성을 마친 후 아래 명령어로 빌드 및 포맷 이상 유무를 확인할 수 있습니다.

```bash
pnpm run build
pnpm test
```
