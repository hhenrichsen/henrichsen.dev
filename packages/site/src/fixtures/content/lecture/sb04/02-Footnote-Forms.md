---
title: "Lecture 02 - Footnote Forms"
date: 2024-09-11T18:00:00-06:00
type: "lecture"
---

# Lecture 02 - Footnote Forms

Every footnote form on one page, in one numbered sequence.

## Inline notes

An inline note marks the word it follows^[The marker sits exactly where the
note was typed, not at the end of the line.] and the sentence carries on.

A named one takes a kicker^[On kickers: the run before the first colon, at
most four words.] the way a labelled aside does.

The estimator $\hat{p} = k / n$^[On notation: $k$ successes in $n$ trials.]
converges, and the note sits after the formula rather than after the clause.

A long inline formula wraps inside the measure instead of pushing the page
sideways: $P(A \mid B) = P(B \mid A) P(A) / P(B) + \sum_{i=1}^{n} x_i y_i -
\alpha \beta \gamma \delta \epsilon$ and the prose resumes.

## Reference notes

A reference cites a note defined further down[^rule], and a second citation
of the same id[^rule] shares that one note.

[^rule]: On repetition: two markers, one collected entry. The back-link
    returns to the first marker.

    A definition may run to a second paragraph.

## Block hosts

An equation hosts its own note on the caption line.

$$
e^{i\pi} + 1 = 0
$$

:::aside[On the identity]
Hosted by the equation above: the marker rides the EQ chip, and its back-link
lands on the equation rather than on a paragraph.
:::

A figure hosts one the same way.

![OG placeholder](/img/og.png "A figure that hosts a note")

^[Figures: hosted by the figure above, authored as a bare inline note.]

A table hosts one too.

| Form      | Marker    |
| --------- | --------- |
| inline    | in place  |
| reference | in place  |
| aside     | end of it |

[^table]

[^table]: Tables: hosted by the table above, authored as a bare reference.

## Asides

The original form still ends the paragraph it follows.

:::aside
An unnamed aside, marking the end of the paragraph above it.
:::
