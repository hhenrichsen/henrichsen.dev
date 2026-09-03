---
title: "00 - Slides Kitchen Sink"
date: 2026-08-30T09:00:00-06:00
type: "lecture"
draft: true
---

# 00 - Slides Kitchen Sink <!-- .element: class="title" -->

_One slide per content type the deck has to stage._

<!-- vslide -->

## Prose and fragments

Every plate the notes page can render has to survive the cut into slides. This
track proves the plain ones.

- The rail is proportional<!-- .element: class="fragment" -->
- The count reads on two axes<!-- .element: class="fragment" -->
- The content is not boxed<!-- .element: class="fragment" -->

<!-- notes -->

Speaker notes ride with the slide and stay hidden until `S`.

<!-- vslide -->

## A bare title

<!-- slide -->

## Plates

<!-- vslide -->

### Code

```ts title="lobby.ts"
export async function join(game: Game, player: Player) {
  const lobby = await lobbies.get(game.id);
  const seat = await lobby.reserveSeat(player.id);
  if (!seat) throw new LobbyFull();
  return lobby.commit(seat);
}
```

<!-- vslide -->

### Terminal

```terminal
$ bun run build
building client...
✓ done in 842ms
```

<!-- vslide -->

<!-- .slide: class="multitable" -->

### Tables

| Key      | Meaning        |
| -------- | -------------- |
| `→`      | Next track     |
| `↓`      | Next vertical  |
| `S`      | Speaker notes  |

| Zone      | Colour    |
| --------- | --------- |
| Behind    | Rosewater |
| Current   | Molten    |
| Ahead     | Cast      |

<!-- vslide -->

An untitled vertical, to prove it carries no divider row.

<!-- slide -->

## Reasoning

<!-- vslide -->

### Derivation

:::derivation[00.01]
$$
\begin{align}
w_t &= \frac{n_t}{\sum_i n_i} \\
w_t &\le 1 \tag{1}
\end{align}
$$
:::

<!-- vslide -->

### Admonition

:::warning
A slide is not a page. Anything that needs a scroll bar belongs in the notes.
:::

<!-- vslide -->

### Quote

> Make the simple things simple and the complex things possible.
> -- Alan Kay

<!-- vslide -->

> A slide that is nothing but a quote sits in the middle of the stage.
> -- Nobody in particular

<!-- vslide -->

### Quote among other things

A slide with more than the quote on it lays the quote out in reading order,
the way the notes page does.

> Simplicity is a great virtue but it requires hard work to achieve it.
> -- Edsger Dijkstra

The prose keeps going under it.

<!-- slide -->

## Media

<!-- vslide -->

### Diagram

```mermaid title="Cut path" caption="One render, cut at the markers."
flowchart LR
  markdown --> render
  render --> cut:::hot
  cut --> deck
  cut --> notes
```

<!-- vslide -->

### Animation

```tsx motion-canvas caption="Deck heat"
import { createRef, loop } from "@canvas-commons/core";
import { Circle, makeScene2D } from "@canvas-commons/2d";
import { getColors } from "virtual:motion-canvas-colors";

export default makeScene2D(function* (view) {
  const circle = createRef<Circle>();
  const colors = getColors();

  view.add(<Circle ref={circle} size={280} fill={colors["--peach"]} />);

  yield loop(() => circle().scale(1.4, 2).to(1, 2));
  yield* circle().fill(colors["--yellow"], 2).to(colors["--peach"], 2);
});
```

<!-- vslide -->

### Large image

![The site logo at 2048 square](/img/logo.png "Larger than any stage — it has to scale down, not spill")

<!-- vslide -->

![The site logo, full bleed](/img/logo.png "A bare figure is the one thing that letterboxes")

<!-- vslide -->

```tsx motion-canvas title="Deck steps" width=1280 height=720
import { beginSlide, createRef, waitFor } from "@canvas-commons/core";
import { Rect, makeScene2D } from "@canvas-commons/2d";
import { getColors } from "virtual:motion-canvas-colors";

export default makeScene2D(function* (view) {
  const bar = createRef<Rect>();
  const colors = getColors();

  view.add(<Rect ref={bar} width={220} height={140} fill={colors["--peach"]} />);

  yield* waitFor(0.3);
  yield* beginSlide("cooled");
  yield* bar().fill(colors["--yellow"], 0.6);
  yield* beginSlide("molten");
  yield* bar().width(620, 0.6);
  yield* beginSlide("cast");
});
```

<!-- slide -->

## Hard maths

<!-- vslide -->

### Stacked cases, matrices, continued fractions

:::derivation[00.02]

$$
\begin{align}
f(x) &= \begin{cases}
\dfrac{e^{-1/x^2}}{1 + \tan^2(x)} & \text{if } x > 0 \\[1ex]
\displaystyle\sum_{n=0}^{\infty} \frac{(-1)^n x^{2n}}{(2n)!} & \text{if } x \le 0
\end{cases} \\[1ex]
M &= \begin{pmatrix}
\begin{vmatrix} a & b \\ c & d \end{vmatrix} & 0 \\
0 & \begin{bmatrix} \alpha & \beta \\ \gamma & \delta \end{bmatrix}
\end{pmatrix}^{-1} \\[1ex]
x &= a_0 + \cfrac{1}{a_1 + \cfrac{1}{a_2 + \cfrac{1}{a_3 + \cfrac{1}{a_4}}}}
\end{align}
$$

:::

<!-- vslide -->

### An alignat system

$$
\begin{alignat}{3}
2x &{}+{}& 3y &{}-{}& z &= 7 \\
x &{}-{}& y &{}+{}& 4z &= -2 \\
-3x &{}+{}& 2y &{}+{}& 2z &= 0
\end{alignat}
$$

<!-- vslide -->

### Maths the renderer cannot take

$$
\lim_{\substack{x \to 0^+ \\ y \to \infty}} \; \iiint_{\Omega}
\tensor[^t]{R}{^\mu_\nu} \, {}^{14}_{7}\mathrm{N} \, dV
$$

`\tensor` needs a package KaTeX does not carry, so the term falls back in the
error tone instead of taking the page down with it.

<!-- vslide -->

### Maths and code inside prose

Little's Law says $L = \lambda W$, so an arrival rate $\lambda$ of 40/s against
a $W$ of 250 ms holds $L = 10$ requests in flight. Read it off the gauge with
`bun run bench --p50`, and remember that $\sum_i n_i$ counts every shard.

<!-- slide -->

## Code plates

<!-- vslide -->

### Folds, highlights, and edits

```ts title="src/game/join.ts" collapse={1-4} {11} ins={9} del={8}
import { lobbies } from "../store/lobbies";
import { LobbyFull } from "../errors";
import type { Game, Player } from "../types";
import { metrics } from "../telemetry";

export async function join(game: Game, player: Player) {
  const lobby = await lobbies.get(game.id);
  if (lobby.players.length >= game.capacity) throw new LobbyFull();
  const seat = await lobby.reserveSeat(player.id);
  if (!seat) throw new LobbyFull();
  return lobby.commit(seat);
}
```

<!-- vslide -->

### Stepwise

:::stepwise{title="push — step 1"}

```ts
const stack = [1, 2];
```

```ts {2}
function push(stack: number[], n: number) {
  stack.push(n);
}
```

:::

<!-- vslide -->

### Stepwise

:::stepwise{title="push — step 2"}

```ts
const stack = [1, 2, 3];
```

```ts {3}
function push(stack: number[], n: number) {
  stack.push(n);
}
push(stack, 3);
```

:::

<!-- vslide -->

### A result plate

:::result{exit=101}

```rust
fn main() {
    panic!("boom");
}
```

```output
thread 'main' panicked at src/main.rs:2:5:
boom
```

:::

<!-- vslide -->

### A terminal that runs long

```terminal
$ git switch -c feature/join-lobby
Switched to a new branch 'feature/join-lobby'
$ git commit -am "Reserve seats atomically"
[feature/join-lobby 3f2c1d8] Reserve seats atomically
 2 files changed, 14 insertions(+), 3 deletions(-)
$ git push -u origin feature/join-lobby
Enumerating objects: 11, done.
Counting objects: 100% (11/11), done.
Delta compression using up to 16 threads
Compressing objects: 100% (6/6), done.
Writing objects: 100% (6/6), 1.42 KiB | 1.42 MiB/s, done.
Total 6 (delta 4), reused 0 (delta 0), pack-reused 0
remote: Resolving deltas: 100% (4/4), completed with 4 local objects.
remote:
remote: Create a pull request for 'feature/join-lobby' on GitHub:
remote:   https://github.com/hhenrichsen/hvz/pull/new/feature/join-lobby
remote:
To github.com:hhenrichsen/hvz.git
 * [new branch]  feature/join-lobby -> feature/join-lobby
branch 'feature/join-lobby' set up to track 'origin/feature/join-lobby'.
```

<!-- vslide -->

### A code tour

:::tour
```ts title="src/game/join.ts"
import { lobbies } from "./lobbies";
import { LobbyFull } from "./errors";

export async function join(game: Game, player: Player) {
  const lobby = await lobbies.get(game.id);
  if (lobby.players.length >= game.capacity) throw new LobbyFull();
  const seat = await lobby.reserveSeat(player.id);
  if (!seat) throw new LobbyFull();
  return lobby.commit(seat);
}
```

1. `collapse={1-3} {4-5}` The join path opens by reading the lobby.
2. `focus={5-8} del={6} ins={7-8}` Reserve the seat atomically — the old length check raced under concurrent joins.
3. `collapse={1-3} {9}` With the seat held, the commit is the only write left.
:::

<!-- slide -->

## Stepping and surfaces

<!-- vslide -->

### Animating in past list items

Anything can carry the fragment class, not only a list item.

:::warning
No more than 50% of stack, scope, and scale can be net new.
:::

<!-- .element: class="fragment" -->

<table>
  <thead>
    <tr><th>Axis</th><th>Safe</th></tr>
  </thead>
  <tbody>
    <tr class="fragment"><td>Stack</td><td>Known</td></tr>
    <tr class="fragment"><td>Scope</td><td>Built before</td></tr>
    <tr class="fragment"><td>Scale</td><td>Met before</td></tr>
  </tbody>
</table>

<!-- vslide -->

### Surface tagging

:::presentation-only
This line is staged on the deck and is absent from the notes page.
:::

:::notes-only
This line is in the notes and is absent from the deck.
:::

Both directives cut at the render seam, so neither page ships the other's
HTML.

<!-- .element: class="fragment" -->
