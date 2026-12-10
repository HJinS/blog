# 메모장

잊지 않기 위해 적어 두는 한국어 IT·CS 블로그입니다. 운영체제, 네트워크, 데이터베이스, 분산 시스템, Kubernetes 같은 주제를 구조와 "왜" 중심으로 정리합니다.

- 사이트: https://blog.hjins.dev

## 기술 스택

- [Astro](https://astro.build/) 6 + [MDX](https://mdxjs.com/): 정적 사이트 생성, 글은 MDX로 작성
- [Preact](https://preactjs.com/) 아일랜드: 글 안에 넣는 인터랙티브 위젯(LRU 캐시, 페이지 교체, QoS, DNS ndots 등)
- [Tailwind CSS](https://tailwindcss.com/) 4 + Typography: 스타일, 라이트·다크 테마
- [KaTeX](https://katex.org/) (`remark-math`, `rehype-katex`): 수식
- 도표: `src/components/diagrams/`의 정적 Astro 컴포넌트(흐름, 시퀀스, 상태, 구조도)
- [Pagefind](https://pagefind.app/): 정적 검색
- [Satori](https://github.com/vercel/satori) + [Sharp](https://sharp.pixelplumbing.com/): OG 이미지 생성
- TypeScript, ESLint, Prettier, [Vitest](https://vitest.dev/)

## 로컬 실행

Node.js 22.12 이상과 pnpm이 필요합니다.

```bash
pnpm install
pnpm dev            # http://localhost:4321
```

| 명령                | 하는 일                                                                        |
| :------------------ | :----------------------------------------------------------------------------- |
| `pnpm dev`          | 개발 서버 실행 (`draft: true` 글도 보임)                                       |
| `pnpm build`        | `astro check` 타입 검사, 빌드, Pagefind 색인 생성 후 `public/pagefind/`로 복사 |
| `pnpm preview`      | 빌드 결과 미리 보기                                                            |
| `pnpm lint`         | ESLint 검사                                                                    |
| `pnpm format:check` | Prettier 포맷 검사 (`pnpm format`으로 수정)                                    |
| `pnpm test`         | Vitest 단위 테스트 (위젯 상태 모델, 도표 모델)                                 |

## 글 작성

- 글은 `src/content/posts/<대분류>/<소분류>/<파일명>.mdx`에 둡니다. 대분류는 지금 `cs`와 `dev`입니다.
- frontmatter, 내부 링크, 경로 이동 시 리다이렉트, 새 카테고리 등록 같은 작성 규칙은 [NOTE.md](NOTE.md)를 보세요.
- 인터랙티브 위젯은 `src/components/interactive/` 아래 Preact 컴포넌트로 만듭니다. 모든 글은 같은 본문 폭(768px)이므로 위젯과 도표는 그 폭에 맞춰 만듭니다.

## 배포

`main`에 push하면 GitHub Actions(`.github/workflows/deploy.yml`)가 빌드해서 GitHub Pages에 배포합니다. PR에서는 `.github/workflows/ci.yml`이 lint, format:check, test, build를 돌립니다.

## 출처와 라이선스

이 블로그는 [Sat Naing](https://satnaing.dev)의 [AstroPaper](https://github.com/satnaing/astro-paper) 테마를 가져와 수정해서 만들었습니다.

AstroPaper는 MIT 라이선스(Copyright (c) 2023 Sat Naing)로 배포되며, 원본 라이선스 전문은 [LICENSE](LICENSE)에 그대로 두었습니다.
